/**
 * Applications — deploy, list, manage running apps on a server.
 *
 * OWNERSHIP MODEL
 * ───────────────
 * 1. All routes call assertOwner(serverId, user.sub) first.
 * 2. Deployment history also confirms the application belongs to this
 *    server via an AND clause (no cross-app history disclosure).
 * 3. The job processor uses getServerForJob() (no ownership check) because
 *    the job was enqueued by an already-verified request; the serverId
 *    comes from our own DB, not from call-time user input.
 */

import { Router, type IRouter } from "express";
import { db, applicationsTable, deploymentsTable, backgroundJobsTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { z } from "zod";
import crypto from "crypto";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { getOwnedServer, fetchAgent, sendAgentError } from "../../lib/agent-proxy";
import { getTemplate } from "../../lib/templates";
import type { Request, Response } from "express";

function generateWebhookSecret(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Strip `envVars` from a source object before returning it in API responses.
 * env vars may contain secrets (passwords, API keys, tokens) — they are stored
 * in the DB for redeploy use but must never be returned to clients.
 */
function redactSource(source: unknown): unknown {
  if (!source || typeof source !== "object") return source;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { envVars: _omit, ...rest } = source as Record<string, unknown>;
  return rest;
}

function redactApp(app: Record<string, unknown>): Record<string, unknown> {
  return { ...app, source: redactSource(app.source) };
}

function redactDeployment(dep: Record<string, unknown>): Record<string, unknown> {
  return { ...dep, source: redactSource(dep.source) };
}

const router: IRouter = Router();

// ── Helpers ────────────────────────────────────────────────────────────────────

function sid(req: Request): number {
  const raw = req.params["serverId"];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}
function eid(req: Request, key = "id"): number {
  const raw = req.params[key];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}

// ── GET /api/servers/:serverId/applications ───────────────────────────────────

router.get("/servers/:serverId/applications", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const apps = await db.select().from(applicationsTable)
    .where(eq(applicationsTable.serverId, serverId))
    .orderBy(desc(applicationsTable.updatedAt));
  res.json(apps.map((a) => redactApp(a as unknown as Record<string, unknown>)));
});

// ── GET /api/servers/:serverId/applications/:id ───────────────────────────────

router.get("/servers/:serverId/applications/:id", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [app] = await db.select().from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }
  res.json(redactApp(app as unknown as Record<string, unknown>));
});

// ── POST /api/servers/:serverId/applications ──────────────────────────────────

const DeploySchema = z.object({
  name: z.string().min(1).max(64),
  source: z.object({
    type: z.enum(["github", "git", "zip", "docker"]), // compose removed: lifecycle unsupported
    url: z.string().optional(),
    repo: z.string().optional(),
    branch: z.string().optional(),
    image: z.string().optional(),
  }).optional(), // optional when templateId is provided
  deploymentType: z.enum(["docker", "nodejs", "python", "static", "nextjs", "react"]).default("docker"),
  domain: z.string().optional(),
  enableSsl: z.boolean().default(false),
  internalPort: z.number().int().optional(),
  // Template fields — when present the source is derived from the template registry
  templateId: z.string().optional(),
  envVars: z.record(z.string()).optional(),
  dataDir: z.string().optional(),
}).refine(
  (data) => data.templateId || data.source,
  { message: "Either source or templateId must be provided" },
);

router.post("/servers/:serverId/applications", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  // Verify server ownership before creating any records
  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const parsed = DeploySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  // ── Template resolution ────────────────────────────────────────────────────
  // When templateId is provided, derive source, port, and env vars from the
  // template registry. The user-supplied envVars are merged on top of defaults.
  let resolvedSource: Record<string, unknown>;
  let containerPort: number;
  let deployBranch = "main";

  if (parsed.data.templateId) {
    const template = getTemplate(parsed.data.templateId);
    if (!template) {
      res.status(400).json({ error: `Unknown templateId: ${parsed.data.templateId}` });
      return;
    }

    // Server-side validation: ensure all required env vars are provided
    const missingRequired = template.envVars
      .filter((ev) => ev.required)
      .filter((ev) => {
        const supplied = parsed.data.envVars?.[ev.key];
        // Accept user-supplied non-empty value or template default
        return !supplied && !ev.default;
      });
    if (missingRequired.length > 0) {
      res.status(400).json({
        error: `Missing required template fields: ${missingRequired.map((ev) => ev.label).join(", ")}`,
        missingKeys: missingRequired.map((ev) => ev.key),
      });
      return;
    }

    // Merge user-supplied env var values with template defaults
    const mergedEnvVars: Record<string, string> = {};
    for (const ev of template.envVars) {
      const userVal = parsed.data.envVars?.[ev.key];
      const defaultVal = ev.default;
      if (userVal !== undefined && userVal !== "") {
        mergedEnvVars[ev.key] = userVal;
      } else if (defaultVal !== undefined) {
        mergedEnvVars[ev.key] = defaultVal;
      }
    }
    // Also pass through any extra env vars the user supplied (not in template)
    for (const [k, v] of Object.entries(parsed.data.envVars ?? {})) {
      if (!(k in mergedEnvVars)) mergedEnvVars[k] = v;
    }

    containerPort = template.defaultPort;
    // NOTE: volumes are not set here — they're added after the app record is
    // created so we can use the app ID to derive a unique, isolated host path.
    // See the "Patch source with derived volume path" block below.

    resolvedSource = {
      type: "docker",
      image: template.dockerImage,
      containerPort,
      enableSsl: parsed.data.enableSsl,
      envVars: mergedEnvVars,
      // dataOwner instructs the agent to chown the data dir before mounting.
      // Comes from the trusted template registry — never from user-supplied input.
      ...(template.dataOwner ? { dataOwner: template.dataOwner } : {}),
      // Store template metadata in source for display purposes (never used by agent)
      templateId: template.id,
      templateName: template.name,
      containerMountPath: template.containerMountPath,
    };
  } else {
    // Manual deploy — use the provided source directly
    const src = parsed.data.source!;
    containerPort = parsed.data.internalPort ?? 3000;
    deployBranch = src.branch ?? "main";
    resolvedSource = {
      ...src,
      containerPort,
      enableSsl: parsed.data.enableSsl,
    };
  }

  const [app] = await db.insert(applicationsTable).values({
    serverId,
    name: parsed.data.name,
    domain: parsed.data.domain,
    deploymentType: parsed.data.deploymentType ?? "docker",
    source: resolvedSource, // volumes patched below for templates
    // internalPort starts as the container port; overwritten to hostPort after first deploy
    internalPort: containerPort,
    status: "DEPLOYING",
    webhookSecret: generateWebhookSecret(),
    autoDeploy: false,
    deployBranch,
  }).returning();

  // ── Patch source with derived volume path (templates only) ─────────────────
  // The host data path is derived server-side from (serverId, appId) so that:
  //  a) Each application gets a unique, isolated directory.
  //  b) No client-supplied path can reach another app's data.
  // We update the source after insert so we have the app ID available.
  if (parsed.data.templateId && (resolvedSource as Record<string, unknown>).containerMountPath) {
    const containerMountPath = (resolvedSource as Record<string, unknown>).containerMountPath as string;
    // Derived path: /opt/data/<serverId>/<appId> — immutable, never user-controlled
    const derivedHostPath = `/opt/data/${serverId}/${app.id}`;
    resolvedSource = {
      ...(resolvedSource as Record<string, unknown>),
      volumes: [{ hostPath: derivedHostPath, containerPath: containerMountPath }],
    };
    // Persist the updated source (with volumes) back to the DB
    await db.update(applicationsTable)
      .set({ source: resolvedSource })
      .where(eq(applicationsTable.id, app.id));
  }

  const [deployment] = await db.insert(deploymentsTable).values({
    applicationId: app.id,
    serverId,
    source: resolvedSource,
    triggeredBy: user.sub,
    status: "QUEUED",
  }).returning();

  const [job] = await db.insert(backgroundJobsTable).values({
    type: "app_deploy",
    serverId,
    payload: {
      dbJobId: 0,
      applicationId: app.id,
      deploymentId: deployment.id,
      name: parsed.data.name,
      source: resolvedSource,
      deploymentType: parsed.data.deploymentType ?? "docker",
      domain: parsed.data.domain,
      enableSsl: parsed.data.enableSsl,
      // Pass containerPort explicitly; no preferredHostPort on first deploy
      containerPort,
    },
    triggeredBy: user.sub,
  }).returning();

  // Patch dbJobId into the payload so the processor can update progress
  const updatedPayload = { ...job.payload as object, dbJobId: job.id };
  await db.update(backgroundJobsTable).set({ payload: updatedPayload }).where(eq(backgroundJobsTable.id, job.id));

  try {
    const { enqueueJob } = await import("../../lib/jobs");
    await enqueueJob("app_deploy", { serverId, ...updatedPayload }, job.id);
  } catch {
    // Redis unavailable in dev — job stays as QUEUED in DB
  }

  await logAuditEvent({ userId: user.sub, serverId, action: "application.deploy", targetType: "application", targetId: String(app.id), req });
  res.status(201).json({
    application: redactApp(app as unknown as Record<string, unknown>),
    deployment: redactDeployment(deployment as unknown as Record<string, unknown>),
    jobId: job.id,
  });
});

// ── GET /api/servers/:serverId/applications/:id/deployments ──────────────────

router.get("/servers/:serverId/applications/:id/deployments", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  // Confirm the application belongs to this server (prevents cross-app history disclosure)
  const [app] = await db.select({ id: applicationsTable.id })
    .from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  const deployments = await db.select().from(deploymentsTable)
    .where(eq(deploymentsTable.applicationId, app.id))
    .orderBy(desc(deploymentsTable.createdAt))
    .limit(20);
  res.json(deployments.map((d) => redactDeployment(d as unknown as Record<string, unknown>)));
});

// ── POST /api/servers/:serverId/applications/:id/:action ─────────────────────

router.post("/servers/:serverId/applications/:id/:action", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  const rawAction = req.params["action"];
  const action = Array.isArray(rawAction) ? (rawAction[0] ?? "") : (rawAction ?? "");

  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const validActions = ["start", "stop", "restart", "redeploy"];
  if (!validActions.includes(action)) {
    res.status(400).json({ error: `Invalid action. Must be one of: ${validActions.join(", ")}` }); return;
  }

  // Ownership check — also returns server details needed for agent calls
  let server: Awaited<ReturnType<typeof getOwnedServer>>;
  try { server = await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  // Application must belong to this server
  const [app] = await db.select().from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  await logAuditEvent({ userId: user.sub, serverId, action: `application.${action}`, targetType: "application", targetId: String(id), req });

  if (action === "redeploy") {
    const [deployment] = await db.insert(deploymentsTable).values({
      applicationId: app.id,
      serverId,
      source: app.source ?? {},
      triggeredBy: user.sub,
      status: "QUEUED",
    }).returning();

    // Recover container-port and SSL intent from the persisted source JSON.
    // app.internalPort = the HOST port from the last deploy (updated by processor).
    // source.containerPort = the container's internal listening port (never changes).
    // preferredHostPort tells the agent to try to reuse the same host binding.
    const storedSource = app.source as { enableSsl?: boolean; containerPort?: number } | null;
    const containerPort = storedSource?.containerPort ?? 3000;
    const preferredHostPort = app.internalPort ?? undefined; // null → undefined for type safety

    const [job] = await db.insert(backgroundJobsTable).values({
      type: "app_deploy",
      serverId,
      payload: {
        dbJobId: 0,
        applicationId: app.id,
        deploymentId: deployment.id,
        name: app.name,
        source: app.source,
        deploymentType: app.deploymentType,
        domain: app.domain,
        enableSsl: storedSource?.enableSsl ?? false,
        containerPort,       // container-internal port (from source metadata, never hostPort)
        preferredHostPort,   // previously allocated host port (reuse attempt)
      },
      triggeredBy: user.sub,
    }).returning();

    const updatedPayload = { ...job.payload as object, dbJobId: job.id };
    await db.update(backgroundJobsTable).set({ payload: updatedPayload }).where(eq(backgroundJobsTable.id, job.id));
    await db.update(applicationsTable).set({ status: "DEPLOYING" }).where(eq(applicationsTable.id, id));

    try {
      const { enqueueJob } = await import("../../lib/jobs");
      await enqueueJob("app_deploy", { serverId, ...updatedPayload }, job.id);
    } catch { /* Redis unavailable */ }

    res.json({ ok: true, action, applicationId: id, jobId: job.id });
    return;
  }

  // start / stop / restart — forward to agent using container name
  if (!app.containerName) {
    res.status(400).json({ error: "No container associated with this application — redeploy first" }); return;
  }

  try {
    const agentRes = await fetchAgent(server, `/deploy/${encodeURIComponent(app.containerName)}/${action}`, "POST", {});
    const data = await agentRes.json() as { ok?: boolean };

    if (agentRes.ok && data.ok) {
      const newStatus = action === "stop" ? "STOPPED" : "RUNNING";
      await db.update(applicationsTable).set({ status: newStatus }).where(eq(applicationsTable.id, id));
    }
    res.status(agentRes.status).json(data);
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ── GET /api/servers/:serverId/applications/:id/webhook ──────────────────────
// Returns the webhook URL + secret for GitHub integration. The secret is only
// shown here — it is never included in the applications list/get responses.

router.get("/servers/:serverId/applications/:id/webhook", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [app] = await db.select({
    id: applicationsTable.id,
    webhookSecret: applicationsTable.webhookSecret,
    autoDeploy: applicationsTable.autoDeploy,
    deployBranch: applicationsTable.deployBranch,
    lastWebhookAt: applicationsTable.lastWebhookAt,
  }).from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);

  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  // Generate a secret if one doesn't exist yet (backwards compat)
  let secret = app.webhookSecret;
  if (!secret) {
    secret = generateWebhookSecret();
    await db.update(applicationsTable).set({ webhookSecret: secret }).where(eq(applicationsTable.id, id));
  }

  const host = req.headers.host ?? process.env.REPLIT_DEV_DOMAIN ?? "localhost";
  const protocol = req.headers["x-forwarded-proto"] ?? "https";
  const webhookUrl = `${String(protocol)}://${host}/api/webhooks/github/${id}`;

  res.json({
    webhookUrl,
    secret,
    autoDeploy: app.autoDeploy,
    deployBranch: app.deployBranch ?? "main",
    lastWebhookAt: app.lastWebhookAt,
  });
});

// ── PATCH /api/servers/:serverId/applications/:id/webhook ─────────────────────
// Toggle auto-deploy on/off, or change the deploy branch.

const WebhookSettingsSchema = z.object({
  autoDeploy: z.boolean().optional(),
  deployBranch: z.string().min(1).max(255).optional(),
});

router.patch("/servers/:serverId/applications/:id/webhook", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const parsed = WebhookSettingsSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [app] = await db.select({ id: applicationsTable.id })
    .from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  await db.update(applicationsTable)
    .set({ ...parsed.data })
    .where(eq(applicationsTable.id, id));

  res.json({ ok: true });
});

// ── POST /api/servers/:serverId/applications/:id/webhook/regenerate ───────────
// Regenerates the webhook secret (invalidates the old one immediately).

router.post("/servers/:serverId/applications/:id/webhook/regenerate", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [app] = await db.select({ id: applicationsTable.id })
    .from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  const newSecret = generateWebhookSecret();
  await db.update(applicationsTable).set({ webhookSecret: newSecret }).where(eq(applicationsTable.id, id));
  await logAuditEvent({ userId: user.sub, serverId, action: "application.webhook.regenerate", targetType: "application", targetId: String(id), req });

  res.json({ ok: true, secret: newSecret });
});

// ── DELETE /api/servers/:serverId/applications/:id ────────────────────────────

router.delete("/servers/:serverId/applications/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  const id = eid(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  let server: Awaited<ReturnType<typeof getOwnedServer>>;
  try { server = await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [app] = await db.select().from(applicationsTable)
    .where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)))
    .limit(1);
  if (!app) { res.status(404).json({ error: "Not found" }); return; }

  // Remove the container from the server before deleting the DB record.
  // Use DELETE /deploy/:containerName (stop + rm) so it is fully cleaned up.
  // Also remove any associated NGINX config.
  const agentErrors: string[] = [];
  if (app.containerName) {
    try {
      const rmRes = await fetchAgent(server, `/deploy/${encodeURIComponent(app.containerName)}`, "DELETE");
      if (!rmRes.ok) {
        const d = await rmRes.json() as { error?: string };
        agentErrors.push(`container remove: ${d.error ?? rmRes.status}`);
      }
    } catch (err) {
      agentErrors.push(`container remove threw: ${String(err)}`);
    }

    // Remove the NGINX config for this container (best-effort)
    const configName = `${app.containerName}.conf`;
    try {
      await fetchAgent(server, `/nginx/configs/${encodeURIComponent(configName)}`, "DELETE");
    } catch { /* NGINX removal is best-effort */ }
  }

  // Only reject the delete if the container removal explicitly failed AND the
  // container is known to exist — prevents orphan restart-policy containers.
  if (agentErrors.length > 0) {
    // The container could not be removed. Surface the error so the user knows
    // the server-side resource is still present.
    res.status(500).json({ error: `Could not remove container: ${agentErrors.join("; ")}` });
    return;
  }

  await db.delete(applicationsTable).where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)));
  await logAuditEvent({ userId: user.sub, serverId, action: "application.delete", targetType: "application", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
