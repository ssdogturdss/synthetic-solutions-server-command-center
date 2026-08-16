import { Router, type IRouter } from "express";
import { db, auditEventsTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

// GET /api/audit
router.get("/audit", requireAuth, requireRole("OWNER", "ADMIN"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const limit = Math.min(parseInt(req.query.limit as string || "100", 10), 500);
  const serverId = req.query.serverId ? parseInt(req.query.serverId as string, 10) : undefined;

  const events = await db.select().from(auditEventsTable)
    .where(serverId ? eq(auditEventsTable.serverId, serverId) : undefined)
    .orderBy(desc(auditEventsTable.createdAt))
    .limit(limit);

  res.json(events);
});

export default router;
