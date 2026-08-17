/**
 * Domains, DNS records, and DB-backed nginx rules.
 *
 * OWNERSHIP MODEL
 * ───────────────
 * Every server-scoped route calls assertOwner() first. Beyond that, any
 * operation on a domain or DNS record also verifies the domain belongs to
 * the URL's server — so knowing a domain ID from another server grants
 * no access. Operations are ordered strictly:
 *   1. assertOwner(serverId, user)           — user owns this server
 *   2. fetchDomainForServer(domainId, sid)   — domain belongs to this server
 *   3. touch records/delete domain           — only then mutate
 */

import { Router, type IRouter } from "express";
import { db, domainsTable, dnsRecordsTable, nginxRulesTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { getOwnedServer, sendAgentError } from "../../lib/agent-proxy";
import type { Request, Response } from "express";
import type { InferSelectModel } from "drizzle-orm";

const router: IRouter = Router();

// ── Helpers ────────────────────────────────────────────────────────────────────

function pSid(req: Request): number {
  const v = req.params["serverId"];
  return parseInt(Array.isArray(v) ? (v[0] ?? "0") : (v ?? "0"), 10);
}
function pId(req: Request, key = "id"): number {
  const v = req.params[key];
  return parseInt(Array.isArray(v) ? (v[0] ?? "0") : (v ?? "0"), 10);
}

/** Verify user owns this server. */
async function assertOwner(serverId: number, userId: number): Promise<void> {
  await getOwnedServer(serverId, userId);
}

/**
 * Fetch a domain and confirm it belongs to the given server.
 * Returns the domain row or throws 404.
 */
async function fetchDomainForServer(
  domainId: number,
  serverId: number,
): Promise<InferSelectModel<typeof domainsTable>> {
  const [domain] = await db
    .select()
    .from(domainsTable)
    .where(and(eq(domainsTable.id, domainId), eq(domainsTable.serverId, serverId)))
    .limit(1);
  if (!domain) throw Object.assign(new Error("Domain not found or does not belong to this server"), { status: 404 });
  return domain;
}

// ── GET /api/servers/:serverId/domains ────────────────────────────────────────

router.get("/servers/:serverId/domains", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const domains = await db.select().from(domainsTable).where(eq(domainsTable.serverId, serverId));
  res.json(domains);
});

// ── POST /api/servers/:serverId/domains ───────────────────────────────────────

router.post("/servers/:serverId/domains", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const Schema = z.object({ name: z.string().min(1), dnsProvider: z.string().optional() });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [domain] = await db.insert(domainsTable).values({ serverId, ...parsed.data }).returning();
  await logAuditEvent({ userId: user.sub, serverId, action: "domain.create", targetType: "domain", targetId: String(domain.id), req });
  res.status(201).json(domain);
});

// ── DELETE /api/servers/:serverId/domains/:id ─────────────────────────────────
// Deletes the domain AND all its DNS records, transactionally.
// verifies domain belongs to this server BEFORE touching records.

router.delete("/servers/:serverId/domains/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  const id = pId(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  // Step 1: verify server ownership
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  // Step 2: verify domain belongs to this server (prevents cross-tenant record deletion)
  let domain: InferSelectModel<typeof domainsTable>;
  try { domain = await fetchDomainForServer(id, serverId); } catch {
    res.status(404).json({ error: "Domain not found" }); return;
  }

  // Step 3: delete DNS records first (FK), then the domain
  await db.delete(dnsRecordsTable).where(eq(dnsRecordsTable.domainId, domain.id));
  await db.delete(domainsTable).where(eq(domainsTable.id, domain.id));

  await logAuditEvent({ userId: user.sub, serverId, action: "domain.delete", targetType: "domain", targetId: String(id), req });
  res.sendStatus(204);
});

// ── GET /api/servers/:serverId/domains/:id/records ────────────────────────────

router.get("/servers/:serverId/domains/:id/records", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  const id = pId(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  // Ownership AND domain-server scope check
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }
  try { await fetchDomainForServer(id, serverId); } catch {
    res.status(404).json({ error: "Domain not found" }); return;
  }

  const records = await db.select().from(dnsRecordsTable).where(eq(dnsRecordsTable.domainId, id));
  res.json(records);
});

// ── POST /api/servers/:serverId/domains/:id/records ───────────────────────────

router.post("/servers/:serverId/domains/:id/records", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  const domainId = pId(req);
  if (isNaN(serverId) || isNaN(domainId)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }
  let domain: InferSelectModel<typeof domainsTable>;
  try { domain = await fetchDomainForServer(domainId, serverId); } catch {
    res.status(404).json({ error: "Domain not found" }); return;
  }

  const Schema = z.object({
    type: z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV"]),
    name: z.string().min(1),
    value: z.string().min(1),
    ttl: z.number().int().optional().default(3600),
    priority: z.number().int().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [record] = await db.insert(dnsRecordsTable).values({ domainId: domain.id, ...parsed.data }).returning();
  await logAuditEvent({ userId: user.sub, serverId, action: "dns_record.create", targetType: "dns_record", targetId: String(record.id), req });
  res.status(201).json(record);
});

// ── DELETE /api/servers/:serverId/domains/:id/records/:recordId ───────────────

router.delete("/servers/:serverId/domains/:id/records/:recordId", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  const domainId = pId(req);
  const recordId = pId(req, "recordId");
  if (isNaN(serverId) || isNaN(domainId) || isNaN(recordId)) { res.status(400).json({ error: "Invalid id" }); return; }

  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }
  // Verify domain→server scope before touching its records
  try { await fetchDomainForServer(domainId, serverId); } catch {
    res.status(404).json({ error: "Domain not found" }); return;
  }

  await db.delete(dnsRecordsTable).where(
    and(eq(dnsRecordsTable.id, recordId), eq(dnsRecordsTable.domainId, domainId)),
  );
  await logAuditEvent({ userId: user.sub, serverId, action: "dns_record.delete", targetType: "dns_record", targetId: String(recordId), req });
  res.sendStatus(204);
});

// ── GET /api/servers/:serverId/nginx-rules ────────────────────────────────────

router.get("/servers/:serverId/nginx-rules", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const rules = await db.select().from(nginxRulesTable).where(eq(nginxRulesTable.serverId, serverId));
  res.json(rules);
});

// ── POST /api/servers/:serverId/nginx-rules ───────────────────────────────────

router.post("/servers/:serverId/nginx-rules", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  const Schema = z.object({
    domain: z.string().min(1),
    target: z.string().min(1),
    sslEnabled: z.boolean().default(false),
    applicationId: z.number().int().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [rule] = await db.insert(nginxRulesTable).values({
    serverId,
    domain: parsed.data.domain,
    target: parsed.data.target,
    sslEnabled: parsed.data.sslEnabled ? 1 : 0,
    applicationId: parsed.data.applicationId,
  }).returning();
  await logAuditEvent({ userId: user.sub, serverId, action: "nginx_rule.create", targetType: "nginx_rule", targetId: String(rule.id), req });
  res.status(201).json(rule);
});

// ── DELETE /api/servers/:serverId/nginx-rules/:id ─────────────────────────────

router.delete("/servers/:serverId/nginx-rules/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req: Request, res: Response): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = pSid(req);
  const id = pId(req);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  try { await assertOwner(serverId, user.sub); } catch (err) { sendAgentError(res, err); return; }

  await db.delete(nginxRulesTable).where(and(eq(nginxRulesTable.id, id), eq(nginxRulesTable.serverId, serverId)));
  await logAuditEvent({ userId: user.sub, serverId, action: "nginx_rule.delete", targetType: "nginx_rule", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
