/**
 * File manager proxy — API Server → Agent files routes.
 *
 * All file operations require a valid JWT and server ownership.
 * Write, delete, and rename operations are logged to the audit trail.
 */

import { Router, type IRouter } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";
import { getOwnedServer, fetchAgent, sendAgentError, AgentError } from "../../lib/agent-proxy";
import { logAuditEvent } from "../../lib/audit";
import type { Request, Response } from "express";

const router: IRouter = Router();

function serverId(req: AuthenticatedRequest): number {
  const raw = req.params["serverId"];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}

// ── GET /api/servers/:serverId/files — list directory ─────────────────────────

router.get(
  "/servers/:serverId/files",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const path = (req.query.path as string) || "/home";
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/files?path=${encodeURIComponent(path)}`);
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/files/read — read text file ────────────────────

router.get(
  "/servers/:serverId/files/read",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const path = req.query.path as string;
    if (!path) { res.status(400).json({ error: "path required" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/files/read?path=${encodeURIComponent(path)}`);
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── GET /api/servers/:serverId/files/search — search by name ─────────────────

router.get(
  "/servers/:serverId/files/search",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    const path = (req.query.path as string) || "/home";
    const q = req.query.q as string;
    if (!q) { res.status(400).json({ error: "q required" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(
        server,
        `/files/search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(q)}`,
      );
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── POST /api/servers/:serverId/files/write — write file ─────────────────────

router.post(
  "/servers/:serverId/files/write",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/files/write", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub,
          serverId: sid,
          action: "FILE_WRITE",
          targetType: "file",
          targetId: req.body?.path as string | undefined,
          result: "SUCCESS",
          req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── POST /api/servers/:serverId/files/mkdir ───────────────────────────────────

router.post(
  "/servers/:serverId/files/mkdir",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/files/mkdir", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub, serverId: sid, action: "FILE_MKDIR",
          targetType: "directory", targetId: req.body?.path as string | undefined,
          result: "SUCCESS", req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── POST /api/servers/:serverId/files/delete ──────────────────────────────────

router.post(
  "/servers/:serverId/files/delete",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/files/delete", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub, serverId: sid, action: "FILE_DELETE",
          targetType: "file", targetId: req.body?.path as string | undefined,
          result: "SUCCESS", req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── POST /api/servers/:serverId/files/rename ──────────────────────────────────

router.post(
  "/servers/:serverId/files/rename",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/files/rename", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub, serverId: sid, action: "FILE_RENAME",
          targetType: "file", targetId: req.body?.from as string | undefined,
          result: "SUCCESS", req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

// ── POST /api/servers/:serverId/files/copy ────────────────────────────────────

router.post(
  "/servers/:serverId/files/copy",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = serverId(r);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/files/copy", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub, serverId: sid, action: "FILE_COPY",
          targetType: "file", targetId: req.body?.from as string | undefined,
          result: "SUCCESS", req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) {
      sendAgentError(res, err);
    }
  },
);

export default router;
