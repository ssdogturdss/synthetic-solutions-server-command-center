import { Router, type IRouter } from "express";
import { db, sessionsTable } from "@workspace/db";
import { eq, and, gt } from "drizzle-orm";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { createHash } from "crypto";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

// GET /api/sessions — list active sessions for the authenticated user
router.get("/sessions", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;

  const sessions = await db.select({
    id: sessionsTable.id,
    userAgent: sessionsTable.userAgent,
    ipAddress: sessionsTable.ipAddress,
    expiresAt: sessionsTable.expiresAt,
    createdAt: sessionsTable.createdAt,
  }).from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.userId, user.sub),
        gt(sessionsTable.expiresAt, new Date()),
      ),
    )
    .orderBy(sessionsTable.createdAt);

  res.json(sessions);
});

// DELETE /api/sessions/:id — revoke a specific session
router.delete("/sessions/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid session id" }); return; }

  const [session] = await db.select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(and(eq(sessionsTable.id, id), eq(sessionsTable.userId, user.sub)))
    .limit(1);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }

  await db.delete(sessionsTable).where(eq(sessionsTable.id, id));
  await logAuditEvent({ userId: user.sub, action: "session.revoke", targetType: "session", targetId: String(id), result: "SUCCESS", req });
  res.status(204).send();
});

// DELETE /api/sessions — revoke all sessions except current
router.delete("/sessions", requireAuth, requireRole("OWNER", "ADMIN", "OPERATOR"), async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const currentToken: string | undefined = (req.body as { refreshToken?: string })?.refreshToken;

  const allSessions = await db.select({ id: sessionsTable.id, refreshTokenHash: sessionsTable.refreshTokenHash })
    .from(sessionsTable)
    .where(eq(sessionsTable.userId, user.sub));

  let deletedCount = 0;
  for (const session of allSessions) {
    if (currentToken) {
      const hash = createHash("sha256").update(currentToken).digest("hex");
      if (session.refreshTokenHash === hash) continue;
    }
    await db.delete(sessionsTable).where(eq(sessionsTable.id, session.id));
    deletedCount++;
  }

  await logAuditEvent({ userId: user.sub, action: "session.revoke_all", result: "SUCCESS", req });
  res.json({ ok: true, revoked: deletedCount });
});

export default router;
