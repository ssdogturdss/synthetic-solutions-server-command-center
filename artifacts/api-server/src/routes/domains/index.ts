import { Router, type IRouter } from "express";
import { db, domainsTable, dnsRecordsTable, nginxRulesTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

// GET /api/servers/:serverId/domains
router.get("/servers/:serverId/domains", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const domains = await db.select().from(domainsTable).where(eq(domainsTable.serverId, serverId));
  res.json(domains);
});

// POST /api/servers/:serverId/domains
router.post("/servers/:serverId/domains", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const Schema = z.object({ name: z.string().min(1), dnsProvider: z.string().optional() });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [domain] = await db.insert(domainsTable).values({ serverId, ...parsed.data }).returning();
  await logAuditEvent({ userId: user.sub, serverId, action: "domain.create", targetType: "domain", targetId: String(domain.id), req });
  res.status(201).json(domain);
});

// GET /api/servers/:serverId/domains/:id/records
router.get("/servers/:serverId/domains/:id/records", requireAuth, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const records = await db.select().from(dnsRecordsTable).where(eq(dnsRecordsTable.domainId, id));
  res.json(records);
});

// POST /api/servers/:serverId/domains/:id/records
router.post("/servers/:serverId/domains/:id/records", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const domainId = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(domainId)) { res.status(400).json({ error: "Invalid id" }); return; }

  const Schema = z.object({
    type: z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV"]),
    name: z.string().min(1),
    value: z.string().min(1),
    ttl: z.number().int().optional().default(3600),
    priority: z.number().int().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [record] = await db.insert(dnsRecordsTable).values({ domainId, ...parsed.data }).returning();
  await logAuditEvent({ userId: user.sub, serverId, action: "dns_record.create", targetType: "dns_record", targetId: String(record.id), req });
  res.status(201).json(record);
});

// DELETE /api/servers/:serverId/domains/:id/records/:recordId
router.delete("/servers/:serverId/domains/:id/records/:recordId", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const recordId = parseInt(Array.isArray(req.params.recordId) ? req.params.recordId[0] : req.params.recordId, 10);
  if (isNaN(serverId) || isNaN(recordId)) { res.status(400).json({ error: "Invalid id" }); return; }

  await db.delete(dnsRecordsTable).where(eq(dnsRecordsTable.id, recordId));
  await logAuditEvent({ userId: user.sub, serverId, action: "dns_record.delete", targetType: "dns_record", targetId: String(recordId), req });
  res.sendStatus(204);
});

// GET /api/servers/:serverId/nginx-rules
router.get("/servers/:serverId/nginx-rules", requireAuth, async (req, res): Promise<void> => {
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

  const rules = await db.select().from(nginxRulesTable).where(eq(nginxRulesTable.serverId, serverId));
  res.json(rules);
});

// POST /api/servers/:serverId/nginx-rules
router.post("/servers/:serverId/nginx-rules", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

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

// DELETE /api/servers/:serverId/nginx-rules/:id
router.delete("/servers/:serverId/nginx-rules/:id", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const serverId = parseInt(Array.isArray(req.params.serverId) ? req.params.serverId[0] : req.params.serverId, 10);
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (isNaN(serverId) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  await db.delete(nginxRulesTable).where(and(eq(nginxRulesTable.id, id), eq(nginxRulesTable.serverId, serverId)));
  await logAuditEvent({ userId: user.sub, serverId, action: "nginx_rule.delete", targetType: "nginx_rule", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
