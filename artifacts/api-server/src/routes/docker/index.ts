/**
 * Docker API — proxies to the server agent and normalises response shapes
 * to match the mobile client's TypeScript types.
 *
 * Agent routes available (from apps/server-agent/src/routes/docker.ts):
 *   GET  /docker/containers          → names[], image, state, status, ports, created
 *   POST /docker/containers/:id/:action
 *   GET  /docker/containers/:id/logs → { logs: string }
 *   GET  /docker/containers/:id/stats
 *   GET  /docker/images              → id, repoTags, size (bytes), created
 *   POST /docker/images/pull
 *   DELETE /docker/images/:id
 *   GET  /docker/volumes             → raw Dockerode Volume[]
 *   GET  /docker/networks            → id, name, driver, scope
 */
import { Router, type IRouter } from "express";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { proxyAgent, getOwnedServer, fetchAgent, sendAgentError, AgentError } from "../../lib/agent-proxy";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

/** Normalise Express params that can be string | string[] */
function param(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? "" : v ?? "";
}

function serverId(req: AuthenticatedRequest): number {
  return parseInt(param(req.params.serverId), 10);
}

// ─── Containers ───────────────────────────────────────────────────────────────

// ─── Port normalisation ────────────────────────────────────────────────────────

/**
 * Translate Dockerode's port objects into the mobile DockerPort shape.
 *
 * Dockerode returns:  { PublicPort?: number, PrivatePort: number, Type: string }
 * Mobile expects:     { hostPort: number, containerPort: number, protocol: string }
 */
interface RawPort {
  PublicPort?: number;
  PrivatePort?: number;
  Type?: string;
  // normalised forms the agent might already have emitted
  hostPort?: number;
  containerPort?: number;
  protocol?: string;
}

function normalisePorts(ports: unknown): { hostPort: number; containerPort: number; protocol: string }[] {
  if (!Array.isArray(ports)) return [];
  return (ports as RawPort[]).map((p) => ({
    hostPort: p.PublicPort ?? p.hostPort ?? 0,
    containerPort: p.PrivatePort ?? p.containerPort ?? 0,
    protocol: p.Type ?? p.protocol ?? "tcp",
  }));
}

// ─── Stats parsing ────────────────────────────────────────────────────────────

interface DockerStats {
  cpu_stats?: {
    cpu_usage?: { total_usage?: number };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: { total_usage?: number };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
  };
  networks?: Record<string, { rx_bytes?: number; tx_bytes?: number }>;
}

/**
 * Parse a Dockerode stats object into the mobile shape.
 * CPU % formula: (Δcpu / Δsystem) × numCpus × 100
 * Returns zeros on any missing or zero denominator.
 */
function parseStats(stats: DockerStats): {
  cpuPercent: number;
  memUsageMb: number;
  memLimitMb: number;
  netRxMb: number;
  netTxMb: number;
} {
  // CPU
  const cpuDelta =
    (stats.cpu_stats?.cpu_usage?.total_usage ?? 0) -
    (stats.precpu_stats?.cpu_usage?.total_usage ?? 0);
  const sysDelta =
    (stats.cpu_stats?.system_cpu_usage ?? 0) -
    (stats.precpu_stats?.system_cpu_usage ?? 0);
  const numCpus = stats.cpu_stats?.online_cpus ?? 1;
  const cpuPercent =
    sysDelta > 0 ? Math.round(((cpuDelta / sysDelta) * numCpus * 100) * 100) / 100 : 0;

  // Memory (bytes → MB)
  const memUsageMb = Math.round((stats.memory_stats?.usage ?? 0) / 1024 / 1024);
  const memLimitMb = Math.round((stats.memory_stats?.limit ?? 0) / 1024 / 1024);

  // Network (sum across all interfaces, bytes → MB)
  let rxBytes = 0;
  let txBytes = 0;
  for (const iface of Object.values(stats.networks ?? {})) {
    rxBytes += iface.rx_bytes ?? 0;
    txBytes += iface.tx_bytes ?? 0;
  }
  const netRxMb = Math.round((rxBytes / 1024 / 1024) * 100) / 100;
  const netTxMb = Math.round((txBytes / 1024 / 1024) * 100) / 100;

  return { cpuPercent, memUsageMb, memLimitMb, netRxMb, netTxMb };
}

// ─── Container normalisation ───────────────────────────────────────────────────

/**
 * Normalise agent container shape:
 * { id, names: string[], image, state, status, ports: RawPort[], created: number }
 * →
 * { id, name, image, state, status, ports: DockerPort[], createdAt }
 * (stats fields populated separately via fetchContainerStats)
 */
function normaliseContainer(c: Record<string, unknown>) {
  const names = (c.names as string[] | undefined) ?? [];
  const name = names[0]?.replace(/^\//, "") ?? (c.id as string ?? "").slice(0, 12);
  return {
    id: c.id as string,
    name,
    image: c.image,
    imageId: c.imageId ?? c.image_id ?? "",
    state: c.state,
    status: c.status,
    ports: normalisePorts(c.ports),
    cpuPercent: 0,
    memUsageMb: 0,
    memLimitMb: 0,
    netRxMb: 0,
    netTxMb: 0,
    createdAt: c.created
      ? new Date((c.created as number) * 1000).toISOString()
      : null,
  };
}

/** Fetch live stats for one container, returning zero-filled values on failure. */
async function fetchContainerStats(
  server: Parameters<typeof fetchAgent>[0],
  containerId: string,
): Promise<ReturnType<typeof parseStats>> {
  try {
    const statsRes = await fetchAgent(
      server,
      `/docker/containers/${encodeURIComponent(containerId)}/stats`,
    );
    if (!statsRes.ok) return { cpuPercent: 0, memUsageMb: 0, memLimitMb: 0, netRxMb: 0, netTxMb: 0 };
    return parseStats((await statsRes.json()) as DockerStats);
  } catch {
    return { cpuPercent: 0, memUsageMb: 0, memLimitMb: 0, netRxMb: 0, netTxMb: 0 };
  }
}

// GET /api/servers/:serverId/docker/containers
//
// Fetches the container list then enriches each running container with live
// stats from /docker/containers/:id/stats (bounded to 5 concurrent fetches).
router.get("/servers/:serverId/docker/containers", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/docker/containers?all=true");
    if (!agentRes.ok) {
      const err = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (err as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = (await agentRes.json()) as Record<string, unknown>[];
    const containers = raw.map(normaliseContainer);

    // Enrich running containers with live stats — max 5 concurrent to stay bounded.
    const running = containers.filter((c) => c.state === "running");
    const CONCURRENCY = 5;
    for (let i = 0; i < running.length; i += CONCURRENCY) {
      const batch = running.slice(i, i + CONCURRENCY);
      const statsBatch = await Promise.all(
        batch.map((c) => fetchContainerStats(server, c.id)),
      );
      batch.forEach((c, j) => {
        const s = statsBatch[j]!;
        c.cpuPercent  = s.cpuPercent;
        c.memUsageMb  = s.memUsageMb;
        c.memLimitMb  = s.memLimitMb;
        c.netRxMb     = s.netRxMb;
        c.netTxMb     = s.netTxMb;
      });
    }

    res.json(containers);
  } catch (err) {
    sendAgentError(res, err);
  }
});

// GET /api/servers/:serverId/docker/containers/:containerId/logs
router.get("/servers/:serverId/docker/containers/:containerId/logs", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  const containerId = param(req.params.containerId);
  const tail = req.query.tail ?? "100";
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, `/docker/containers/${encodeURIComponent(containerId)}/logs?tail=${tail}`);
    if (!agentRes.ok) {
      const err = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (err as Record<string,string>).error ?? "Agent error" });
      return;
    }
    // Agent returns: { logs: "line1\nline2\n..." }
    const raw = await agentRes.json() as { logs?: string };
    const lines = (raw.logs ?? "").split("\n").filter(Boolean);
    res.json({ lines });
  } catch (err) {
    sendAgentError(res, err);
  }
});

// POST /api/servers/:serverId/docker/containers/:containerId/:action
const ContainerActionSchema = z.enum(["start", "stop", "restart", "remove", "pause", "unpause"]);

router.post("/servers/:serverId/docker/containers/:containerId/:action", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  const containerId = param(req.params.containerId);
  const actionParsed = ContainerActionSchema.safeParse(param(req.params.action));
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  if (!actionParsed.success) { res.status(400).json({ error: "Invalid action" }); return; }
  const action = actionParsed.data;
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, `/docker/containers/${encodeURIComponent(containerId)}/${action}`, "POST");
    const data = await agentRes.json().catch(() => ({}));
    if (!agentRes.ok) {
      res.status(agentRes.status).json({ error: (data as Record<string,string>).error ?? "Agent error" });
      return;
    }
    await logAuditEvent({ userId: user.sub, serverId: sid, action: `docker.container.${action}`, targetType: "container", targetId: containerId, req });
    res.json(data);
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── Images ────────────────────────────────────────────────────────────────────

/**
 * Normalise agent image shape:
 * { id, repoTags: string[], size: number (bytes), created: number }
 * →
 * { id, tags: string[], sizeMb: number, createdAt: string }
 */
function normaliseImage(i: Record<string, unknown>) {
  const sizeBytes = (i.size as number | undefined) ?? 0;
  return {
    id: i.id,
    tags: (i.repoTags as string[] | undefined) ?? [],
    sizeMb: Math.round(sizeBytes / 1024 / 1024),
    createdAt: i.created
      ? new Date((i.created as number) * 1000).toISOString()
      : null,
  };
}

// GET /api/servers/:serverId/docker/images
router.get("/servers/:serverId/docker/images", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/docker/images");
    if (!agentRes.ok) {
      const err = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (err as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = (await agentRes.json()) as Record<string, unknown>[];
    res.json(raw.map(normaliseImage));
  } catch (err) {
    sendAgentError(res, err);
  }
});

// POST /api/servers/:serverId/docker/images/pull
const PullImageSchema = z.object({ image: z.string().min(1).regex(/^[a-zA-Z0-9/._:-]+$/, "Invalid image name format") });

router.post("/servers/:serverId/docker/images/pull", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  const parsed = PullImageSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  try {
    const { data } = await proxyAgent(req, sid, user.sub, "/docker/images/pull", "POST", parsed.data);
    await logAuditEvent({ userId: user.sub, serverId: sid, action: "docker.image.pull", targetType: "image", targetId: parsed.data.image, req });
    res.json(data);
  } catch (err) {
    sendAgentError(res, err);
  }
});

// DELETE /api/servers/:serverId/docker/images/:imageId
router.delete("/servers/:serverId/docker/images/:imageId", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  const imageId = param(req.params.imageId);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const { data } = await proxyAgent(req, sid, user.sub, `/docker/images/${encodeURIComponent(imageId)}`, "DELETE");
    await logAuditEvent({ userId: user.sub, serverId: sid, action: "docker.image.remove", targetType: "image", targetId: imageId, req });
    res.json(data);
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── Volumes ──────────────────────────────────────────────────────────────────

/**
 * Normalise Dockerode Volume shape:
 * { Name, Driver, Mountpoint, CreatedAt, ... }
 * →
 * { name, driver, mountpoint, sizeMb?, createdAt }
 */
function normaliseVolume(v: Record<string, unknown>) {
  return {
    name: v.Name ?? v.name,
    driver: v.Driver ?? v.driver ?? "local",
    mountpoint: v.Mountpoint ?? v.mountpoint ?? "",
    sizeMb: undefined,
    createdAt: v.CreatedAt ?? v.createdAt ?? null,
  };
}

// GET /api/servers/:serverId/docker/volumes
router.get("/servers/:serverId/docker/volumes", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/docker/volumes");
    if (!agentRes.ok) {
      const err = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (err as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = (await agentRes.json()) as Record<string, unknown>[];
    res.json(raw.map(normaliseVolume));
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── Networks ─────────────────────────────────────────────────────────────────

/**
 * Normalise agent network shape:
 * { id, name, driver, scope }
 * →
 * { id, name, driver, scope, containers: 0 }
 */
function normaliseNetwork(n: Record<string, unknown>) {
  return {
    id: n.id,
    name: n.name,
    driver: n.driver,
    scope: n.scope,
    subnet: n.subnet,
    gateway: n.gateway,
    containers: (n.containers as number | undefined) ?? 0,
  };
}

// GET /api/servers/:serverId/docker/networks
router.get("/servers/:serverId/docker/networks", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/docker/networks");
    if (!agentRes.ok) {
      const err = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (err as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = (await agentRes.json()) as Record<string, unknown>[];
    res.json(raw.map(normaliseNetwork));
  } catch (err) {
    sendAgentError(res, err);
  }
});

export default router;
