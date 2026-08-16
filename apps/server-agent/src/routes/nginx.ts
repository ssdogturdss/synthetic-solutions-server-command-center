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

// POST /nginx/configs — write and validate
router.post("/nginx/configs", async (req, res): Promise<void> => {
  const Schema = z.object({
    name: z.string().min(1).regex(/^[a-zA-Z0-9._-]+$/),
    domain: z.string().min(1),
    target: z.string().min(1),
    sslEnabled: z.boolean().default(false),
    certPath: z.string().optional(),
    keyPath: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { name, domain, target, sslEnabled, certPath, keyPath } = parsed.data;
  const configPath = join(NGINX_SITES, name);

  const sslBlock = sslEnabled && certPath && keyPath ? `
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

  const config = `server {
    listen 80;
    server_name ${domain};
${sslEnabled ? "    return 301 https://$server_name$request_uri;" : `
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
    }`}
}
${sslBlock ? `\nserver {\n    server_name ${domain};\n${sslBlock}\n}` : ""}
`;

  // Backup existing config if it exists
  try {
    await ensureBackupDir();
    const existing = await readFile(configPath, "utf8").catch(() => null);
    if (existing) {
      await writeFile(join(NGINX_BACKUP, `${name}.${Date.now()}.bak`), existing);
    }
  } catch {}

  await writeFile(configPath, config);

  // Validate
  const testResult = await runCommand("nginx -t");
  if (testResult.exitCode !== 0) {
    // Rollback
    await writeFile(configPath, "# validation failed — rolled back\n");
    res.status(400).json({ error: `NGINX config validation failed: ${testResult.stderr}` });
    return;
  }

  logger.info({ name }, "NGINX config written and validated");
  res.json({ ok: true, name, configPath });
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

export default router;
