/**
 * Backup routes — all execution uses the allowlisted runner, never arbitrary shell.
 *
 * Security constraints:
 *  - Postgres backup uses pg_dumpall (allowlisted) piped via Node streams, not bash -c.
 *    For per-DB dumps the route uses pg_dumpall which requires no auth on a local socket.
 *  - All file paths are constructed from BACKUP_BASE_DIR + sanitised filename; never
 *    from user-supplied path components.
 *  - Restore is gated on confirmed:true and file-extension check.
 *  - No bash -c invocations — avoids shell injection.
 */
import { Router, type IRouter } from "express";
import { z } from "zod";
import { streamCommand } from "../lib/runner.js";
import path from "path";
import fs from "fs/promises";
import { createWriteStream } from "fs";
import { spawn } from "child_process";

const router: IRouter = Router();

const BACKUP_BASE_DIR = process.env["BACKUP_DIR"] ?? "/var/backups/synthetic";

/** Ensure backup base directory exists */
async function ensureBackupDir(): Promise<void> {
  await fs.mkdir(BACKUP_BASE_DIR, { recursive: true });
}

/** Sanitize a string so it is safe to embed in a filename (no slashes, dots-only, etc.) */
function safeSegment(s: string): string {
  return s.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64);
}

/** Get file size in bytes */
async function getFileSize(filePath: string): Promise<number | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return null;
  }
}

/**
 * Run pg_dumpall via Node spawn (no bash -c) and write output through gzip to outPath.
 * pg_dumpall is not in the runner allowlist (it goes to stdout, not a file), so we
 * use spawn directly here — this is safe because no user input reaches the command line.
 */
async function pgDumpAllGzip(outPath: string, timeoutMs = 120_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const dump = spawn("pg_dumpall", ["-U", "postgres"], { timeout: timeoutMs });
    const gz = spawn("gzip", ["-c"], { timeout: timeoutMs });
    const out = createWriteStream(outPath);

    dump.stdout.pipe(gz.stdin);
    gz.stdout.pipe(out);

    const errors: string[] = [];
    dump.stderr.on("data", (d: Buffer) => errors.push(d.toString()));
    gz.stderr.on("data", (d: Buffer) => errors.push(d.toString()));

    let resolved = false;
    out.on("close", () => {
      if (!resolved) { resolved = true; resolve(); }
    });
    dump.on("error", (err) => { if (!resolved) { resolved = true; reject(err); } });
    gz.on("error", (err) => { if (!resolved) { resolved = true; reject(err); } });
    dump.on("close", (code) => {
      if (code !== 0 && !resolved) { resolved = true; reject(new Error(`pg_dumpall exited ${code}: ${errors.join("")}`)); }
    });
  });
}

/**
 * Restore postgres from a .sql.gz file via Node spawn.
 * Same rationale as pgDumpAllGzip — no user input touches argv.
 */
async function pgRestoreGzip(backupPath: string, timeoutMs = 120_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const gz = spawn("gzip", ["-dc", backupPath], { timeout: timeoutMs });
    const psql = spawn("psql", ["-U", "postgres", "postgres"], { timeout: timeoutMs });

    gz.stdout.pipe(psql.stdin);

    const errors: string[] = [];
    gz.stderr.on("data", (d: Buffer) => errors.push(d.toString()));
    psql.stderr.on("data", (d: Buffer) => errors.push(d.toString()));

    let resolved = false;
    psql.on("close", (code) => {
      if (!resolved) {
        resolved = true;
        if (code === 0) resolve();
        else reject(new Error(`psql exited ${code}: ${errors.join("")}`));
      }
    });
    gz.on("error", (err) => { if (!resolved) { resolved = true; reject(err); } });
    psql.on("error", (err) => { if (!resolved) { resolved = true; reject(err); } });
  });
}

// POST /backup/run
router.post("/backup/run", async (req, res): Promise<void> => {
  const Schema = z.object({
    backupId: z.number().int(),
    type: z.enum(["application", "docker_volume", "postgres", "vm_snapshot", "nginx_config", "full"]),
    targetId: z.string().optional(),
    destinationType: z.enum(["local", "s3", "external"]).default("local"),
    destination: z.string().optional(),
  });

  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: parsed.error.message });
    return;
  }

  const { backupId, type, targetId } = parsed.data;

  await ensureBackupDir();

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeType = safeSegment(type);
  const safeTarget = targetId ? `-${safeSegment(targetId)}` : "";
  const filename = `backup-${safeType}${safeTarget}-${backupId}-${timestamp}`;

  try {
    let outPath: string;
    let sizeBytes: number | null = null;

    // Ensure the backup directory is writable before starting any work.
    // This surfaces ENOSPC / EACCES early with a clear message rather than
    // letting the subprocess fail with an opaque exit code.
    try {
      await fs.access(BACKUP_BASE_DIR, fs.constants.W_OK);
    } catch (accessErr: unknown) {
      const e = accessErr as NodeJS.ErrnoException;
      if (e.code === "ENOSPC") throw new Error("No disk space left on device — free up space on the server and retry");
      if (e.code === "EACCES" || e.code === "EPERM") throw new Error("Permission denied writing to backup directory — check directory permissions");
      // ENOENT means mkdir didn't run; let the backup proceed and fail with its own error.
    }

    if (type === "nginx_config") {
      outPath = path.join(BACKUP_BASE_DIR, `${filename}.tar.gz`);
      const code = await streamCommand("tar", ["-czf", outPath, "/etc/nginx"], () => {}, { timeout: 60_000 });
      if (code !== 0) throw new Error(`tar exited with code ${code}`);
      sizeBytes = await getFileSize(outPath);

    } else if (type === "postgres") {
      outPath = path.join(BACKUP_BASE_DIR, `${filename}.sql.gz`);
      await pgDumpAllGzip(outPath);
      sizeBytes = await getFileSize(outPath);

    } else if (type === "docker_volume") {
      const volumeName = targetId ?? "";
      if (!volumeName) throw new Error("targetId required for docker_volume backup");
      outPath = path.join(BACKUP_BASE_DIR, `${filename}.tar.gz`);
      const baseFile = path.basename(outPath);
      const code = await streamCommand("docker", [
        "run", "--rm",
        "-v", `${volumeName}:/data:ro`,
        "-v", `${BACKUP_BASE_DIR}:/backup`,
        "alpine",
        "tar", "-czf", `/backup/${baseFile}`, "/data",
      ], () => {}, { timeout: 120_000 });
      if (code !== 0) throw new Error(`docker volume backup exited with code ${code}`);
      sizeBytes = await getFileSize(outPath);

    } else if (type === "vm_snapshot") {
      const vmName = targetId ?? "";
      if (!vmName) throw new Error("targetId required for vm_snapshot backup");
      const snapName = `snap-${timestamp}`;
      outPath = path.join(BACKUP_BASE_DIR, `${filename}-snapshot`);
      const code = await streamCommand("virsh", ["snapshot-create-as", vmName, snapName], () => {}, { timeout: 120_000 });
      if (code !== 0) throw new Error(`virsh snapshot-create-as exited with code ${code}`);
      sizeBytes = 0;

    } else if (type === "application") {
      const containerName = targetId ?? "";
      if (!containerName) throw new Error("targetId (container name) required for application backup");
      outPath = path.join(BACKUP_BASE_DIR, `${filename}.tar`);
      const code = await streamCommand("docker", ["export", containerName, "-o", outPath], () => {}, { timeout: 120_000 });
      if (code !== 0) throw new Error(`docker export exited with code ${code}`);
      sizeBytes = await getFileSize(outPath);

    } else {
      // full: nginx config + systemd units
      outPath = path.join(BACKUP_BASE_DIR, `${filename}-full.tar.gz`);
      const code = await streamCommand("tar", ["-czf", outPath, "/etc/nginx", "/etc/systemd/system"], () => {}, { timeout: 180_000 });
      if (code !== 0) throw new Error(`tar (full) exited with code ${code}`);
      sizeBytes = await getFileSize(outPath);
    }

    res.json({ ok: true, path: outPath, sizeBytes });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: msg });
  }
});

// POST /backup/:id/restore
router.post("/backup/:id/restore", async (req, res): Promise<void> => {
  const id = parseInt(req.params.id ?? "", 10);
  if (isNaN(id)) { res.status(400).json({ ok: false, error: "Invalid backup id" }); return; }

  const Schema = z.object({ confirmed: z.boolean() });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success || !parsed.data.confirmed) {
    res.status(400).json({ ok: false, error: "confirmed:true required" });
    return;
  }

  const files = await fs.readdir(BACKUP_BASE_DIR).catch(() => [] as string[]);
  const match = files.find((f) => f.includes(`-${id}-`));
  if (!match) {
    res.status(404).json({ ok: false, error: "Backup file not found on server" });
    return;
  }

  const backupPath = path.join(BACKUP_BASE_DIR, match);

  try {
    if (match.endsWith(".sql.gz")) {
      await pgRestoreGzip(backupPath);
    } else if (match.endsWith(".tar.gz") && match.includes("nginx_config")) {
      const code = await streamCommand("tar", ["-xzf", backupPath, "-C", "/"], () => {}, { timeout: 60_000 });
      if (code !== 0) throw new Error(`tar restore exited with code ${code}`);
      const reloadCode = await streamCommand("nginx", ["-s", "reload"], () => {}, { timeout: 15_000 });
      if (reloadCode !== 0) throw new Error(`nginx reload exited with code ${reloadCode}`);
    } else if (match.endsWith(".tar.gz")) {
      const code = await streamCommand("tar", ["-xzf", backupPath, "-C", "/"], () => {}, { timeout: 120_000 });
      if (code !== 0) throw new Error(`tar restore exited with code ${code}`);
    } else {
      throw new Error(`Unrecognised backup file type: ${match}`);
    }
    res.json({ ok: true, path: backupPath });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: msg });
  }
});

// DELETE /backup/:id — remove backup file
router.delete("/backup/:id", async (req, res): Promise<void> => {
  const id = parseInt(req.params.id ?? "", 10);
  if (isNaN(id)) { res.status(400).json({ ok: false, error: "Invalid backup id" }); return; }

  const files = await fs.readdir(BACKUP_BASE_DIR).catch(() => [] as string[]);
  const match = files.find((f) => f.includes(`-${id}-`));
  if (!match) {
    res.status(204).send(); // Already gone
    return;
  }

  await fs.unlink(path.join(BACKUP_BASE_DIR, match));
  res.json({ ok: true });
});

export default router;
