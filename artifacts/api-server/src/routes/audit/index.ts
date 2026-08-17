import { Router, type IRouter } from "express";
import { db, auditEventsTable } from "@workspace/db";
import { eq, desc, and, gte, lte, ilike } from "drizzle-orm";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

// GET /api/audit
// Query params: limit, serverId, userId, action, result, ipAddress, since, until
router.get("/audit", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const limit = Math.min(parseInt(req.query.limit as string || "100", 10), 500);
  const serverId = req.query.serverId ? parseInt(req.query.serverId as string, 10) : undefined;
  const userId = req.query.userId ? parseInt(req.query.userId as string, 10) : undefined;
  const action = req.query.action as string | undefined;
  const result = req.query.result as string | undefined;
  const ipAddress = req.query.ipAddress as string | undefined;
  const since = req.query.since as string | undefined;
  const until = req.query.until as string | undefined;

  const conditions = [];
  if (serverId && !isNaN(serverId)) conditions.push(eq(auditEventsTable.serverId, serverId));
  if (userId && !isNaN(userId)) conditions.push(eq(auditEventsTable.userId, userId));
  if (action) conditions.push(ilike(auditEventsTable.action, `%${action}%`));
  if (result) conditions.push(eq(auditEventsTable.result, result));
  if (ipAddress) conditions.push(eq(auditEventsTable.ipAddress, ipAddress));
  if (since) conditions.push(gte(auditEventsTable.createdAt, new Date(since)));
  if (until) conditions.push(lte(auditEventsTable.createdAt, new Date(until)));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const events = await db.select().from(auditEventsTable)
    .where(where)
    .orderBy(desc(auditEventsTable.createdAt))
    .limit(limit);

  res.json(events);
});

export default router;
