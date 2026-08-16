import { Router, type IRouter } from "express";
import { readFile, writeFile, appendFile, mkdir } from "fs/promises";
import { join } from "path";
import { z } from "zod";
import crypto from "crypto";

const router: IRouter = Router();

// GET /ssh/authorized-keys/:user
router.get("/ssh/authorized-keys/:user", async (req, res): Promise<void> => {
  const user = Array.isArray(req.params.user) ? req.params.user[0] : req.params.user;
  if (!/^[a-zA-Z0-9_-]+$/.test(user)) { res.status(400).json({ error: "Invalid username" }); return; }

  const keyFile = `/home/${user}/.ssh/authorized_keys`;
  try {
    const content = await readFile(keyFile, "utf8");
    const keys = content.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    res.json({ user, keys });
  } catch {
    res.json({ user, keys: [] });
  }
});

// POST /ssh/authorized-keys/:user — add a key
router.post("/ssh/authorized-keys/:user", async (req, res): Promise<void> => {
  const user = Array.isArray(req.params.user) ? req.params.user[0] : req.params.user;
  if (!/^[a-zA-Z0-9_-]+$/.test(user)) { res.status(400).json({ error: "Invalid username" }); return; }

  const { publicKey, label } = req.body as { publicKey?: string; label?: string };
  if (!publicKey || !publicKey.trim()) { res.status(400).json({ error: "publicKey required" }); return; }

  // Basic SSH key format validation
  if (!publicKey.match(/^(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp\d+)\s+[A-Za-z0-9+/=]+/)) {
    res.status(400).json({ error: "Invalid SSH public key format" }); return;
  }

  const sshDir = `/home/${user}/.ssh`;
  await mkdir(sshDir, { recursive: true, mode: 0o700 });
  const keyEntry = `${publicKey.trim()}${label ? ` # ${label}` : ""}\n`;
  await appendFile(join(sshDir, "authorized_keys"), keyEntry, { mode: 0o600 });
  res.json({ ok: true, user });
});

// DELETE /ssh/authorized-keys/:user — remove a key by fingerprint
router.delete("/ssh/authorized-keys/:user", async (req, res): Promise<void> => {
  const user = Array.isArray(req.params.user) ? req.params.user[0] : req.params.user;
  const { keyLine } = req.body as { keyLine?: string };
  if (!keyLine) { res.status(400).json({ error: "keyLine required" }); return; }

  const keyFile = `/home/${user}/.ssh/authorized_keys`;
  const content = await readFile(keyFile, "utf8");
  const filtered = content.split("\n").filter((l) => l.trim() !== keyLine.trim()).join("\n");
  await writeFile(keyFile, filtered, "utf8");
  res.json({ ok: true });
});

export default router;
