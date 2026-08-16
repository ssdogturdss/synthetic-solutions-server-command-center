/**
 * System monitoring API — combines multiple agent endpoints into a unified
 * SystemData payload that the mobile client expects.
 *
 * Agent routes used (from apps/server-agent/src/routes/):
 *   GET  /metrics                 → cpu, memory, disk, network, os (metrics.ts)
 *   GET  /metrics/processes       → { total, running, list[] }   (metrics.ts)
 *   GET  /services                → [{ name, status, raw }]       (services.ts)
 *   POST /services/:name/:action  → { ok }                        (services.ts)
 */
import { Router, type IRouter } from "express";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { getOwnedServer, fetchAgent, sendAgentError, AgentError } from "../../lib/agent-proxy";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

function param(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? "" : v ?? "";
}

function serverId(req: AuthenticatedRequest): number {
  return parseInt(param(req.params.serverId), 10);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface AgentMetrics {
  cpu: { currentLoad: number; cores: Array<{ load: number }>; loadAverage: number[] };
  memory: { total: number; used: number; free: number; available: number; swapTotal: number; swapUsed: number };
  disk: Array<{ mount: string; type: string; size: number; used: number; available: number; use: number }>;
  network: Array<{ iface: string; rxSec: number; txSec: number; rxBytes: number; txBytes: number }>;
  temperature?: { main: number | null; max: number | null };
  os?: { platform: string; distro: string; release: string; kernel: string; hostname: string; arch: string; uptime: number };
}

interface AgentProcess {
  pid: number; name: string; cpu: number; mem: number; memRss: number;
  user: string; command: string; started?: string;
}

interface AgentService {
  name: string; status: string; raw: string;
}

function buildSystemData(
  metrics: AgentMetrics,
  procs: { total: number; running: number; list: AgentProcess[] },
  services: AgentService[],
) {
  const BYTES = 1024 * 1024; // bytes → MB
  const GB = 1024 * 1024 * 1024; // bytes → GB
  const MBPS = 1024 * 1024; // bytes/s → Mbps
  const mem = metrics.memory;

  return {
    // Memory — included so the mobile MemoryCard can be rendered
    memory: {
      totalGb:     Math.round((mem.total  / GB) * 100) / 100,
      usedGb:      Math.round((mem.used   / GB) * 100) / 100,
      freeGb:      Math.round((mem.free   / GB) * 100) / 100,
      swapTotalGb: Math.round((mem.swapTotal / GB) * 100) / 100,
      swapUsedGb:  Math.round((mem.swapUsed  / GB) * 100) / 100,
    },
    cpuCores: (metrics.cpu.cores ?? []).map((c, i) => ({
      core: i,
      percent: Math.round(c.load * 10) / 10,
    })),
    mountPoints: (metrics.disk ?? []).map((d) => ({
      device: d.type,
      mountpoint: d.mount,
      totalGb: Math.round((d.size / GB) * 10) / 10,
      usedGb: Math.round((d.used / GB) * 10) / 10,
      usedPercent: Math.round(d.use * 10) / 10,
    })),
    netInterfaces: (metrics.network ?? []).map((n) => ({
      name: n.iface,
      ip: "",
      rxMbps: Math.round(((n.rxSec ?? 0) / MBPS) * 100) / 100,
      txMbps: Math.round(((n.txSec ?? 0) / MBPS) * 100) / 100,
      rxTotalMb: Math.round((n.rxBytes ?? 0) / BYTES),
      txTotalMb: Math.round((n.txBytes ?? 0) / BYTES),
    })),
    processes: (procs.list ?? []).map((p) => ({
      pid: p.pid,
      name: p.name,
      user: p.user ?? "",
      cpuPercent: Math.round(p.cpu * 10) / 10,
      memPercent: Math.round(p.mem * 10) / 10,
      memRssMb: Math.round((p.memRss ?? 0) / BYTES),
      status: "running",
      command: p.command ?? p.name,
    })),
    services: services.map((s) => ({
      name: s.name,
      displayName: s.name.charAt(0).toUpperCase() + s.name.slice(1),
      activeState: s.status === "running" ? "active" : s.raw === "failed" ? "failed" : "inactive",
      subState: s.raw ?? s.status,
    })),
    updatedAt: Date.now(),
  };
}

// ─── GET /api/servers/:serverId/system — combined snapshot ────────────────────

router.get("/servers/:serverId/system", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  try {
    const server = await getOwnedServer(sid, user.sub);

    // Fetch all three endpoints in parallel
    const [metricsRes, procsRes, servicesRes] = await Promise.all([
      fetchAgent(server, "/metrics"),
      fetchAgent(server, "/metrics/processes"),
      fetchAgent(server, "/services"),
    ]);

    // If any fail with a non-200, surface the first error
    for (const [label, r] of [["metrics", metricsRes], ["processes", procsRes], ["services", servicesRes]] as [string, Response][]) {
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        res.status(r.status).json({ error: (body as Record<string,string>).error ?? `Agent ${label} error ${r.status}` });
        return;
      }
    }

    const [metrics, procs, services] = await Promise.all([
      metricsRes.json() as Promise<AgentMetrics>,
      procsRes.json() as Promise<{ total: number; running: number; list: AgentProcess[] }>,
      servicesRes.json() as Promise<AgentService[]>,
    ]);

    res.json(buildSystemData(metrics, procs, services));
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── GET /api/servers/:serverId/system/processes ──────────────────────────────

router.get("/servers/:serverId/system/processes", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/metrics/processes");
    if (!agentRes.ok) {
      const body = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (body as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = await agentRes.json() as { list: AgentProcess[] };
    const BYTES = 1024 * 1024;
    res.json((raw.list ?? []).map((p) => ({
      pid: p.pid, name: p.name, user: p.user ?? "", cpuPercent: p.cpu,
      memPercent: p.mem, memRssMb: Math.round((p.memRss ?? 0) / BYTES),
      status: "running", command: p.command ?? p.name,
    })));
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── GET /api/servers/:serverId/system/services ───────────────────────────────

router.get("/servers/:serverId/system/services", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, "/services");
    if (!agentRes.ok) {
      const body = await agentRes.json().catch(() => ({}));
      res.status(agentRes.status).json({ error: (body as Record<string,string>).error ?? "Agent error" });
      return;
    }
    const raw = await agentRes.json() as AgentService[];
    res.json(raw.map((s) => ({
      name: s.name,
      displayName: s.name.charAt(0).toUpperCase() + s.name.slice(1),
      activeState: s.status === "running" ? "active" : s.raw === "failed" ? "failed" : "inactive",
      subState: s.raw ?? s.status,
    })));
  } catch (err) {
    sendAgentError(res, err);
  }
});

// ─── POST /api/servers/:serverId/system/services/:name/:action ────────────────

const ServiceActionSchema = z.enum(["start", "stop", "restart", "enable", "disable"]);

router.post("/servers/:serverId/system/services/:name/:action", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const sid = serverId(req as AuthenticatedRequest);
  const name = param(req.params.name);
  const actionParsed = ServiceActionSchema.safeParse(param(req.params.action));
  if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  if (!actionParsed.success) {
    res.status(400).json({ error: "Invalid action. Use: start|stop|restart|enable|disable" });
    return;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid service name" });
    return;
  }
  const action = actionParsed.data;
  try {
    const server = await getOwnedServer(sid, user.sub);
    const agentRes = await fetchAgent(server, `/services/${encodeURIComponent(name)}/${action}`, "POST");
    const data = await agentRes.json().catch(() => ({}));
    if (!agentRes.ok) {
      res.status(agentRes.status).json({ error: (data as Record<string,string>).error ?? "Agent error" });
      return;
    }
    await logAuditEvent({ userId: user.sub, serverId: sid, action: `system.service.${action}`, targetType: "service", targetId: name, req });
    res.json(data);
  } catch (err) {
    sendAgentError(res, err);
  }
});

export default router;
