import { Router, type IRouter } from "express";
import { readdir, readFile, writeFile, mkdir, copyFile, access } from "fs/promises";
import { join, basename } from "path";
import { runCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";
import { z } from "zod";

const router: IRouter = Router();
const NGINX_SITES = "/etc/nginx/sites-available";
const NGINX_ENABLED = "/etc/nginx/sites-enabled";
const NGINX_BACKUP = "/var/backups/synthetic-agent/nginx";

async function ensureBackupDir() {
  await mkdir(NGINX_BACKUP, { recursive: true });
}

// GET /nginx/configs
router.get("/nginx/configs", async (_req, res): Promise<void> => {
  try {
    const files = await readdir(NGINX_SITES);
    const configs = await Promise.all(
      files.map(async (f) => {
        let isEnabled = false;
        try {
          await access(join(NGINX_ENABLED, f));
          isEnabled = true;
        } catch {}
        return { name: f, isEnabled };
      }),
    );
    res.json(configs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /nginx/configs/:name
router.get("/nginx/configs/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) { res.status(400).json({ error: "Invalid config name" }); return; }

  const content = await readFile(join(NGINX_SITES, name), "utf8");
  res.json({ name, content });
});

// ── Config-value validation helpers ──────────────────────────────────────────

/**
 * Valid NGINX server_name values: standard hostnames and wildcard form.
 * Rejects newlines, semicolons, and braces that would escape the NGINX
 * directive boundary and allow injection of arbitrary config directives.
 */
const DOMAIN_RE = /^(?:\*\.)?(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

/**
 * Valid upstream target: host:port — where host is hostname/IP characters
 * and port is an integer.  No shell/NGINX-special chars allowed.
 */
const TARGET_RE = /^[a-zA-Z0-9._-]{1,253}:\d{1,5}$/;

/**
 * Certificate paths must be absolute paths under /etc/letsencrypt/ with
 * only safe filesystem characters and a .pem extension.
 */
const CERT_PATH_RE = /^\/etc\/letsencrypt\/[a-zA-Z0-9._\/-]+\.pem$/;

// POST /nginx/configs — write and validate
router.post("/nginx/configs", async (req, res): Promise<void> => {
  const Schema = z.object({
    name:       z.string().min(1).regex(/^[a-zA-Z0-9._-]+$/),
    domain:     z.string().min(1).regex(DOMAIN_RE, "domain must be a valid hostname"),
    target:     z.string().min(1).regex(TARGET_RE, "target must be host:port"),
    sslEnabled: z.boolean().default(false),
    certPath:   z.string().optional().refine(v => !v || CERT_PATH_RE.test(v), "certPath must be under /etc/letsencrypt/ and end with .pem"),
    keyPath:    z.string().optional().refine(v => !v || CERT_PATH_RE.test(v), "keyPath must be under /etc/letsencrypt/ and end with .pem"),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { name, domain, target, sslEnabled, certPath, keyPath } = parsed.data;
  const configPath = join(NGINX_SITES, name);

  // A valid HTTPS config requires BOTH cert paths.
  // If sslEnabled=true but no cert paths, fall back to HTTP-only to avoid
  // generating an HTTP→HTTPS redirect with no corresponding 443 block
  // (which would make the domain completely unreachable over HTTPS).
  const hasValidCert = sslEnabled && !!certPath && !!keyPath;

  const sslBlock = hasValidCert ? `
    listen 443 ssl;
    ssl_certificate ${certPath};
    ssl_certificate_key ${keyPath};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location / {
        proxy_pass http://${target};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }` : "";

  const proxyLocation = `
    location / {
        proxy_pass http://${target};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }`;

  const config = `server {
    listen 80;
    server_name ${domain};
${hasValidCert ? "    return 301 https://$server_name$request_uri;" : proxyLocation}
}
${hasValidCert ? `\nserver {\n    server_name ${domain};\n${sslBlock}\n}` : ""}
`;

  // ── Transactional write ────────────────────────────────────────────────────
  // Approach:
  //  1. Capture prior file content so we can restore it on failure.
  //  2. Detect whether this config is CURRENTLY ENABLED (symlink exists in
  //     sites-enabled). If enabled, the write is an UPDATE — we must validate
  //     AND reload atomically; on any failure, restore prior content and reload
  //     the prior config so the live domain never goes dark.
  //  3. If not currently enabled, just validate syntax after writing so enable
  //     can safely symlink later.

  const { lstat, unlink } = await import("fs/promises");
  const symlinkPath = join(NGINX_ENABLED, name);
  const priorContent = await readFile(configPath, "utf8").catch(() => null);
  const wasEnabled = await lstat(symlinkPath).then(() => true).catch(() => false);

  async function restorePrior(): Promise<void> {
    if (priorContent !== null) {
      await writeFile(configPath, priorContent).catch(() => {});
      if (wasEnabled) {
        // Reload NGINX to the restored content so the live config comes back
        await runCommand("nginx -s reload").catch(() => {});
      }
    } else {
      // Config was brand-new and never enabled — remove both file and any symlink
      await unlink(configPath).catch(() => {});
      if (wasEnabled) await unlink(symlinkPath).catch(() => {});
    }
  }

  // Backup existing config (best-effort; never fatal)
  if (priorContent) {
    try {
      await ensureBackupDir();
      await writeFile(join(NGINX_BACKUP, `${name}.${Date.now()}.bak`), priorContent);
    } catch {}
  }

  await writeFile(configPath, config);

  // Validate syntax (always required)
  const testResult = await runCommand("nginx -t");
  if (testResult.exitCode !== 0) {
    await restorePrior();
    res.status(400).json({ error: `NGINX config validation failed: ${testResult.stderr}` });
    return;
  }

  if (wasEnabled) {
    // Config is live — reload so the change takes effect immediately.
    // On reload failure, restore prior content and reload to bring NGINX back.
    const reloadResult = await runCommand("nginx -s reload");
    if (reloadResult.exitCode !== 0) {
      await restorePrior();
      res.status(500).json({ error: `nginx reload failed: ${reloadResult.stderr}` });
      return;
    }
  }

  logger.info({ name, wasEnabled }, "NGINX config written and validated");
  res.json({ ok: true, name, configPath, wasEnabled });
});

// POST /nginx/reload
router.post("/nginx/reload", async (_req, res): Promise<void> => {
  const testResult = await runCommand("nginx -t");
  if (testResult.exitCode !== 0) {
    res.status(400).json({ error: `Config validation failed: ${testResult.stderr}` }); return;
  }

  const reloadResult = await runCommand("nginx -s reload");
  if (reloadResult.exitCode !== 0) {
    res.status(500).json({ error: reloadResult.stderr }); return;
  }
  res.json({ ok: true });
});

// POST /nginx/enable/:name — symlink to sites-enabled (idempotent / update-safe)
router.post("/nginx/enable/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid config name" }); return;
  }
  const { symlink, unlink } = await import("fs/promises");
  const symlinkTarget = join(NGINX_SITES, name);
  const symlinkPath = join(NGINX_ENABLED, name);

  try {
    // Idempotent: remove existing symlink first so this is safe whether the
    // config is already enabled or being updated to a new file version.
    await unlink(symlinkPath).catch(() => {}); // ignore ENOENT
    await symlink(symlinkTarget, symlinkPath);

    const testResult = await runCommand("nginx -t");
    if (testResult.exitCode !== 0) {
      // Remove the symlink we just created to restore the previous state
      await unlink(symlinkPath).catch(() => {});
      res.status(400).json({ error: `NGINX config invalid: ${testResult.stderr}` }); return;
    }

    const reloadResult = await runCommand("nginx -s reload");
    if (reloadResult.exitCode !== 0) {
      await unlink(symlinkPath).catch(() => {});
      res.status(500).json({ error: `nginx reload failed: ${reloadResult.stderr}` }); return;
    }

    res.json({ ok: true, name });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /nginx/disable/:name — remove symlink from sites-enabled
router.post("/nginx/disable/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid config name" }); return;
  }
  const { unlink } = await import("fs/promises");
  try {
    await unlink(join(NGINX_ENABLED, name));
    await runCommand("nginx -s reload");
    res.json({ ok: true, name });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /nginx/configs/:name — remove config and symlink
router.delete("/nginx/configs/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid config name" }); return;
  }
  const { unlink } = await import("fs/promises");
  try {
    await unlink(join(NGINX_ENABLED, name)).catch(() => {});
    const existing = await readFile(join(NGINX_SITES, name), "utf8").catch(() => null);
    if (existing) {
      await ensureBackupDir();
      await writeFile(join(NGINX_BACKUP, `${name}.${Date.now()}.bak`), existing);
    }
    await unlink(join(NGINX_SITES, name));
    await runCommand("nginx -s reload");
    res.json({ ok: true, name });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/**
 * Exported helper for the deploy route to write an nginx config
 * without going through the full HTTP route.
 */
export async function writeNginxConfig(opts: {
  name: string;
  domain: string;
  target: string;
  sslEnabled: boolean;
  certPath?: string;
  keyPath?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const { name, domain, target, sslEnabled, certPath, keyPath } = opts;
  const configPath = join(NGINX_SITES, name);

  // Same cert-presence guard as the HTTP route: only redirect to HTTPS when
  // actual certificate files are provided. Without them, fall back to HTTP.
  const hasValidCert = sslEnabled && !!certPath && !!keyPath;

  const sslBlock = hasValidCert ? `
    listen 443 ssl;
    ssl_certificate ${certPath};
    ssl_certificate_key ${keyPath};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location / {
        proxy_pass http://${target};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }` : "";

  const proxyLocation = `
    location / {
        proxy_pass http://${target};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }`;

  const config = `server {
    listen 80;
    server_name ${domain};
${hasValidCert ? "    return 301 https://$server_name$request_uri;" : proxyLocation}
}
${hasValidCert ? `\nserver {\n    server_name ${domain};\n${sslBlock}\n}` : ""}
`;

  try {
    await ensureBackupDir();
    const existing = await readFile(configPath, "utf8").catch(() => null);
    if (existing) {
      await writeFile(join(NGINX_BACKUP, `${name}.${Date.now()}.bak`), existing);
    }
    await writeFile(configPath, config);

    const testResult = await runCommand("nginx -t");
    if (testResult.exitCode !== 0) {
      await writeFile(configPath, "# validation failed — rolled back\n");
      return { ok: false, error: `NGINX config validation failed: ${testResult.stderr}` };
    }

    await runCommand("nginx -s reload");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export default router;
