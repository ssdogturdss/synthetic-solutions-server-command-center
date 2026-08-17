/**
 * GitHub OAuth + Repository API
 *
 * OAuth flow (mobile-safe):
 *  1. GET  /api/github/auth-url (authenticated) → returns URL with ?state=<token>
 *       - state = crypto.randomUUID() stored in memory → userId for 10 min
 *       - Client opens URL via openAuthSessionAsync (deep-link back to app)
 *  2. GET  /api/github/callback?code=...&state=... (NO Auth header — redirect from GitHub)
 *       - Validates state against the in-memory store (CSRF protection)
 *       - Exchanges code for access_token; stores encrypted in credentials_store
 *       - Returns HTML that deep-links back to the app with ?connected=true
 *  3. GET  /api/github/status (authenticated) — check connection
 *  4. POST /api/github/connect (authenticated) — store PAT directly (always available)
 *  5. DELETE /api/github/disconnect (authenticated) — remove token
 *  6. GET  /api/github/repos (authenticated) — list user repos
 *  7. GET  /api/github/repos/:owner/:repo/branches (authenticated) — list branches
 */
import { Router, type IRouter } from "express";
import { db, credentialsStoreTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";
import { encryptSecret, decryptSecret } from "../../lib/crypto";
import { logAuditEvent } from "../../lib/audit";
import crypto from "crypto";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

const GITHUB_CLIENT_ID = process.env["GITHUB_CLIENT_ID"] ?? "";
const GITHUB_CLIENT_SECRET = process.env["GITHUB_CLIENT_SECRET"] ?? "";
const GITHUB_SERVICE = "github";
const GITHUB_CRED_NAME = "GitHub OAuth Token";

// ─── In-memory OAuth state store ─────────────────────────────────────────────
// Maps state token → { userId, expiresAt }
// TTL: 10 minutes. Simple in-memory is sufficient — state must be consumed
// within the same process. (For multi-instance deployments, move to Redis.)
const oauthStateMap = new Map<string, { userId: number; expiresAt: number }>();

function storeOAuthState(userId: number): string {
  // Prune expired entries
  const now = Date.now();
  for (const [k, v] of oauthStateMap) {
    if (v.expiresAt < now) oauthStateMap.delete(k);
  }
  const state = crypto.randomUUID();
  oauthStateMap.set(state, { userId, expiresAt: now + 10 * 60 * 1000 });
  return state;
}

function consumeOAuthState(state: string): number | null {
  const entry = oauthStateMap.get(state);
  if (!entry || entry.expiresAt < Date.now()) {
    oauthStateMap.delete(state);
    return null;
  }
  oauthStateMap.delete(state); // one-time use
  return entry.userId;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getGitHubToken(userId: number): Promise<string | null> {
  const [cred] = await db.select()
    .from(credentialsStoreTable)
    .where(and(
      eq(credentialsStoreTable.userId, userId),
      eq(credentialsStoreTable.service, GITHUB_SERVICE),
      eq(credentialsStoreTable.name, GITHUB_CRED_NAME),
    ))
    .limit(1);
  if (!cred) return null;
  return decryptSecret(cred.encryptedValue, cred.iv);
}

async function upsertGitHubToken(userId: number, token: string): Promise<void> {
  const { encrypted, iv } = encryptSecret(token);
  const [existing] = await db.select({ id: credentialsStoreTable.id })
    .from(credentialsStoreTable)
    .where(and(
      eq(credentialsStoreTable.userId, userId),
      eq(credentialsStoreTable.service, GITHUB_SERVICE),
      eq(credentialsStoreTable.name, GITHUB_CRED_NAME),
    )).limit(1);

  if (existing) {
    await db.update(credentialsStoreTable)
      .set({ encryptedValue: encrypted, iv, updatedAt: new Date() })
      .where(eq(credentialsStoreTable.id, existing.id));
  } else {
    await db.insert(credentialsStoreTable).values({
      name: GITHUB_CRED_NAME,
      service: GITHUB_SERVICE,
      encryptedValue: encrypted,
      iv,
      userId,
    });
  }
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET /api/github/status
router.get("/github/status", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const token = await getGitHubToken(user.sub);
  if (!token) { res.json({ connected: false }); return; }

  try {
    const ghRes = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "Synthetic-Solutions/1.0" },
    });
    if (ghRes.ok) {
      const ghUser = await ghRes.json() as { login: string; name: string; avatar_url: string };
      res.json({ connected: true, login: ghUser.login, name: ghUser.name, avatarUrl: ghUser.avatar_url });
    } else {
      res.json({ connected: false });
    }
  } catch {
    res.json({ connected: false });
  }
});

// GET /api/github/auth-url  (authenticated — issues a CSRF state token)
router.get("/github/auth-url", requireAuth, async (req, res): Promise<void> => {
  if (!GITHUB_CLIENT_ID) {
    res.status(503).json({ error: "GitHub OAuth not configured (GITHUB_CLIENT_ID missing)" });
    return;
  }
  const user = (req as AuthenticatedRequest).user;
  const state = storeOAuthState(user.sub);
  const scope = "repo,read:user";
  const callbackUrl = `${req.protocol}://${req.get("host")}/api/github/callback`;
  const url = `https://github.com/login/oauth/authorize`
    + `?client_id=${encodeURIComponent(GITHUB_CLIENT_ID)}`
    + `&scope=${encodeURIComponent(scope)}`
    + `&state=${encodeURIComponent(state)}`
    + `&redirect_uri=${encodeURIComponent(callbackUrl)}`;
  res.json({ url, callbackUrl, state });
});

// GET /api/github/callback  (NO Auth header — this is a browser redirect from GitHub)
// CSRF protection: validates the `state` param against the in-memory store.
router.get("/github/callback", async (req, res): Promise<void> => {
  const code = req.query.code as string | undefined;
  const state = req.query.state as string | undefined;

  if (!code || !state) {
    res.status(400).send("<h2>Missing code or state. Please try connecting again.</h2>");
    return;
  }

  // Validate & consume state (CSRF check)
  const userId = consumeOAuthState(state);
  if (userId === null) {
    res.status(400).send("<h2>Invalid or expired OAuth state. Please try connecting again.</h2>");
    return;
  }

  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) {
    res.status(503).send("<h2>GitHub OAuth not configured on this server.</h2>");
    return;
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": "Synthetic-Solutions/1.0" },
    body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, client_secret: GITHUB_CLIENT_SECRET, code }),
  });

  if (!tokenRes.ok) {
    res.status(502).send("<h2>GitHub token exchange failed. Please try again.</h2>");
    return;
  }

  const tokenData = await tokenRes.json() as { access_token?: string; error?: string };
  if (!tokenData.access_token) {
    const msg = tokenData.error ?? "No access token returned";
    res.status(400).send(`<h2>GitHub error: ${msg}. Please try again.</h2>`);
    return;
  }

  await upsertGitHubToken(userId, tokenData.access_token);
  await logAuditEvent({ userId, action: "github.connect", result: "SUCCESS" });

  // Deep-link back to the mobile app — the app should register the synthetic-solutions:// scheme
  const deepLink = `synthetic-solutions://github-connected?ok=true`;
  res.send(`<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>GitHub Connected</title></head>
<body>
<p>GitHub connected successfully. Returning to app...</p>
<script>window.location.href = ${JSON.stringify(deepLink)};</script>
</body>
</html>`);
});

// POST /api/github/connect  — store Personal Access Token directly (always available as fallback)
router.post("/github/connect", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const Schema = z.object({ token: z.string().min(1) });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const ghRes = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${parsed.data.token}`, "User-Agent": "Synthetic-Solutions/1.0" },
  });
  if (!ghRes.ok) { res.status(400).json({ error: "Invalid GitHub token — check it has the right permissions." }); return; }
  const ghUser = await ghRes.json() as { login: string; name: string; avatar_url: string };

  await upsertGitHubToken(user.sub, parsed.data.token);
  await logAuditEvent({ userId: user.sub, action: "github.connect", result: "SUCCESS" });
  res.json({ ok: true, login: ghUser.login, name: ghUser.name, avatarUrl: ghUser.avatar_url });
});

// DELETE /api/github/disconnect
router.delete("/github/disconnect", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  await db.delete(credentialsStoreTable).where(and(
    eq(credentialsStoreTable.userId, user.sub),
    eq(credentialsStoreTable.service, GITHUB_SERVICE),
    eq(credentialsStoreTable.name, GITHUB_CRED_NAME),
  ));
  await logAuditEvent({ userId: user.sub, action: "github.disconnect", result: "SUCCESS" });
  res.json({ ok: true });
});

// GET /api/github/repos
router.get("/github/repos", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const token = await getGitHubToken(user.sub);
  if (!token) { res.status(401).json({ error: "GitHub not connected" }); return; }

  const page = parseInt((req.query.page as string) || "1", 10);
  const perPage = Math.min(parseInt((req.query.per_page as string) || "30", 10), 100);
  const type = (req.query.type as string) || "all";

  const ghRes = await fetch(
    `https://api.github.com/user/repos?type=${type}&sort=updated&per_page=${perPage}&page=${page}`,
    { headers: { Authorization: `Bearer ${token}`, "User-Agent": "Synthetic-Solutions/1.0" } },
  );
  if (!ghRes.ok) {
    const err = await ghRes.text();
    res.status(ghRes.status).json({ error: `GitHub API error: ${err}` });
    return;
  }

  const repos = await ghRes.json() as Array<{
    id: number; full_name: string; name: string; private: boolean;
    description: string | null; html_url: string; default_branch: string;
    updated_at: string; language: string | null; stargazers_count: number;
  }>;

  res.json(repos.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    name: r.name,
    private: r.private,
    description: r.description,
    url: r.html_url,
    defaultBranch: r.default_branch,
    updatedAt: r.updated_at,
    language: r.language,
    stars: r.stargazers_count,
  })));
});

// GET /api/github/repos/:owner/:repo/branches
router.get("/github/repos/:owner/:repo/branches", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const token = await getGitHubToken(user.sub);
  if (!token) { res.status(401).json({ error: "GitHub not connected" }); return; }

  const owner = param(req.params.owner);
  const repo = param(req.params.repo);

  // Validate to prevent SSRF via crafted owner/repo
  if (!/^[\w.\-]+$/.test(owner) || !/^[\w.\-]+$/.test(repo)) {
    res.status(400).json({ error: "Invalid owner or repo name" });
    return;
  }

  const ghRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/branches?per_page=50`,
    { headers: { Authorization: `Bearer ${token}`, "User-Agent": "Synthetic-Solutions/1.0" } },
  );
  if (!ghRes.ok) {
    res.status(ghRes.status).json({ error: "GitHub API error" });
    return;
  }

  const branches = await ghRes.json() as Array<{ name: string; commit: { sha: string } }>;
  res.json(branches.map((b) => ({ name: b.name, sha: b.commit.sha })));
});

// POST /api/github/webhook — receive push webhooks for auto-deploy
router.post("/github/webhook", async (req, res): Promise<void> => {
  const event = req.headers["x-github-event"] as string | undefined;
  if (event !== "push") { res.json({ ok: true, skipped: true }); return; }
  const body = req.body as { ref?: string; repository?: { full_name: string }; head_commit?: { id: string } };
  res.json({ ok: true, received: { ref: body.ref, repo: body.repository?.full_name, sha: body.head_commit?.id } });
});

export default router;
