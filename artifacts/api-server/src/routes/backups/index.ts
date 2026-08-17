import { Router, type IRouter } from "express";
import { db, backupsTable, backgroundJobsTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { getOwnedServer, fetchAgent, sendAgentError } from "../../lib/agent-proxy";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

// GET /api/servers/:serverId/backups
router.get("/servers/:serverId/backups", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(param(req.params.serverId), 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const limit = Math.min(parseInt((req.query.limit as string) || "50", 10), 200);
  const backups = await db.select().from(backupsTable)
    .where(eq(backupsTable.serverId, serverId))
    .orderBy(desc(backupsTable.createdAt))
    .limit(limit);
  res.json(backups);
});

// POST /api/servers/:serverId/backups
router.post("/servers/:serverId/backups", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(param(req.params.serverId), 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const Schema = z.object({
    name: z.string().min(1).max(100),
    type: z.enum(["application", "docker_volume", "postgres", "vm_snapshot", "nginx_config", "full"]),
    destinationType: z.enum(["local", "s3", "external"]).default("local"),
    destination: z.string().optional(),
    targetId: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [backup] = await db.insert(backupsTable).values({
    serverId,
    ...parsed.data,
    status: "PENDING",
  }).returning();

  const [job] = await db.insert(backgroundJobsTable).values({
    type: "backup_run",
    serverId,
    payload: { backupId: backup.id, ...parsed.data },
    triggeredBy: user.sub,
  }).returning();

  const { enqueueJob } = await import("../../lib/jobs");
  await enqueueJob("backup_run", { serverId, backupId: backup.id, ...parsed.data }, job.id);

  await logAuditEvent({ userId: user.sub, serverId, action: "backup.create", targetType: "backup", targetId: String(backup.id), result: "SUCCESS", req });
  res.status(201).json({ backup, jobId: job.id });
});

// GET /api/servers/:serverId/backups/:id
router.get("/servers/:serverId/backups/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(param(req.params.serverId), 10);
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid params" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [backup] = await db.select().from(backupsTable)
    .where(and(eq(backupsTable.id, id), eq(backupsTable.serverId, serverId)))
    .limit(1);
  if (!backup) { res.status(404).json({ error: "Backup not found" }); return; }
  res.json(backup);
});

// DELETE /api/servers/:serverId/backups/:id
router.delete("/servers/:serverId/backups/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(param(req.params.serverId), 10);
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid params" }); return; }

  try { await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [backup] = await db.select().from(backupsTable)
    .where(and(eq(backupsTable.id, id), eq(backupsTable.serverId, serverId)))
    .limit(1);
  if (!backup) { res.status(404).json({ error: "Backup not found" }); return; }

  if (backup.destinationType === "local" && backup.destination) {
    try {
      const server = await getOwnedServer(serverId, user.sub);
      const raw = await fetchAgent(server, `/backup/${id}`, "DELETE");
      await raw.json(); // consume
    } catch {
      // Non-fatal: the file may already be gone
    }
  }

  await db.delete(backupsTable).where(eq(backupsTable.id, id));
  await logAuditEvent({ userId: user.sub, serverId, action: "backup.delete", targetType: "backup", targetId: String(id), result: "SUCCESS", req });
  res.status(204).send();
});

// POST /api/servers/:serverId/backups/:id/restore
router.post("/servers/:serverId/backups/:id/restore", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(param(req.params.serverId), 10);
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid params" }); return; }

  const Schema = z.object({ confirmed: z.boolean() });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success || !parsed.data.confirmed) {
    res.status(400).json({ error: "confirmed:true is required for restore" });
    return;
  }

  let server;
  try { server = await getOwnedServer(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const [backup] = await db.select().from(backupsTable)
    .where(and(eq(backupsTable.id, id), eq(backupsTable.serverId, serverId)))
    .limit(1);
  if (!backup) { res.status(404).json({ error: "Backup not found" }); return; }
  if (backup.status !== "SUCCESS") {
    res.status(400).json({ error: "Only completed backups can be restored" });
    return;
  }

  // Create a DB job record to track the restore operation
  const [job] = await db.insert(backgroundJobsTable).values({
    type: "backup_run",
    serverId,
    payload: {
      action: "restore",
      backupId: id,
      type: backup.type,
      destinationType: backup.destinationType,
      destination: backup.destination,
      targetId: backup.targetId,
    },
    triggeredBy: user.sub,
  }).returning();

  await db.update(backgroundJobsTable)
    .set({ status: "RUNNING", startedAt: new Date() })
    .where(eq(backgroundJobsTable.id, job.id));

  // Kick off restore on the agent — response streams while restore runs
  try {
    const raw = await fetchAgent(server, `/backup/${id}/restore`, "POST", { confirmed: true }, 300_000);
    const agentRes = await raw.json() as { ok: boolean; path?: string; error?: string };

    if (agentRes.ok) {
      await db.update(backgroundJobsTable)
        .set({ status: "SUCCESS", completedAt: new Date(), progress: 100 })
        .where(eq(backgroundJobsTable.id, job.id));
      await logAuditEvent({ userId: user.sub, serverId, action: "backup.restore", targetType: "backup", targetId: String(id), result: "SUCCESS", req });
      res.json({ ok: true, jobId: job.id, path: agentRes.path });
    } else {
      await db.update(backgroundJobsTable)
        .set({ status: "FAILED", completedAt: new Date(), error: agentRes.error ?? "Agent restore failed" })
        .where(eq(backgroundJobsTable.id, job.id));
      await logAuditEvent({ userId: user.sub, serverId, action: "backup.restore", targetType: "backup", targetId: String(id), result: "FAILURE", req });
      res.status(502).json({ error: agentRes.error ?? "Restore failed on server" });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.update(backgroundJobsTable)
      .set({ status: "FAILED", completedAt: new Date(), error: msg })
      .where(eq(backgroundJobsTable.id, job.id));
    sendAgentError(res, err);
  }
});

export default router;
