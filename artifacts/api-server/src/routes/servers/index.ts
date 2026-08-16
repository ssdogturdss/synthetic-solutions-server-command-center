import { Router, type IRouter } from "express";
import { db, serversTable, enrollmentCodesTable } from "@workspace/db";
import { eq, and, gt } from "drizzle-orm";
import { z } from "zod";
import crypto from "crypto";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

// GET /api/servers
router.get("/servers", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const servers = await db
    .select({
      id: serversTable.id,
      name: serversTable.name,
      host: serversTable.host,
      port: serversTable.port,
      status: serversTable.status,
      capabilities: serversTable.capabilities,
      osInfo: serversTable.osInfo,
      lastSeenAt: serversTable.lastSeenAt,
      createdAt: serversTable.createdAt,
    })
    .from(serversTable)
    .where(eq(serversTable.ownerId, user.sub));

  res.json(servers);
});

// GET /api/servers/:id
router.get("/servers/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [server] = await db
    .select()
    .from(serversTable)
    .where(and(eq(serversTable.id, id), eq(serversTable.ownerId, user.sub)))
    .limit(1);

  if (!server) { res.status(404).json({ error: "Server not found" }); return; }

  res.json({
    id: server.id,
    name: server.name,
    host: server.host,
    port: server.port,
    status: server.status,
    capabilities: server.capabilities,
    osInfo: server.osInfo,
    lastSeenAt: server.lastSeenAt,
    createdAt: server.createdAt,
  });
});

// POST /api/servers — create a pending server record and generate enrollment code
const CreateServerSchema = z.object({
  name: z.string().min(1).max(64),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).optional().default(7777),
});

router.post("/servers", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const parsed = CreateServerSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [server] = await db
    .insert(serversTable)
    .values({ name: parsed.data.name, host: parsed.data.host, port: parsed.data.port, ownerId: user.sub })
    .returning();

  // Generate 6-digit enrollment code
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  await db.insert(enrollmentCodesTable).values({
    serverId: server.id,
    codeHash: hashCode(code),
    expiresAt,
  });

  await logAuditEvent({ userId: user.sub, action: "server.create", targetType: "server", targetId: String(server.id), req });

  res.status(201).json({ server: { id: server.id, name: server.name, host: server.host, port: server.port, status: server.status }, enrollmentCode: code, expiresAt });
});

// POST /api/servers/enroll — mobile submits enrollment code to pair a server
const EnrollSchema = z.object({
  code: z.string().length(6),
  serverName: z.string().optional(),
  capabilities: z.record(z.unknown()).optional(),
  osInfo: z.string().optional(),
});

router.post("/servers/enroll", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const parsed = EnrollSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const codeHash = hashCode(parsed.data.code);
  const [enrollment] = await db
    .select()
    .from(enrollmentCodesTable)
    .where(
      and(
        eq(enrollmentCodesTable.codeHash, codeHash),
        eq(enrollmentCodesTable.used, false),
        gt(enrollmentCodesTable.expiresAt, new Date()),
      ),
    )
    .limit(1);

  if (!enrollment) {
    res.status(400).json({ error: "Invalid, expired, or already-used enrollment code" });
    return;
  }

  // Generate agent token
  const agentToken = crypto.randomBytes(32).toString("hex");
  const agentTokenHash = crypto.createHash("sha256").update(agentToken).digest("hex");

  await db
    .update(enrollmentCodesTable)
    .set({ used: true, usedAt: new Date() })
    .where(eq(enrollmentCodesTable.id, enrollment.id));

  let serverId = enrollment.serverId;
  if (serverId) {
    await db
      .update(serversTable)
      .set({
        status: "ONLINE",
        agentTokenHash,
        capabilities: parsed.data.capabilities,
        osInfo: parsed.data.osInfo,
        lastSeenAt: new Date(),
      })
      .where(eq(serversTable.id, serverId));
  } else {
    const [server] = await db
      .insert(serversTable)
      .values({
        name: parsed.data.serverName ?? "My Server",
        host: "unknown",
        port: 7777,
        ownerId: user.sub,
        status: "ONLINE",
        agentTokenHash,
        capabilities: parsed.data.capabilities,
        osInfo: parsed.data.osInfo,
      })
      .returning();
    serverId = server.id;
  }

  await logAuditEvent({ userId: user.sub, action: "server.enroll", targetType: "server", targetId: String(serverId), req });

  res.json({ agentToken, serverId });
});

// DELETE /api/servers/:id
router.delete("/servers/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [deleted] = await db
    .delete(serversTable)
    .where(and(eq(serversTable.id, id), eq(serversTable.ownerId, user.sub)))
    .returning();

  if (!deleted) { res.status(404).json({ error: "Server not found" }); return; }

  await logAuditEvent({ userId: user.sub, action: "server.delete", targetType: "server", targetId: String(id), req });
  res.sendStatus(204);
});

// POST /api/servers/:id/heartbeat — agent heartbeat
router.post("/servers/:id/heartbeat", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const agentToken = req.headers["x-agent-token"] as string;
  if (!agentToken) { res.status(401).json({ error: "Missing agent token" }); return; }

  const hash = crypto.createHash("sha256").update(agentToken).digest("hex");
  const [server] = await db
    .select()
    .from(serversTable)
    .where(and(eq(serversTable.id, id), eq(serversTable.agentTokenHash!, hash)))
    .limit(1);

  if (!server) { res.status(401).json({ error: "Invalid agent token" }); return; }

  await db
    .update(serversTable)
    .set({ lastSeenAt: new Date(), status: "ONLINE" })
    .where(eq(serversTable.id, id));

  res.json({ ok: true });
});

export default router;
