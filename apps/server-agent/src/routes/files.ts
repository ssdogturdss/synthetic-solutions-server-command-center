import { Router, type IRouter } from "express";
import {
  readdir,
  readFile,
  writeFile,
  mkdir,
  rename,
  rm,
  stat,
  copyFile,
  cp,
} from "fs/promises";
import { createReadStream } from "fs";
import { join, resolve, basename, extname } from "path";
import { z } from "zod";

const router: IRouter = Router();

// Paths that require extra confirmation before write/delete
const PROTECTED_PREFIXES = [
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/boot",
  "/sys",
  "/proc",
  "/dev",
];

function isProtected(p: string): boolean {
  const resolved = resolve(p);
  return PROTECTED_PREFIXES.some(
    (prefix) => resolved === prefix || resolved.startsWith(prefix + "/"),
  );
}

function validatePath(p: string): string | null {
  if (!p || p.includes("..")) return null;
  return resolve(p);
}

/** Guess a MIME type from the file extension (text-only subset). */
function guessMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".js": "text/javascript",
    ".jsx": "text/javascript",
    ".json": "application/json",
    ".yml": "text/yaml",
    ".yaml": "text/yaml",
    ".toml": "text/plain",
    ".md": "text/markdown",
    ".txt": "text/plain",
    ".log": "text/plain",
    ".sh": "text/x-sh",
    ".py": "text/x-python",
    ".rb": "text/x-ruby",
    ".go": "text/x-go",
    ".rs": "text/x-rust",
    ".html": "text/html",
    ".css": "text/css",
    ".xml": "text/xml",
    ".csv": "text/csv",
    ".conf": "text/plain",
    ".cfg": "text/plain",
    ".ini": "text/plain",
    ".env": "text/plain",
    ".sql": "text/x-sql",
    ".dockerfile": "text/plain",
  };
  return map[ext] ?? "application/octet-stream";
}

function isTextFile(filePath: string): boolean {
  const mime = guessMime(filePath);
  return mime.startsWith("text/") || mime === "application/json";
}

// ── GET /files — list directory ──────────────────────────────────────────────

router.get("/files", async (req, res): Promise<void> => {
  const dirPath = validatePath((req.query.path as string) || "/home");
  if (!dirPath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const items = await Promise.all(
      entries.map(async (e) => {
        const fullPath = join(dirPath, e.name);
        let size = 0;
        let mtime: Date | null = null;
        let mode: number | null = null;
        try {
          const s = await stat(fullPath);
          size = s.size;
          mtime = s.mtime;
          mode = s.mode;
        } catch {}
        return {
          name: e.name,
          isDirectory: e.isDirectory(),
          isFile: e.isFile(),
          isSymlink: e.isSymbolicLink(),
          path: fullPath,
          size,
          mtime,
          mode,
          mime: e.isFile() ? guessMime(fullPath) : null,
          isText: e.isFile() ? isTextFile(fullPath) : false,
          isProtected: isProtected(fullPath),
        };
      }),
    );

    // Sort: directories first, then files, both alphabetically
    items.sort((a, b) => {
      if (a.isDirectory && !b.isDirectory) return -1;
      if (!a.isDirectory && b.isDirectory) return 1;
      return a.name.localeCompare(b.name);
    });

    res.json({ path: dirPath, items, isProtected: isProtected(dirPath) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── GET /files/read — read text file ────────────────────────────────────────

router.get("/files/read", async (req, res): Promise<void> => {
  const filePath = validatePath(req.query.path as string);
  if (!filePath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  const maxBytes = 1024 * 1024; // 1 MB limit
  try {
    const s = await stat(filePath);
    if (s.size > maxBytes) {
      res.status(413).json({ error: "File too large to read via API (>1 MB). Use download." });
      return;
    }
    const content = await readFile(filePath, "utf8");
    res.json({
      path: filePath,
      content,
      size: s.size,
      mtime: s.mtime,
      mime: guessMime(filePath),
      isText: isTextFile(filePath),
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── GET /files/download — binary file download ───────────────────────────────

router.get("/files/download", async (req, res): Promise<void> => {
  const filePath = validatePath(req.query.path as string);
  if (!filePath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  try {
    const s = await stat(filePath);
    if (!s.isFile()) {
      res.status(400).json({ error: "Path is not a file" });
      return;
    }
    const filename = basename(filePath);
    const mime = guessMime(filePath);
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Length", s.size);
    createReadStream(filePath).pipe(res);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── GET /files/search — find by name ────────────────────────────────────────

router.get("/files/search", async (req, res): Promise<void> => {
  const dirPath = validatePath((req.query.path as string) || "/home");
  const query = (req.query.q as string) ?? "";
  if (!dirPath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }
  if (!query || query.length < 2) {
    res.status(400).json({ error: "Query must be at least 2 characters" });
    return;
  }
  // Sanitize query — no shell metacharacters
  const safeQuery = query.replace(/[^a-zA-Z0-9._\-* ]/g, "");

  const maxDepth = parseInt(req.query.depth as string || "4", 10);
  const depth = Math.min(maxDepth, 8);

  try {
    const { spawn } = await import("child_process");
    const results: string[] = [];

    await new Promise<void>((ok, fail) => {
      const proc = spawn("find", [
        dirPath,
        "-maxdepth",
        String(depth),
        "-name",
        `*${safeQuery}*`,
        "-not",
        "-path",
        "*/.*",
      ]);

      let out = "";
      proc.stdout.on("data", (d: Buffer) => { out += d.toString(); });
      proc.on("close", () => {
        out.split("\n").filter(Boolean).slice(0, 200).forEach((p) => results.push(p));
        ok();
      });
      proc.on("error", fail);
      setTimeout(() => { proc.kill(); ok(); }, 10_000);
    });

    res.json({ path: dirPath, query: safeQuery, results });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── POST /files/write — write text file ─────────────────────────────────────

router.post("/files/write", async (req, res): Promise<void> => {
  const Schema = z.object({
    path: z.string().min(1),
    content: z.string(),
    confirmed: z.boolean().default(false),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const filePath = validatePath(parsed.data.path);
  if (!filePath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  if (isProtected(filePath) && !parsed.data.confirmed) {
    res.status(403).json({ error: "Protected path. Set confirmed:true to proceed.", isProtected: true });
    return;
  }

  try {
    const { dirname } = await import("path");
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, parsed.data.content, "utf8");
    res.json({ ok: true, path: filePath });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── POST /files/mkdir — create directory ─────────────────────────────────────

router.post("/files/mkdir", async (req, res): Promise<void> => {
  const { path: dirPath } = req.body as { path?: string };
  const resolved = validatePath(dirPath ?? "");
  if (!resolved) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  try {
    await mkdir(resolved, { recursive: true });
    res.json({ ok: true, path: resolved });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── POST /files/delete — delete file or directory ────────────────────────────

router.post("/files/delete", async (req, res): Promise<void> => {
  const Schema = z.object({
    path: z.string().min(1),
    confirmed: z.boolean().default(false),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const filePath = validatePath(parsed.data.path);
  if (!filePath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  if (isProtected(filePath) && !parsed.data.confirmed) {
    res.status(403).json({ error: "Protected path. Set confirmed:true to proceed.", isProtected: true });
    return;
  }

  try {
    await rm(filePath, { recursive: true, force: true });
    res.json({ ok: true, path: filePath });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── POST /files/rename — rename / move ───────────────────────────────────────

router.post("/files/rename", async (req, res): Promise<void> => {
  const { from, to } = req.body as { from?: string; to?: string };
  const fromPath = validatePath(from ?? "");
  const toPath = validatePath(to ?? "");
  if (!fromPath || !toPath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  try {
    await rename(fromPath, toPath);
    res.json({ ok: true, from: fromPath, to: toPath });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── POST /files/copy — copy file or directory ────────────────────────────────

router.post("/files/copy", async (req, res): Promise<void> => {
  const Schema = z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    confirmed: z.boolean().default(false),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const fromPath = validatePath(parsed.data.from);
  const toPath = validatePath(parsed.data.to);
  if (!fromPath || !toPath) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }

  if (isProtected(toPath) && !parsed.data.confirmed) {
    res.status(403).json({ error: "Destination is a protected path. Set confirmed:true to proceed.", isProtected: true });
    return;
  }

  try {
    const s = await stat(fromPath);
    if (s.isDirectory()) {
      await cp(fromPath, toPath, { recursive: true });
    } else {
      await copyFile(fromPath, toPath);
    }
    res.json({ ok: true, from: fromPath, to: toPath });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
