/**
 * Application deployment job processor.
 *
 * TWO-PHASE CROSS-COMPONENT TRANSACTION
 * ──────────────────────────────────────
 * The deploy pipeline is split across two phases to ensure that a failed
 * NGINX update never takes a working application offline:
 *
 *  Phase 1 — agent POST /deploy
 *    Pulls/builds source, starts candidate as {finalName}-next, health-checks
 *    it. The OLD container is NOT touched. Returns nextContainerName, hostPort.
 *
 *  Processor NGINX step
 *    Writes/enables/reloads NGINX to point at the candidate's new hostPort.
 *    The agent write route is internally transactional: on validate or reload
 *    failure it restores prior content and reloads the prior config.
 *
 *  Phase 2a — agent POST /deploy/finalize (NGINX confirmed live)
 *    Stops + removes old container, renames candidate → final name.
 *
 *  Phase 2b — agent POST /deploy/abort/:nextName (NGINX failed)
 *    Stops + removes candidate. Old container continues serving.
 *    NGINX prior config already restored by the agent write route.
 *
 * SECURITY
 * ────────
 * Uses getServerForJob (no ownership check) because the job was enqueued by an
 * already-authenticated, ownership-verified request.
 */

import { db, applicationsTable, deploymentsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { getServerForJob, fetchAgent, AgentError } from "../../lib/agent-proxy";
import { updateJobProgress } from "../../lib/jobs";

export interface AppDeployPayload {
  dbJobId: number;
  serverId: number;
  applicationId: number;
  deploymentId: number;
  name: string;
  source: {
    type: "github" | "git" | "docker" | "zip";
    url?: string;
    repo?: string;
    branch?: string;
    image?: string;
    enableSsl?: boolean;
    containerPort?: number;
  };
  deploymentType?: string;
  domain?: string;
  enableSsl?: boolean;
  /**
   * The port the application listens on INSIDE the container
   * (e.g. 80 for nginx:latest, 3000 for a Node app).
   * Stored in source.containerPort at creation; never replaced by hostPort.
   */
  containerPort?: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function failDeployment(
  deploymentId: number,
  applicationId: number,
  msg: string,
): Promise<void> {
  await db.update(deploymentsTable).set({ status: "FAILED", log: msg, completedAt: new Date() })
    .where(eq(deploymentsTable.id, deploymentId));
  await db.update(applicationsTable).set({ status: "FAILED" })
    .where(eq(applicationsTable.id, applicationId));
}

// ── Processor ─────────────────────────────────────────────────────────────────

export async function processAppDeploy(payload: AppDeployPayload): Promise<void> {
  const { dbJobId, serverId, applicationId, deploymentId } = payload;

  await db.update(deploymentsTable).set({ status: "CLONING", startedAt: new Date() })
    .where(eq(deploymentsTable.id, deploymentId));
  await updateJobProgress(dbJobId, 10, "Connecting to server");

  let server: Awaited<ReturnType<typeof getServerForJob>>;
  try {
    server = await getServerForJob(serverId);
  } catch (err) {
    const msg = err instanceof AgentError ? err.message : "Cannot reach server";
    await failDeployment(deploymentId, applicationId, msg);
    throw new Error(msg);
  }

  await updateJobProgress(dbJobId, 20, "Building application");
  await db.update(deploymentsTable).set({ status: "BUILDING" })
    .where(eq(deploymentsTable.id, deploymentId));

  // ── Phase 1: build + start candidate (old container untouched) ──────────────
  const containerPort = payload.containerPort
    ?? (payload.source as { containerPort?: number }).containerPort
    ?? 3000;

  let deployResult: {
    ok: boolean;
    nextContainerName?: string;
    finalContainerName?: string;
    hostPort?: number;
    error?: string;
  };
  try {
    const DEPLOY_TIMEOUT_MS = 10 * 60 * 1_000;
    const agentRes = await fetchAgent(
      server,
      "/deploy",
      "POST",
      {
        appId: applicationId,
        deploymentId,
        name: payload.name,
        source: payload.source,
        deploymentType: payload.deploymentType ?? "docker",
        containerPort,
      },
      DEPLOY_TIMEOUT_MS,
    );
    deployResult = await agentRes.json() as typeof deployResult;
    if (!agentRes.ok || !deployResult.ok) {
      throw new Error(deployResult.error ?? `Agent returned ${agentRes.status}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ applicationId, deploymentId, err }, "Deploy phase-1 failed");
    await failDeployment(deploymentId, applicationId, msg);
    throw new Error(msg);
  }

  const { nextContainerName, finalContainerName } = deployResult;
  // hostPort is the host-side port Docker allocated for the candidate
  const hostPort = deployResult.hostPort!;
  // configName uses the STABLE finalContainerName so NGINX config is consistent across redeploys
  const configName = `${finalContainerName}.conf`;

  await updateJobProgress(dbJobId, 70, "Starting container");
  await db.update(deploymentsTable).set({ status: "STARTING" })
    .where(eq(deploymentsTable.id, deploymentId));

  // ── NGINX step (must succeed before we finalize the container swap) ──────────
  if (payload.domain) {
    await updateJobProgress(dbJobId, 80, "Configuring proxy");
    await db.update(deploymentsTable).set({ status: "CONFIGURING" })
      .where(eq(deploymentsTable.id, deploymentId));

    const nginxPayload = {
      name: configName,
      domain: payload.domain,
      target: `localhost:${hostPort}`,
      sslEnabled: false,
    };

    // The agent write route is transactional:
    //  - If the config was already enabled (wasEnabled=true), it reloads after write.
    //    On validate/reload failure it restores prior content+reloads prior config.
    //  - If not yet enabled, it just validates syntax; we enable separately below.
    let nginxOk = false;
    let wasEnabled = false;
    try {
      const writeRes = await fetchAgent(server, "/nginx/configs", "POST", nginxPayload);
      const writeData = await writeRes.json() as { ok?: boolean; wasEnabled?: boolean; error?: string };
      nginxOk = writeRes.ok && (writeData.ok !== false);
      wasEnabled = writeData.wasEnabled === true;
      if (!nginxOk) {
        throw new Error(`NGINX config write failed: ${writeData.error ?? writeRes.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // NGINX failed — abort the candidate, old container keeps serving
      try { await fetchAgent(server, `/deploy/abort/${encodeURIComponent(nextContainerName!)}`, "POST", {}); } catch {}
      await failDeployment(deploymentId, applicationId, `NGINX config failed: ${msg}`);
      throw new Error(msg);
    }

    // If not yet enabled (first deploy for this domain), enable now
    if (!wasEnabled) {
      try {
        const enableRes = await fetchAgent(server, `/nginx/enable/${encodeURIComponent(configName)}`, "POST", {});
        if (!enableRes.ok) {
          const d = await enableRes.json() as { error?: string };
          throw new Error(d.error ?? `nginx enable returned ${enableRes.status}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Enable failed — abort candidate, remove the config we just wrote
        try { await fetchAgent(server, `/deploy/abort/${encodeURIComponent(nextContainerName!)}`, "POST", {}); } catch {}
        try { await fetchAgent(server, `/nginx/configs/${encodeURIComponent(configName)}`, "DELETE"); } catch {}
        await failDeployment(deploymentId, applicationId, `NGINX enable failed: ${msg}`);
        throw new Error(msg);
      }
    }

    // ── Phase 2a: NGINX is live — swap old container for new ────────────────────
    // This is the only safe moment to retire the old container.
    try {
      const finalizeRes = await fetchAgent(server, "/deploy/finalize", "POST", {
        nextName: nextContainerName,
        finalName: finalContainerName,
      });
      if (!finalizeRes.ok) {
        const d = await finalizeRes.json() as { error?: string };
        // Finalize failed: NGINX is already pointing at the new port. Roll back NGINX.
        try { await fetchAgent(server, "/nginx/configs", "POST", { ...nginxPayload }); } catch {}
        throw new Error(d.error ?? "finalize failed");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await failDeployment(deploymentId, applicationId, `Container swap failed: ${msg}`);
      throw new Error(msg);
    }

    // ── Optional SSL cert (non-fatal) ─────────────────────────────────────────
    if (payload.enableSsl) {
      await updateJobProgress(dbJobId, 85, "Issuing SSL certificate");
      try {
        const sslRes = await fetchAgent(server, "/ssl/issue", "POST", {
          domain: payload.domain,
          useNginxPlugin: true,
        }, 120_000);
        const sslData = await sslRes.json() as { ok?: boolean; certPath?: string; keyPath?: string; error?: string };

        if (sslRes.ok && sslData.ok && sslData.certPath && sslData.keyPath) {
          // Regenerate NGINX config with TLS block (agent detects wasEnabled=true, reloads atomically)
          let httpsWriteOk = false;
          try {
            const writeRes = await fetchAgent(server, "/nginx/configs", "POST", {
              name: configName,
              domain: payload.domain,
              target: `localhost:${hostPort}`,
              sslEnabled: true,
              certPath: sslData.certPath,
              keyPath: sslData.keyPath,
            });
            const writeData = await writeRes.json() as { ok?: boolean };
            httpsWriteOk = writeRes.ok && (writeData.ok !== false);
            if (!httpsWriteOk) logger.warn({ domain: payload.domain }, "HTTPS config update failed — staying HTTP-only");
          } catch (err) {
            logger.warn({ err, domain: payload.domain }, "HTTPS config update threw — staying HTTP-only");
          }

          // Update domain SSL state only when TLS config is confirmed live
          if (httpsWriteOk) {
            try {
              const { db: appDb, domainsTable } = await import("@workspace/db");
              const { eq: deq, and } = await import("drizzle-orm");
              await appDb.update(domainsTable)
                .set({ sslStatus: "ACTIVE", sslExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) })
                .where(and(deq(domainsTable.serverId, serverId), deq(domainsTable.name, payload.domain!)));
            } catch { /* domain record may not exist */ }
          }
        } else {
          logger.warn({ domain: payload.domain, err: sslData.error }, "SSL cert failed — HTTP-only");
        }
      } catch (err) {
        logger.warn({ err, domain: payload.domain }, "SSL threw — HTTP-only deployment succeeded");
      }
    }

  } else {
    // No domain configured — just finalize the container swap directly
    try {
      await fetchAgent(server, "/deploy/finalize", "POST", {
        nextName: nextContainerName,
        finalName: finalContainerName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Finalize failed but there is no NGINX to roll back — abort candidate
      try { await fetchAgent(server, `/deploy/abort/${encodeURIComponent(nextContainerName!)}`, "POST", {}); } catch {}
      await failDeployment(deploymentId, applicationId, `Container swap failed: ${msg}`);
      throw new Error(msg);
    }
  }

  await updateJobProgress(dbJobId, 90, "Finalizing");

  // Persist application state — use finalContainerName and new hostPort
  await db.update(applicationsTable).set({
    status: "RUNNING",
    containerName: finalContainerName,
    domain: payload.domain ?? undefined,
    // hostPort → internalPort so redeploy and NGINX management use the correct host-side port
    internalPort: hostPort,
  }).where(eq(applicationsTable.id, applicationId));

  await db.update(deploymentsTable).set({ status: "SUCCESS", completedAt: new Date() })
    .where(eq(deploymentsTable.id, deploymentId));

  logger.info({ applicationId, deploymentId, containerName: finalContainerName, hostPort }, "App deployment complete");
}
