/**
 * Push token registration and preference management.
 *
 * POST   /api/push-tokens          — register or update a device token
 * PATCH  /api/push-tokens/:token   — update notification preferences for a token
 * GET    /api/push-tokens/prefs    — get preferences for the current user's tokens
 * DELETE /api/push-tokens/:token   — unregister a token (on logout / permission revoked)
 */
import { Router } from "express";
import { z } from "zod/v4";
import { eq, and } from "drizzle-orm";
import { db } from "@workspace/db";
import { pushTokensTable } from "@workspace/db";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";

const router = Router();

const RegisterSchema = z.object({
  token: z.string().min(1),
  deviceId: z.string().optional(),
});

const PrefsSchema = z.object({
  alertServerDown: z.boolean().optional(),
  alertHighCpu: z.boolean().optional(),
  alertHighDisk: z.boolean().optional(),
  alertHighMemory: z.boolean().optional(),
  alertDeploySuccess: z.boolean().optional(),
  alertDeployFail: z.boolean().optional(),
  alertBackupSuccess: z.boolean().optional(),
  alertBackupFail: z.boolean().optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStart: z.number().int().min(0).max(23).optional(),
  quietHoursEnd: z.number().int().min(0).max(23).optional(),
});

// POST /api/push-tokens — register or refresh a token
router.post("/push-tokens", requireAuth, async (req, res): Promise<void> => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  const { token, deviceId } = parsed.data;
  const userId = (req as AuthenticatedRequest).user.sub;

  // Upsert: if token already exists for this user, update updatedAt; otherwise insert.
  const existing = await db
    .select({ id: pushTokensTable.id, userId: pushTokensTable.userId })
    .from(pushTokensTable)
    .where(eq(pushTokensTable.token, token))
    .limit(1);

  if (existing.length > 0) {
    if (existing[0]!.userId !== userId) {
      // Token transferred to a different account — reassign
      await db
        .update(pushTokensTable)
        .set({ userId, deviceId, updatedAt: new Date() })
        .where(eq(pushTokensTable.token, token));
    } else {
      await db
        .update(pushTokensTable)
        .set({ deviceId, updatedAt: new Date() })
        .where(eq(pushTokensTable.token, token));
    }
  } else {
    await db.insert(pushTokensTable).values({ userId, token, deviceId });
  }

  res.json({ ok: true });
});

// GET /api/push-tokens/prefs — get notification preferences for current user
router.get("/push-tokens/prefs", requireAuth, async (req, res): Promise<void> => {
  const userId = (req as AuthenticatedRequest).user.sub;

  const tokens = await db
    .select()
    .from(pushTokensTable)
    .where(eq(pushTokensTable.userId, userId));

  if (tokens.length === 0) {
    // Return defaults
    res.json({
      registered: false,
      alertServerDown: true,
      alertHighCpu: true,
      alertHighDisk: true,
      alertHighMemory: true,
      alertDeploySuccess: true,
      alertDeployFail: true,
      alertBackupSuccess: false,
      alertBackupFail: true,
      quietHoursEnabled: false,
      quietHoursStart: 22,
      quietHoursEnd: 8,
    });
    return;
  }

  // Return prefs from most recently updated token (they should all be the same)
  const latest = tokens.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0]!;
  res.json({
    registered: true,
    alertServerDown: latest.alertServerDown,
    alertHighCpu: latest.alertHighCpu,
    alertHighDisk: latest.alertHighDisk,
    alertHighMemory: latest.alertHighMemory,
    alertDeploySuccess: latest.alertDeploySuccess,
    alertDeployFail: latest.alertDeployFail,
    alertBackupSuccess: latest.alertBackupSuccess,
    alertBackupFail: latest.alertBackupFail,
    quietHoursEnabled: latest.quietHoursEnabled,
    quietHoursStart: latest.quietHoursStart ?? 22,
    quietHoursEnd: latest.quietHoursEnd ?? 8,
  });
});

// PATCH /api/push-tokens/:token — update preferences for a specific token
router.patch("/push-tokens/:token", requireAuth, async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const userId = (req as AuthenticatedRequest).user.sub;

  const parsed = PrefsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  const [existing] = await db
    .select({ id: pushTokensTable.id })
    .from(pushTokensTable)
    .where(and(eq(pushTokensTable.token, token), eq(pushTokensTable.userId, userId)))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: "Token not found" });
    return;
  }

  await db
    .update(pushTokensTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(pushTokensTable.id, existing.id));

  res.json({ ok: true });
});

// PATCH /api/push-tokens/prefs/all — update preferences across all tokens for this user
router.patch("/push-tokens/prefs/all", requireAuth, async (req, res): Promise<void> => {
  const userId = (req as AuthenticatedRequest).user.sub;

  const parsed = PrefsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  await db
    .update(pushTokensTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(pushTokensTable.userId, userId));

  res.json({ ok: true });
});

// DELETE /api/push-tokens/:token — unregister a token
router.delete("/push-tokens/:token", requireAuth, async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const userId = (req as AuthenticatedRequest).user.sub;

  await db
    .delete(pushTokensTable)
    .where(and(eq(pushTokensTable.token, token), eq(pushTokensTable.userId, userId)));

  res.json({ ok: true });
});

export default router;
