/**
 * GitHub webhook receiver — auto-deploy on push.
 *
 * POST /api/webhooks/github/:appId
 *
 * No JWT auth. Validates HMAC-SHA256 signature from X-Hub-Signature-256.
 * Checks the pushed branch matches app.deployBranch.
 * Guards against double-queuing: if a deploy job is already RUNNING or
 * QUEUED for the same app, the new push is held as QUEUED (will be picked
 * up by the recovery poll after the current job finishes).
 *
 * Security model:
 *  - Constant-time signature comparison (timingSafeEqual)
 *  - Rate-limited to 30 req/min per IP (GitHub delivers few webhooks)
 *  - App's webhookSecret never echoed back in any response
 */
import { Router } from "express";
import crypto from "crypto";
import rateLimit from "express-rate-limit";
import { db, applicationsTable, deploymentsTable, backgroundJobsTable } from "@workspace/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";

const router = Router();

const webhookRateLimit = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip ?? "unknown",
  message: { error: "Rate limit exceeded" },
});

// ── Signature verification ─────────────────────────────────────────────────────

function verifyGitHubSignature(
  body: Buffer,
  secret: string,
  sigHeader: string | undefined,
): boolean {
  if (!sigHeader?.startsWith("sha256=")) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(body)
    .digest("hex");
  const received = sigHeader.slice("sha256=".length);
  if (received.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(received, "hex"),
      Buffer.from(expected, "hex"),
    );
  } catch {
    return false;
  }
}

// ── Concurrent deploy guard ────────────────────────────────────────────────────
// Uses a PostgreSQL JSONB cast to check directly in the DB, so the result
// is atomic and doesn't race with the in-flight set inside runJob.

async function hasActiveDeploy(applicationId: number): Promise<boolean> {
  const active = await db
    .select({ id: backgroundJobsTable.id })
    .from(backgroundJobsTable)
    .where(
      and(
        eq(backgroundJobsTable.type, "app_deploy"),
        inArray(backgroundJobsTable.status, ["RUNNING", "QUEUED"]),
        sql`(${backgroundJobsTable.payload}->>'applicationId')::int = ${applicationId}`,
      ),
    )
    .limit(1);
  return active.length > 0;
}

// ── Webhook handler ────────────────────────────────────────────────────────────

router.post(
  "/webhooks/github/:appId",
  webhookRateLimit,
  // Parse raw body for HMAC verification (express.json() comes after signature check)
  async (req, res): Promise<void> => {
    const appIdParam = Array.isArray(req.params.appId) ? req.params.appId[0] : req.params.appId;
    const appId = parseInt(appIdParam, 10);
    if (isNaN(appId)) {
      res.status(400).json({ error: "Invalid appId" });
      return;
    }

    // GitHub sends the event type in X-GitHub-Event
    const event = req.headers["x-github-event"] as string | undefined;
    if (event !== "push") {
      // Acknowledge non-push events (e.g. ping) without processing
      res.json({ ok: true, skipped: true, reason: `event=${event ?? "unknown"} not processed` });
      return;
    }

    // Verify signature — rawBody is attached by the raw-body middleware in app.ts
    const rawBody: Buffer | undefined = (req as import("express").Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) {
      res.status(400).json({ error: "Raw body not available" });
      return;
    }

    // Look up the app
    const [app] = await db
      .select({
        id: applicationsTable.id,
        serverId: applicationsTable.serverId,
        name: applicationsTable.name,
        webhookSecret: applicationsTable.webhookSecret,
        autoDeploy: applicationsTable.autoDeploy,
        deployBranch: applicationsTable.deployBranch,
        source: applicationsTable.source,
        deploymentType: applicationsTable.deploymentType,
        domain: applicationsTable.domain,
        internalPort: applicationsTable.internalPort,
      })
      .from(applicationsTable)
      .where(eq(applicationsTable.id, appId))
      .limit(1);

    if (!app) {
      res.status(404).json({ error: "Application not found" });
      return;
    }

    if (!app.webhookSecret) {
      res.status(400).json({ error: "Webhook not configured for this application" });
      return;
    }

    if (!app.autoDeploy) {
      res.status(200).json({ ok: true, skipped: true, reason: "auto-deploy disabled" });
      return;
    }

    const sig = req.headers["x-hub-signature-256"] as string | undefined;
    if (!verifyGitHubSignature(rawBody, app.webhookSecret, sig)) {
      logger.warn({ appId, sig }, "GitHub webhook signature mismatch");
      res.status(401).json({ error: "Invalid signature" });
      return;
    }

    // Parse the push payload
    let pushPayload: {
      ref?: string;
      after?: string;
      head_commit?: { message?: string };
      repository?: { full_name?: string };
    };
    try {
      pushPayload = JSON.parse(rawBody.toString("utf8")) as typeof pushPayload;
    } catch {
      res.status(400).json({ error: "Invalid JSON body" });
      return;
    }

    // Check pushed branch matches configured deploy branch
    const pushedRef = pushPayload.ref ?? ""; // e.g. "refs/heads/main"
    const pushedBranch = pushedRef.replace(/^refs\/heads\//, "");
    const targetBranch = app.deployBranch ?? "main";

    if (pushedBranch !== targetBranch) {
      res.json({ ok: true, skipped: true, reason: `branch ${pushedBranch} != deploy branch ${targetBranch}` });
      return;
    }

    const commitSha = pushPayload.after ?? null;
    const commitMessage = pushPayload.head_commit?.message ?? null;

    logger.info({ appId, commitSha, branch: pushedBranch }, "GitHub webhook: queueing auto-deploy");

    // Update lastWebhookAt
    await db
      .update(applicationsTable)
      .set({ lastWebhookAt: new Date() })
      .where(eq(applicationsTable.id, appId));

    // Concurrent guard: if a deploy is already in progress, create a QUEUED job
    // that will be picked up by the recovery poll (still fires, not dropped).
    const alreadyRunning = await hasActiveDeploy(appId);

    const storedSource = app.source as { enableSsl?: boolean; containerPort?: number } | null;
    const containerPort = storedSource?.containerPort ?? 3000;
    const preferredHostPort = app.internalPort ?? undefined;

    // Create deployment record
    const [deployment] = await db
      .insert(deploymentsTable)
      .values({
        applicationId: appId,
        serverId: app.serverId,
        source: { ...(app.source ?? {}), commitSha, commitMessage },
        triggeredBy: null, // system-triggered
        triggerSource: "github-push",
        commitSha,
        commitMessage,
        status: "QUEUED",
      })
      .returning();

    // Pin the source to the exact commit SHA so the deploy processor (and agent)
    // know which revision to check out. If the agent supports SHA-pinned git
    // checkout, it will use this; if not, it falls back to HEAD of the branch.
    // Either way, the deployment record reflects the triggering revision.
    const pinnedSource = {
      ...(app.source ?? {}),
      // Overwrite branch to the explicitly configured deploy branch (defensive)
      branch: targetBranch,
      // Include SHA for agents that support deterministic checkout
      commitSha: commitSha ?? undefined,
    };

    // Create job record
    const [job] = await db
      .insert(backgroundJobsTable)
      .values({
        type: "app_deploy",
        serverId: app.serverId,
        payload: {
          dbJobId: 0,
          applicationId: appId,
          deploymentId: deployment.id,
          name: app.name,
          source: pinnedSource,
          deploymentType: app.deploymentType,
          domain: app.domain,
          enableSsl: storedSource?.enableSsl ?? false,
          containerPort,
          preferredHostPort,
          triggerSource: "github-push",
          commitSha,
          commitMessage,
        },
        triggeredBy: null,
      })
      .returning();

    const updatedPayload = { ...job.payload as object, dbJobId: job.id };
    await db
      .update(backgroundJobsTable)
      .set({ payload: updatedPayload })
      .where(eq(backgroundJobsTable.id, job.id));

    if (!alreadyRunning) {
      // Fire immediately
      try {
        const { enqueueJob } = await import("../../lib/jobs");
        await enqueueJob("app_deploy", { serverId: app.serverId, ...updatedPayload }, job.id);
      } catch (err) {
        logger.warn({ err }, "enqueueJob failed — recovery poll will pick it up");
      }
    } else {
      logger.info({ appId, jobId: job.id }, "Deploy already in progress — new job queued for after");
    }

    // Update app status
    await db
      .update(applicationsTable)
      .set({ status: "DEPLOYING" })
      .where(eq(applicationsTable.id, appId));

    res.json({
      ok: true,
      jobId: job.id,
      deploymentId: deployment.id,
      queued: alreadyRunning,
      commitSha,
    });
  },
);

export default router;
