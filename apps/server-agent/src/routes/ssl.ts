/**
 * SSL certificate management via certbot.
 *
 * Routes:
 *   GET  /ssl/certs                — list existing certificates and expiry
 *   POST /ssl/issue                — issue a certificate for a domain
 *   POST /ssl/renew                — renew all / a specific domain cert
 *
 * Security: all domain and email values are validated with strict regexes
 * before use. Commands are dispatched via streamCommand (spawn — no shell),
 * so there is no shell injection path regardless of input content.
 */

import { Router, type IRouter } from "express";
import { streamCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";
import { z } from "zod";

const router: IRouter = Router();

// ── Input validation ──────────────────────────────────────────────────────────

/** Only valid RFC-1123 hostname characters; no leading/trailing dashes per label. */
const DOMAIN_RE = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
/** Permissive but safe email pattern — rejects chars that could escape args. */
const EMAIL_RE = /^[a-zA-Z0-9._%+\-]{1,64}@[a-zA-Z0-9.\-]{1,253}\.[a-zA-Z]{2,63}$/;

function assertSafeDomain(domain: string): void {
  if (!DOMAIN_RE.test(domain)) {
    throw Object.assign(new Error("Invalid domain name"), { status: 400 });
  }
}

function assertSafeEmail(email: string): void {
  if (!EMAIL_RE.test(email)) {
    throw Object.assign(new Error("Invalid email address"), { status: 400 });
  }
}

// ── GET /ssl/certs ────────────────────────────────────────────────────────────

router.get("/ssl/certs", async (_req, res): Promise<void> => {
  const lines: string[] = [];
  const exitCode = await streamCommand(
    "certbot",
    ["certificates"],
    (line) => lines.push(line),
    { timeout: 30_000 },
  );

  if (exitCode !== 0) {
    res.status(500).json({ error: lines.slice(-5).join("\n") || "certbot not available" });
    return;
  }

  const output = lines.join("\n");
  const certs: Array<{ name: string; domains: string[]; expiresAt: string | null; path: string | null }> = [];
  let current: { name: string; domains: string[]; expiresAt: string | null; path: string | null } | null = null;

  for (const line of output.split("\n")) {
    const certNameMatch = /Certificate Name: (.+)/.exec(line);
    const domainsMatch = /Domains: (.+)/.exec(line);
    const expiryMatch = /Expiry Date: (.+) \(/.exec(line);
    const pathMatch = /Certificate Path: (.+)/.exec(line);

    if (certNameMatch) {
      if (current) certs.push(current);
      current = { name: certNameMatch[1]!.trim(), domains: [], expiresAt: null, path: null };
    }
    if (current) {
      if (domainsMatch) current.domains = domainsMatch[1]!.trim().split(/\s+/);
      if (expiryMatch) current.expiresAt = expiryMatch[1]!.trim();
      if (pathMatch) current.path = pathMatch[1]!.trim();
    }
  }
  if (current) certs.push(current);

  res.json({ certs });
});

// ── POST /ssl/issue ───────────────────────────────────────────────────────────

const IssueSchema = z.object({
  domain: z.string().min(1),
  email: z.string().optional(),
  useNginxPlugin: z.boolean().default(true),
  staging: z.boolean().default(false),
});

router.post("/ssl/issue", async (req, res): Promise<void> => {
  const parsed = IssueSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { domain, email, useNginxPlugin, staging } = parsed.data;

  // Validate inputs strictly before any exec
  try {
    assertSafeDomain(domain);
    if (email) assertSafeEmail(email);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  logger.info({ domain }, "Issuing SSL certificate");

  // Build argument array — no shell interpolation possible
  const args: string[] = [
    ...(useNginxPlugin ? ["--nginx"] : ["certonly", "--webroot", "--webroot-path", "/var/www/html"]),
    "-d", domain,
    "--non-interactive",
    "--agree-tos",
    ...(email ? ["--email", email] : ["--register-unsafely-without-email"]),
    ...(staging ? ["--staging"] : []),
  ];

  const output: string[] = [];
  const exitCode = await streamCommand(
    "certbot",
    args,
    (line) => output.push(line),
    { timeout: 120_000 },
  );

  if (exitCode !== 0) {
    logger.error({ domain, output: output.slice(-5) }, "certbot failed");
    res.status(500).json({ ok: false, error: output.slice(-10).join("\n") });
    return;
  }

  res.json({
    ok: true,
    domain,
    certPath: `/etc/letsencrypt/live/${domain}/fullchain.pem`,
    keyPath: `/etc/letsencrypt/live/${domain}/privkey.pem`,
  });
});

// ── POST /ssl/renew ───────────────────────────────────────────────────────────

const RenewSchema = z.object({
  domain: z.string().optional(),
  force: z.boolean().default(false),
});

router.post("/ssl/renew", async (req, res): Promise<void> => {
  const parsed = RenewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { domain, force } = parsed.data;

  if (domain) {
    try { assertSafeDomain(domain); } catch (err) {
      res.status(400).json({ error: (err as Error).message }); return;
    }
  }

  // Build argument array — no shell interpolation possible
  const args: string[] = [
    "renew",
    ...(domain ? ["--cert-name", domain] : []),
    ...(force ? ["--force-renewal"] : []),
  ];

  logger.info({ domain, force }, "Renewing SSL certificate");
  const output: string[] = [];
  const exitCode = await streamCommand(
    "certbot",
    args,
    (line) => output.push(line),
    { timeout: 120_000 },
  );

  if (exitCode !== 0) {
    res.status(500).json({ ok: false, error: output.slice(-10).join("\n") });
    return;
  }

  res.json({ ok: true, output: output.join("\n") });
});

export default router;
