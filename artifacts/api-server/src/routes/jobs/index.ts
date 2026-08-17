import { Router, type IRouter } from "express";
import { db, backgroundJobsTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

/** Strip source.envVars from job payloads — may contain secrets (passwords, tokens). */
function redactJobPayload(job: Record<string, unknown>): Record<string, unknown> {
  const payload = job.payload as Record<string, unknown> | null | undefined;
  if (!payload || typeof payload !== "object") return job;
  const source = payload.source as Record<string, unknown> | null | undefined;
  if (!source || typeof source !== "object") return job;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { envVars: _omit, ...sourceRest } = source;
  return { ...job, payload: { ...payload, source: sourceRest } };
}

// GET /api/servers/:serverId/jobs
router.get("/servers/:serverId/jobs", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const limit = Math.min(parseInt(req.query.limit as string || "50", 10), 100);
  const jobs = await db.select().from(backgroundJobsTable)
    .where(eq(backgroundJobsTable.serverId, serverId))
    .orderBy(desc(backgroundJobsTable.createdAt))
    .limit(limit);
  res.json(jobs.map(redactJobPayload));
});

// GET /api/servers/:serverId/jobs/:id
router.get("/servers/:serverId/jobs/:id", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [job] = await db.select().from(backgroundJobsTable)
    .where(and(eq(backgroundJobsTable.id, id), eq(backgroundJobsTable.serverId, serverId)))
    .limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  res.json(redactJobPayload(job));
});

export default router;
