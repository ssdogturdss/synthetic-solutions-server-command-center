import { Router, type IRouter } from "express";
import { db, backgroundJobsTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

// GET /api/servers/:serverId/jobs
router.get("/servers/:serverId/jobs", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const limit = Math.min(parseInt(req.query.limit as string || "50", 10), 100);
  const jobs = await db.select().from(backgroundJobsTable)
    .where(eq(backgroundJobsTable.serverId, serverId))
    .orderBy(desc(backgroundJobsTable.createdAt))
    .limit(limit);
  res.json(jobs);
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
  res.json(job);
});

export default router;
