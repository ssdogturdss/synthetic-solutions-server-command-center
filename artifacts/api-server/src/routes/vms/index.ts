import { Router, type IRouter } from "express";
import { db, vmsTable, backgroundJobsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

// GET /api/servers/:serverId/vms
router.get("/servers/:serverId/vms", requireAuth, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId;
  const serverId = parseInt(raw, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const vms = await db.select().from(vmsTable).where(eq(vmsTable.serverId, serverId));
  res.json(vms);
});

// GET /api/servers/:serverId/vms/:id
router.get("/servers/:serverId/vms/:id", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [vm] = await db.select().from(vmsTable).where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, serverId))).limit(1);
  if (!vm) { res.status(404).json({ error: "VM not found" }); return; }
  res.json(vm);
});

const CreateVmSchema = z.object({
  name: z.string().min(1).max(64),
  os: z.string().optional(),
  osVersion: z.string().optional(),
  cpuCount: z.number().int().min(1).max(64).default(2),
  ramMb: z.number().int().min(256).max(131072).default(2048),
  diskGb: z.number().int().min(5).max(10000).default(40),
  network: z.string().default("default"),
  autostart: z.boolean().default(false),
});

// POST /api/servers/:serverId/vms
router.post("/servers/:serverId/vms", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const parsed = CreateVmSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [vm] = await db.insert(vmsTable).values({ ...parsed.data, serverId, status: "CREATING" }).returning();

  const [job] = await db.insert(backgroundJobsTable).values({
    type: "vm_create",
    serverId,
    payload: { vmId: vm.id, ...parsed.data },
    triggeredBy: user.sub,
  }).returning();

  await logAuditEvent({ userId: user.sub, serverId, action: "vm.create", targetType: "vm", targetId: String(vm.id), req });

  res.status(201).json({ vm, jobId: job.id });
});

// POST /api/servers/:serverId/vms/:id/:action
router.post("/servers/:serverId/vms/:id/:action", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const validActions = ["start", "stop", "restart", "delete"];
  if (!validActions.includes(action)) {
    res.status(400).json({ error: `Invalid action. Must be one of: ${validActions.join(", ")}` });
    return;
  }

  const [vm] = await db.select().from(vmsTable).where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, serverId))).limit(1);
  if (!vm) { res.status(404).json({ error: "VM not found" }); return; }

  if (action === "delete") {
    await db.update(vmsTable).set({ status: "DELETING" }).where(eq(vmsTable.id, id));
  }

  await logAuditEvent({ userId: user.sub, serverId, action: `vm.${action}`, targetType: "vm", targetId: String(id), req });
  res.json({ ok: true, action, vmId: id });
});

// DELETE /api/servers/:serverId/vms/:id
router.delete("/servers/:serverId/vms/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  await db.delete(vmsTable).where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, serverId)));
  await logAuditEvent({ userId: user.sub, serverId, action: "vm.delete", targetType: "vm", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
