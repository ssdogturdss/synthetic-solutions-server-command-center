import { Router, type IRouter } from "express";
import { db, serversTable, enrollmentCodesTable } from "@workspace/db";
import { eq, and, gt } from "drizzle-orm";
import { z } from "zod";
import crypto from "crypto";
import rateLimit from "express-rate-limit";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { encryptToken } from "../../lib/token-crypto.js";
import { getBroadcaster } from "../../lib/jobs";

// Strict rate limiter for enrollment: 5 attempts per 15 min per IP.
// This limits online/distributed brute-force against the 6-digit code space.
const enrollRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  message: { error: "Too many enrollment attempts. Please wait 15 minutes before trying again." },
  skipSuccessfulRequests: false,
});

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
  /**
   * Transport scheme.  "https" (default) requires the agent to be behind
   * NGINX or another TLS reverse proxy.  "http" is accepted only for local
   * development and is blocked by the SSRF filter in production (all private/
   * loopback addresses are rejected).
   */
  scheme: z.enum(["https", "http"]).default("https"),
  /**
   * Default port follows the scheme: 443 for HTTPS (standard NGINX/TLS),
   * 7777 for HTTP (local development).
   */
  port: z.number().int().min(1).max(65535).optional(),
});

router.post("/servers", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const parsed = CreateServerSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  // Default port follows scheme: 443 for HTTPS, 7777 for HTTP (dev)
  const port = parsed.data.port ?? (parsed.data.scheme === "https" ? 443 : 7777);

  const [server] = await db
    .insert(serversTable)
    .values({
      name: parsed.data.name,
      host: parsed.data.host,
      scheme: parsed.data.scheme,
      port,
      ownerId: user.sub,
    })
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

  res.status(201).json({
    server: { id: server.id, name: server.name, host: server.host, port: server.port, scheme: server.scheme, status: server.status },
    enrollmentCode: code,
    expiresAt,
    setupGuide: {
      agentInstall: "curl -fsSL https://raw.githubusercontent.com/synthetic-solutions/agent/main/install.sh | bash",
      nginxTemplate: `
# /etc/nginx/sites-available/synthetic-agent
server {
    listen 443 ssl;
    server_name ${parsed.data.host};

    ssl_certificate /etc/letsencrypt/live/${parsed.data.host}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${parsed.data.host}/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:7777;
        proxy_set_header Host $host;
        proxy_set_header X-Agent-Token $http_x_agent_token;
    }
}`.trim(),
      enrollCommand: `synthetic-agent enroll --code=<CODE> --api=https://<API_HOST>`,
    },
  });
});

// POST /api/servers/enroll — agent calls this (no user auth; enrollment code is the auth mechanism)
// The server agent on Ubuntu runs: synthetic-agent enroll --code=XXXXXX --api=https://...
// The agent calls this endpoint with the 6-digit code and receives an agentToken for future heartbeats.
const EnrollSchema = z.object({
  code: z.string().length(6),
  serverName: z.string().optional(),
  capabilities: z.record(z.unknown()).optional(),
  osInfo: z.string().optional(),
});

router.post("/servers/enroll", enrollRateLimit, async (req, res): Promise<void> => {
  const parsed = EnrollSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const codeHash = hashCode(parsed.data.code);

  // Atomic consume: the WHERE clause includes `used = false AND expires_at > NOW()`,
  // so only one concurrent request can succeed — the DB UPDATE is serialized by the
  // engine and a second request will match 0 rows even if it races the first.
  const [consumed] = await db
    .update(enrollmentCodesTable)
    .set({ used: true, usedAt: new Date() })
    .where(
      and(
        eq(enrollmentCodesTable.codeHash, codeHash),
        eq(enrollmentCodesTable.used, false),
        gt(enrollmentCodesTable.expiresAt, new Date()),
      ),
    )
    .returning();

  if (!consumed) {
    res.status(400).json({ error: "Invalid, expired, or already-used enrollment code" });
    return;
  }

  if (!consumed.serverId) {
    res.status(400).json({ error: "Enrollment code has no associated server" });
    return;
  }

  // Generate agent token.
  // The plaintext is returned to the agent once.  Before persisting, encrypt it
  // with AES-256-GCM (key derived from SESSION_SECRET) so that database access
  // alone is not sufficient to obtain a working bearer credential.
  const agentToken = crypto.randomBytes(32).toString("hex");
  const agentTokenHash = crypto.createHash("sha256").update(agentToken).digest("hex");
  const agentTokenEncrypted = encryptToken(agentToken);

  await db
    .update(serversTable)
    .set({
      status: "ONLINE",
      agentTokenHash,
      agentToken: agentTokenEncrypted, // stored encrypted (AES-256-GCM)
      capabilities: parsed.data.capabilities,
      osInfo: parsed.data.osInfo,
      lastSeenAt: new Date(),
    })
    .where(eq(serversTable.id, consumed.serverId));

  await logAuditEvent({ action: "server.enroll", targetType: "server", targetId: String(consumed.serverId), req });

  res.json({ agentToken, serverId: consumed.serverId });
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

// POST /api/servers/:id/heartbeat — agent heartbeat (updates lastSeenAt, keeps status ONLINE)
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

// POST /api/servers/:id/metrics — agent pushes live system metrics; broadcasts to WebSocket subscribers
const MetricsSchema = z.object({
  cpu: z.number().min(0).max(100),
  ram: z.number().min(0).max(100),
  disk: z.number().min(0).max(100),
  netRxKbps: z.number().min(0).default(0),
  netTxKbps: z.number().min(0).default(0),
  uptime: z.number().min(0).default(0),
  kernel: z.string().optional().default(""),
  ip: z.string().optional().default(""),
  loadAvg: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  vmCount: z.number().int().min(0).default(0),
  containerCount: z.number().int().min(0).default(0),
  appCount: z.number().int().min(0).default(0),
});

router.post("/servers/:id/metrics", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const agentToken = req.headers["x-agent-token"] as string;
  if (!agentToken) { res.status(401).json({ error: "Missing agent token" }); return; }

  const hash = crypto.createHash("sha256").update(agentToken).digest("hex");
  const [server] = await db
    .select({ id: serversTable.id, ownerId: serversTable.ownerId, name: serversTable.name })
    .from(serversTable)
    .where(and(eq(serversTable.id, id), eq(serversTable.agentTokenHash!, hash)))
    .limit(1);

  if (!server) { res.status(401).json({ error: "Invalid agent token" }); return; }

  const parsed = MetricsSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  // Broadcast metrics to all WebSocket clients subscribed to this server
  const broadcaster = getBroadcaster();
  if (broadcaster) {
    broadcaster.broadcast("metrics", { ...parsed.data, serverId: id, timestamp: Date.now() }, id);
  }

  // Update server lastSeenAt + status
  await db
    .update(serversTable)
    .set({ lastSeenAt: new Date(), status: "ONLINE" })
    .where(eq(serversTable.id, id));

  // Fire threshold push alerts (fire-and-forget)
  void fireMetricAlerts(server.ownerId, id, server.name, parsed.data);

  res.json({ ok: true });
});

// ── Metric threshold alert helper ─────────────────────────────────────────────

async function fireMetricAlerts(
  ownerId: number,
  serverId: number,
  serverName: string,
  metrics: { cpu: number; ram: number; disk: number },
): Promise<void> {
  try {
    const { sendPush } = await import("../../lib/push");
    if (metrics.cpu > 85) {
      await sendPush(ownerId, "alertHighCpu", {
        title: "High CPU usage ⚠️",
        body: `${serverName}: CPU at ${Math.round(metrics.cpu)}% — tap to investigate.`,
        data: { screen: "server", serverId },
      }, serverId);
    }
    if (metrics.disk > 85) {
      await sendPush(ownerId, "alertHighDisk", {
        title: "Disk almost full ⚠️",
        body: `${serverName}: Disk at ${Math.round(metrics.disk)}% — clear space soon.`,
        data: { screen: "server", serverId },
      }, serverId);
    }
    if (metrics.ram > 90) {
      await sendPush(ownerId, "alertHighMemory", {
        title: "Low memory ⚠️",
        body: `${serverName}: RAM at ${Math.round(metrics.ram)}% — check running processes.`,
        data: { screen: "server", serverId },
      }, serverId);
    }
  } catch { /* non-blocking */ }
}

export default router;
