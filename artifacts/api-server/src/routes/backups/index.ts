import { Router, type IRouter } from "express";
import { db, backupsTable, backgroundJobsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

// GET /api/servers/:serverId/backups
router.get("/servers/:serverId/backups", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const backups = await db.select().from(backupsTable)
    .where(eq(backupsTable.serverId, serverId))
    .orderBy(desc(backupsTable.createdAt))
    .limit(50);
  res.json(backups);
});

// POST /api/servers/:serverId/backups
router.post("/servers/:serverId/backups", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const Schema = z.object({
    name: z.string().min(1),
    type: z.enum(["application", "docker_volume", "postgres", "vm_snapshot", "nginx_config", "full"]),
    destinationType: z.enum(["local", "s3", "external"]).default("local"),
    destination: z.string().optional(),
    targetId: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [backup] = await db.insert(backupsTable).values({ serverId, ...parsed.data }).returning();
  const [job] = await db.insert(backgroundJobsTable).values({
    type: "backup_run",
    serverId,
    payload: { backupId: backup.id, ...parsed.data },
    triggeredBy: user.sub,
  }).returning();

  await logAuditEvent({ userId: user.sub, serverId, action: "backup.create", targetType: "backup", targetId: String(backup.id), req });
  res.status(201).json({ backup, jobId: job.id });
});

export default router;
