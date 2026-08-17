/**
 * Log viewer proxy — API Server → Agent log routes.
 *
 * All log endpoints are read-only and require a valid JWT + server ownership.
 */

import { Router, type IRouter } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";
import { getOwnedServer, fetchAgent, sendAgentError } from "../../lib/agent-proxy";
import type { Request, Response } from "express";

const router: IRouter = Router();

function serverId(req: AuthenticatedRequest): number {
  const raw = req.params["serverId"];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}

function paramStr(val: string | string[] | undefined): string {
  if (!val) return "";
  return Array.isArray(val) ? (val[0] ?? "") : val;
}

// ── GET /api/servers/:serverId/logs/system ────────────────────────────────────

router.get(
  "/servers/:serverId/logs/system",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const lines = req.query.lines as string | undefined;
    const unit = req.query.unit as string | undefined;
    const since = req.query.since as string | undefined;
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const qs = new URLSearchParams();
      if (lines) qs.set("lines", lines);
      if (unit) qs.set("unit", unit);
      if (since) qs.set("since", since);
      const agentRes = await fetchAgent(server, `/logs/system?${qs}`);
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/logs/service/:name ─────────────────────────────

router.get(
  "/servers/:serverId/logs/service/:name",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const name = paramStr(req.params["name"]);
    const lines = req.query.lines as string | undefined;
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const qs = new URLSearchParams();
      if (lines) qs.set("lines", lines);
      const agentRes = await fetchAgent(
        server,
        `/logs/service/${encodeURIComponent(name)}?${qs}`,
      );
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/logs/nginx ─────────────────────────────────────

router.get(
  "/servers/:serverId/logs/nginx",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const type = req.query.type as string | undefined;
    const lines = req.query.lines as string | undefined;
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const qs = new URLSearchParams();
      if (type) qs.set("type", type);
      if (lines) qs.set("lines", lines);
      const agentRes = await fetchAgent(server, `/logs/nginx?${qs}`);
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/logs/docker/:id ────────────────────────────────

router.get(
  "/servers/:serverId/logs/docker/:id",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const id = paramStr(req.params["id"]);
    const lines = req.query.lines as string | undefined;
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const qs = new URLSearchParams();
      if (lines) qs.set("lines", lines);
      const agentRes = await fetchAgent(
        server,
        `/logs/docker/${encodeURIComponent(id)}?${qs}`,
      );
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/logs/vm/:name ──────────────────────────────────

router.get(
  "/servers/:serverId/logs/vm/:name",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const vmName = paramStr(req.params["name"]);
    const lines = req.query.lines as string | undefined;
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const qs = new URLSearchParams();
      if (lines) qs.set("lines", lines);
      const agentRes = await fetchAgent(
        server,
        `/logs/vm/${encodeURIComponent(vmName)}?${qs}`,
      );
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

export default router;
