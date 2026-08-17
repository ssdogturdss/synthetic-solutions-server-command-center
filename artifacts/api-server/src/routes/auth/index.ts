import { Router, type IRouter } from "express";
import { db, usersTable, sessionsTable } from "@workspace/db";
import { eq, and, gt } from "drizzle-orm";
import { z } from "zod";
import { signAccessToken, signRefreshToken, verifyRefreshToken, hashToken } from "../../lib/jwt";
import { hashPassword, verifyPassword } from "../../lib/password";
import { logAuditEvent } from "../../lib/audit";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const RegisterSchema = z.object({
  email: z.string().email(),
  username: z.string().min(3).max(32),
  password: z.string().min(8),
  displayName: z.string().optional(),
});

// POST /api/auth/register
router.post("/auth/register", async (req, res): Promise<void> => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { email, username, password, displayName } = parsed.data;

  const existing = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);

  if (existing.length > 0) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  // First user gets OWNER role
  const allUsers = await db.select({ id: usersTable.id }).from(usersTable).limit(1);
  const role = allUsers.length === 0 ? "OWNER" : "VIEWER";

  const passwordHash = await hashPassword(password);
  const [user] = await db
    .insert(usersTable)
    .values({ email, username, passwordHash, displayName, role: role as "OWNER" | "VIEWER" })
    .returning();

  await logAuditEvent({ userId: user.id, action: "user.register", req });

  const { token: refreshToken, jti } = signRefreshToken(user.id);
  const accessToken = signAccessToken({ sub: user.id, email: user.email, role: user.role });

  await db.insert(sessionsTable).values({
    userId: user.id,
    refreshTokenHash: hashToken(jti),
    userAgent: req.headers["user-agent"],
    ipAddress: req.ip,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  res.status(201).json({
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, username: user.username, role: user.role, displayName: user.displayName },
  });
});

// POST /api/auth/login
router.post("/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { email, password } = parsed.data;
  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);

  if (!user) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    await logAuditEvent({ userId: user.id, action: "auth.login.failed", result: "FAILURE", req });
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const { token: refreshToken, jti } = signRefreshToken(user.id);
  const accessToken = signAccessToken({ sub: user.id, email: user.email, role: user.role });

  await db.insert(sessionsTable).values({
    userId: user.id,
    refreshTokenHash: hashToken(jti),
    userAgent: req.headers["user-agent"],
    ipAddress: req.ip,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  await logAuditEvent({ userId: user.id, action: "auth.login", req });

  res.json({
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, username: user.username, role: user.role, displayName: user.displayName },
  });
});

// POST /api/auth/refresh
router.post("/auth/refresh", async (req, res): Promise<void> => {
  const { refreshToken } = req.body as { refreshToken?: string };
  if (!refreshToken) {
    res.status(400).json({ error: "refreshToken required" });
    return;
  }

  let payload: ReturnType<typeof verifyRefreshToken>;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    res.status(401).json({ error: "Invalid or expired refresh token" });
    return;
  }

  const tokenHash = hashToken(payload.jti);
  const [session] = await db
    .select()
    .from(sessionsTable)
    .where(and(eq(sessionsTable.refreshTokenHash, tokenHash), gt(sessionsTable.expiresAt, new Date())))
    .limit(1);

  if (!session) {
    res.status(401).json({ error: "Session not found or expired" });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, session.userId)).limit(1);
  if (!user) {
    res.status(401).json({ error: "User not found" });
    return;
  }

  // Rotate refresh token
  await db.delete(sessionsTable).where(eq(sessionsTable.id, session.id));
  const { token: newRefreshToken, jti: newJti } = signRefreshToken(user.id);
  const accessToken = signAccessToken({ sub: user.id, email: user.email, role: user.role });

  await db.insert(sessionsTable).values({
    userId: user.id,
    refreshTokenHash: hashToken(newJti),
    userAgent: req.headers["user-agent"],
    ipAddress: req.ip,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  res.json({ accessToken, refreshToken: newRefreshToken });
});

// POST /api/auth/logout
router.post("/auth/logout", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const { refreshToken } = req.body as { refreshToken?: string };

  if (refreshToken) {
    try {
      const payload = verifyRefreshToken(refreshToken);
      const tokenHash = hashToken(payload.jti);
      await db.delete(sessionsTable).where(eq(sessionsTable.refreshTokenHash, tokenHash));
    } catch {
      // token already invalid, that's fine
    }
  }

  await logAuditEvent({ userId: user.sub, action: "auth.logout", req });
  res.json({ ok: true });
});

// POST /api/auth/auto-login
// Passwordless login for personal deployments. Only works when ADMIN_AUTO_LOGIN=true.
// Finds the first OWNER user (or creates one) and issues a long-lived session.
router.post("/auth/auto-login", async (req, res): Promise<void> => {
  if (process.env["ADMIN_AUTO_LOGIN"] !== "true") {
    res.status(403).json({ error: "Auto-login is disabled on this server" });
    return;
  }

  // Find or create the owner account
  let user = (await db.select().from(usersTable).where(eq(usersTable.role, "OWNER")).limit(1))[0];

  if (!user) {
    // No owner yet — create a default one
    const [created] = await db
      .insert(usersTable)
      .values({
        email: "admin@local",
        username: "admin",
        passwordHash: await hashPassword(crypto.randomUUID()),
        role: "OWNER",
      })
      .returning();
    user = created;
    await logAuditEvent({ userId: user.id, action: "user.auto-created", req });
  }

  const { token: refreshToken, jti } = signRefreshToken(user.id);
  const accessToken = signAccessToken({ sub: user.id, email: user.email, role: user.role });

  await db.insert(sessionsTable).values({
    userId: user.id,
    refreshTokenHash: hashToken(jti),
    userAgent: req.headers["user-agent"],
    ipAddress: req.ip,
    // Long-lived — 1 year
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
  });

  await logAuditEvent({ userId: user.id, action: "auth.auto-login", req });

  res.json({
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, username: user.username, role: user.role, displayName: user.displayName },
  });
});

// GET /api/auth/me
router.get("/auth/me", requireAuth, async (req, res): Promise<void> => {
  const authUser = (req as AuthenticatedRequest).user;
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, authUser.sub)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({ id: user.id, email: user.email, username: user.username, role: user.role, displayName: user.displayName });
});

export default router;
