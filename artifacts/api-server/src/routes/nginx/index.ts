/**
 * NGINX live-config proxy — API Server → Agent nginx routes.
 *
 * These routes proxy to the agent's actual NGINX management endpoints,
 * which generate configs, validate with `nginx -t`, backup, and reload.
 * DB nginx-rule records are kept in sync here.
 *
 * All mutating operations are audited.
 */

import { Router, type IRouter } from "express";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { getOwnedServer, fetchAgent, sendAgentError } from "../../lib/agent-proxy";
import { logAuditEvent } from "../../lib/audit";
import { db, nginxRulesTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import type { Request, Response } from "express";

const router: IRouter = Router();

function parseServerId(req: Request): number {
  const raw = req.params["serverId"];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}
function parseId(req: Request): number {
  const raw = req.params["id"];
  return parseInt(Array.isArray(raw) ? (raw[0] ?? "0") : (raw ?? "0"), 10);
}
function pStr(v: string | string[] | undefined): string {
  if (!v) return "";
  return Array.isArray(v) ? (v[0] ?? "") : v;
}

// ── GET /api/servers/:serverId/nginx/configs ──────────────────────────────────

router.get(
  "/servers/:serverId/nginx/configs",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/nginx/configs");
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── GET /api/servers/:serverId/nginx/configs/:name ────────────────────────────

router.get(
  "/servers/:serverId/nginx/configs/:name",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    const name = pStr(req.params["name"]);
    if (isNaN(sid) || !name) { res.status(400).json({ error: "Invalid params" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/nginx/configs/${encodeURIComponent(name)}`);
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── NGINX value validation ────────────────────────────────────────────────────

/**
 * Validate that a value is safe to interpolate into an NGINX config file.
 * Rejects newlines, semicolons, braces, and other directive-escaping chars
 * that would allow an OWNER/ADMIN to inject arbitrary NGINX directives.
 */
function assertSafeNginxValue(value: string, name: string): void {
  if (/[\n\r;{}]/.test(value)) {
    throw Object.assign(
      new Error(`Invalid ${name}: must not contain newlines, semicolons, or braces`),
      { status: 400 },
    );
  }
  if (value.length > 253) {
    throw Object.assign(new Error(`Invalid ${name}: too long`), { status: 400 });
  }
}

// ── POST /api/servers/:serverId/nginx/configs ─────────────────────────────────
// Creates/updates a config on the agent, atomically enables it, and reloads
// NGINX so the rule is live immediately. Validates domain and target before
// sending to prevent NGINX directive injection via newlines or semicolons.

router.post(
  "/servers/:serverId/nginx/configs",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }

    const body = req.body as { name?: string; domain?: string; target?: string; sslEnabled?: boolean; applicationId?: number };

    // Validate NGINX-interpolated fields before any agent call
    try {
      if (body.domain) assertSafeNginxValue(body.domain, "domain");
      if (body.target) assertSafeNginxValue(body.target, "target");
      if (body.name)   assertSafeNginxValue(body.name, "name");
    } catch (err) {
      res.status(400).json({ error: (err as Error).message }); return;
    }

    try {
      const server = await getOwnedServer(sid, r.user.sub);

      // 1. Write config to sites-available
      const agentRes = await fetchAgent(server, "/nginx/configs", "POST", req.body);
      const data = await agentRes.json();

      if (!agentRes.ok) {
        // Agent rejected the write (nginx -t failed, etc.)
        res.status(agentRes.status).json(data); return;
      }

      if (body.name) {
        // 2. Enable (symlink sites-available → sites-enabled) — must succeed
        const enableRes = await fetchAgent(server, `/nginx/enable/${encodeURIComponent(body.name)}`, "POST", {});
        const enableData = await enableRes.json() as { ok?: boolean; error?: string };
        if (!enableRes.ok) {
          // Roll back the written config so state is consistent
          try { await fetchAgent(server, `/nginx/configs/${encodeURIComponent(body.name)}`, "DELETE"); } catch {}
          res.status(500).json({ error: `NGINX enable failed: ${enableData.error ?? "unknown"}` }); return;
        }

        // 3. Persist the nginx rule in DB — only after write + enable succeeded
        if (body.domain && body.target) {
          await db.insert(nginxRulesTable).values({
            serverId: sid,
            domain: body.domain,
            target: body.target,
            sslEnabled: body.sslEnabled ? 1 : 0,
            applicationId: body.applicationId,
          }).onConflictDoNothing();
        }

        await logAuditEvent({
          userId: r.user.sub,
          serverId: sid,
          action: "nginx.config.write",
          targetType: "nginx_config",
          targetId: body.name,
          result: "SUCCESS",
          req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── POST /api/servers/:serverId/nginx/reload ──────────────────────────────────

router.post(
  "/servers/:serverId/nginx/reload",
  requireAuth,
  requireRole("OWNER", "ADMIN", "OPERATOR"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/nginx/reload", "POST", {});
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({
          userId: r.user.sub, serverId: sid,
          action: "nginx.reload", result: "SUCCESS", req: r,
        });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── POST /api/servers/:serverId/nginx/enable/:name ────────────────────────────

router.post(
  "/servers/:serverId/nginx/enable/:name",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    const name = pStr(req.params["name"]);
    if (isNaN(sid) || !name) { res.status(400).json({ error: "Invalid params" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/nginx/enable/${encodeURIComponent(name)}`, "POST", {});
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({ userId: r.user.sub, serverId: sid, action: "nginx.enable", targetId: name, result: "SUCCESS", req: r });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── POST /api/servers/:serverId/nginx/disable/:name ───────────────────────────

router.post(
  "/servers/:serverId/nginx/disable/:name",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    const name = pStr(req.params["name"]);
    if (isNaN(sid) || !name) { res.status(400).json({ error: "Invalid params" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/nginx/disable/${encodeURIComponent(name)}`, "POST", {});
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({ userId: r.user.sub, serverId: sid, action: "nginx.disable", targetId: name, result: "SUCCESS", req: r });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── DELETE /api/servers/:serverId/nginx/configs/:name ─────────────────────────

router.delete(
  "/servers/:serverId/nginx/configs/:name",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    const name = pStr(req.params["name"]);
    if (isNaN(sid) || !name) { res.status(400).json({ error: "Invalid params" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, `/nginx/configs/${encodeURIComponent(name)}`, "DELETE");
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({ userId: r.user.sub, serverId: sid, action: "nginx.config.delete", targetId: name, result: "SUCCESS", req: r });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── GET /api/servers/:serverId/nginx/ssl/certs ────────────────────────────────

router.get(
  "/servers/:serverId/nginx/ssl/certs",
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/ssl/certs");
      const data = await agentRes.json();
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── POST /api/servers/:serverId/nginx/ssl/issue ───────────────────────────────

router.post(
  "/servers/:serverId/nginx/ssl/issue",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/ssl/issue", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({ userId: r.user.sub, serverId: sid, action: "ssl.issue", targetId: req.body?.domain as string | undefined, result: "SUCCESS", req: r });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

// ── POST /api/servers/:serverId/nginx/ssl/renew ───────────────────────────────

router.post(
  "/servers/:serverId/nginx/ssl/renew",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req: Request, res: Response): Promise<void> => {
    const r = req as AuthenticatedRequest;
    const sid = parseServerId(req);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }
    try {
      const server = await getOwnedServer(sid, r.user.sub);
      const agentRes = await fetchAgent(server, "/ssl/renew", "POST", req.body);
      const data = await agentRes.json();
      if (agentRes.ok) {
        await logAuditEvent({ userId: r.user.sub, serverId: sid, action: "ssl.renew", result: "SUCCESS", req: r });
      }
      res.status(agentRes.status).json(data);
    } catch (err) { sendAgentError(res, err); }
  },
);

export default router;
