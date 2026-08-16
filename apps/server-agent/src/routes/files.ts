import { Router, type IRouter } from "express";
import { readdir, readFile, writeFile, mkdir, rename, rm, stat, copyFile } from "fs/promises";
import { join, resolve, basename, dirname } from "path";
import { z } from "zod";

const router: IRouter = Router();

// Paths that require extra confirmation and are blocked from bulk destructive ops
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
  return PROTECTED_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(prefix + "/"));
}

function validatePath(p: string): string | null {
  if (!p || p.includes("..")) return null;
  return resolve(p);
}

// GET /files — list directory
router.get("/files", async (req, res): Promise<void> => {
  const dirPath = validatePath(req.query.path as string || "/home");
  if (!dirPath) { res.status(400).json({ error: "Invalid path" }); return; }

  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const items = await Promise.all(entries.map(async (e) => {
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
      return { name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), path: fullPath, size, mtime, mode, isProtected: isProtected(fullPath) };
    }));
    res.json({ path: dirPath, items, isProtected: isProtected(dirPath) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /files/read — read a file
router.get("/files/read", async (req, res): Promise<void> => {
  const filePath = validatePath(req.query.path as string);
  if (!filePath) { res.status(400).json({ error: "Invalid path" }); return; }

  const maxBytes = 1024 * 1024; // 1MB limit for text files
  try {
    const s = await stat(filePath);
    if (s.size > maxBytes) { res.status(413).json({ error: "File too large to read via API (>1MB). Use download instead." }); return; }
    const content = await readFile(filePath, "utf8");
    res.json({ path: filePath, content, size: s.size, mtime: s.mtime });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /files/write — write a file (requires confirmation for protected paths)
router.post("/files/write", async (req, res): Promise<void> => {
  const Schema = z.object({ path: z.string().min(1), content: z.string(), confirmed: z.boolean().default(false) });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const filePath = validatePath(parsed.data.path);
  if (!filePath) { res.status(400).json({ error: "Invalid path" }); return; }

  if (isProtected(filePath) && !parsed.data.confirmed) {
    res.status(403).json({ error: "Protected path. Set confirmed: true to proceed.", isProtected: true }); return;
  }

  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, parsed.data.content, "utf8");
  res.json({ ok: true, path: filePath });
});

// POST /files/mkdir — create directory
router.post("/files/mkdir", async (req, res): Promise<void> => {
  const { path: dirPath } = req.body as { path?: string };
  const resolved = validatePath(dirPath ?? "");
  if (!resolved) { res.status(400).json({ error: "Invalid path" }); return; }

  await mkdir(resolved, { recursive: true });
  res.json({ ok: true, path: resolved });
});

// POST /files/delete — delete file or directory
router.post("/files/delete", async (req, res): Promise<void> => {
  const Schema = z.object({ path: z.string().min(1), confirmed: z.boolean().default(false) });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const filePath = validatePath(parsed.data.path);
  if (!filePath) { res.status(400).json({ error: "Invalid path" }); return; }

  if (isProtected(filePath) && !parsed.data.confirmed) {
    res.status(403).json({ error: "Protected path. Set confirmed: true to proceed.", isProtected: true }); return;
  }

  await rm(filePath, { recursive: true, force: true });
  res.json({ ok: true, path: filePath });
});

// POST /files/rename — rename or move
router.post("/files/rename", async (req, res): Promise<void> => {
  const { from, to } = req.body as { from?: string; to?: string };
  const fromPath = validatePath(from ?? "");
  const toPath = validatePath(to ?? "");
  if (!fromPath || !toPath) { res.status(400).json({ error: "Invalid path" }); return; }

  await rename(fromPath, toPath);
  res.json({ ok: true, from: fromPath, to: toPath });
});

export default router;
