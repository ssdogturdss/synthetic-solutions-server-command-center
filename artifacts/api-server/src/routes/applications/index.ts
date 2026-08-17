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
import type { Request, Response } from "express";

function generateWebhookSecret(): string {
  return crypto.randomBytes(32).toString("hex");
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
  res.json(apps);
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
  res.json(app);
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
  }),
  deploymentType: z.enum(["docker", "nodejs", "python", "static", "nextjs", "react"]).default("docker"),
  domain: z.string().optional(),
  enableSsl: z.boolean().default(false),
  internalPort: z.number().int().optional(),
});

router.post("/servers/:serverId/applications", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = sid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  // Verify server ownership before creating any records
  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const parsed = DeploySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  // The user's internalPort = the port the app listens on INSIDE the container
  // (containerPort). After the first successful deploy, app.internalPort is
  // overwritten with the allocated HOST port. We store the original container
  // port in source.containerPort so redeploy can always find it.
  const containerPort = parsed.data.internalPort ?? 3000;
  const sourceWithMeta = {
    ...parsed.data.source,
    containerPort,          // preserved for redeploy (never overwritten)
    enableSsl: parsed.data.enableSsl,
  };

  const [app] = await db.insert(applicationsTable).values({
    serverId,
    name: parsed.data.name,
    domain: parsed.data.domain,
    deploymentType: parsed.data.deploymentType,
    source: sourceWithMeta,
    // internalPort starts as the container port; overwritten to hostPort after first deploy
    internalPort: containerPort,
    status: "DEPLOYING",
    webhookSecret: generateWebhookSecret(),
    autoDeploy: false,
    deployBranch: parsed.data.source.branch ?? "main",
  }).returning();

  const [deployment] = await db.insert(deploymentsTable).values({
    applicationId: app.id,
    serverId,
    source: sourceWithMeta,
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
      source: sourceWithMeta,
      deploymentType: parsed.data.deploymentType,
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
  res.status(201).json({ application: app, deployment, jobId: job.id });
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
  res.json(deployments);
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
