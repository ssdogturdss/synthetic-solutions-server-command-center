import { Router, type IRouter } from "express";
import { db, applicationsTable, deploymentsTable, backgroundJobsTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

// GET /api/servers/:serverId/applications
router.get("/servers/:serverId/applications", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const apps = await db.select().from(applicationsTable).where(eq(applicationsTable.serverId, serverId));
  res.json(apps);
});

// GET /api/servers/:serverId/applications/:id
router.get("/servers/:serverId/applications/:id", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [app] = await db.select().from(applicationsTable).where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId))).limit(1);
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }
  res.json(app);
});

const DeploySchema = z.object({
  name: z.string().min(1).max(64),
  source: z.object({
    type: z.enum(["github", "git", "zip", "docker", "compose"]),
    url: z.string().optional(),
    repo: z.string().optional(),
    branch: z.string().optional(),
    image: z.string().optional(),
  }),
  deploymentType: z.enum(["docker", "docker-compose", "nodejs", "python", "static", "nextjs", "react"]).default("docker"),
  domain: z.string().optional(),
  enableSsl: z.boolean().default(false),
  internalPort: z.number().int().optional(),
});

// POST /api/servers/:serverId/applications
router.post("/servers/:serverId/applications", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const parsed = DeploySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [app] = await db.insert(applicationsTable).values({
    serverId,
    name: parsed.data.name,
    domain: parsed.data.domain,
    deploymentType: parsed.data.deploymentType,
    source: parsed.data.source,
    status: "DEPLOYING",
  }).returning();

  const [deployment] = await db.insert(deploymentsTable).values({
    applicationId: app.id,
    serverId,
    source: parsed.data.source,
    triggeredBy: user.sub,
    status: "QUEUED",
  }).returning();

  const [job] = await db.insert(backgroundJobsTable).values({
    type: "app_deploy",
    serverId,
    payload: { applicationId: app.id, deploymentId: deployment.id, ...parsed.data },
    triggeredBy: user.sub,
  }).returning();

  await logAuditEvent({ userId: user.sub, serverId, action: "application.deploy", targetType: "application", targetId: String(app.id), req });

  res.status(201).json({ application: app, deployment, jobId: job.id });
});

// GET /api/servers/:serverId/applications/:id/deployments
router.get("/servers/:serverId/applications/:id/deployments", requireAuth, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const deployments = await db.select().from(deploymentsTable)
    .where(eq(deploymentsTable.applicationId, id))
    .orderBy(desc(deploymentsTable.createdAt))
    .limit(20);
  res.json(deployments);
});

// POST /api/servers/:serverId/applications/:id/:action
router.post("/servers/:serverId/applications/:id/:action", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const validActions = ["start", "stop", "restart", "redeploy"];
  if (!validActions.includes(action)) {
    res.status(400).json({ error: `Invalid action. Must be one of: ${validActions.join(", ")}` });
    return;
  }

  await logAuditEvent({ userId: user.sub, serverId, action: `application.${action}`, targetType: "application", targetId: String(id), req });
  res.json({ ok: true, action, applicationId: id });
});

// DELETE /api/servers/:serverId/applications/:id
router.delete("/servers/:serverId/applications/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  await db.delete(applicationsTable).where(and(eq(applicationsTable.id, id), eq(applicationsTable.serverId, serverId)));
  await logAuditEvent({ userId: user.sub, serverId, action: "application.delete", targetType: "application", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
