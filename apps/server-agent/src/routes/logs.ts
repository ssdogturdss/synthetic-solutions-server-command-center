/**
 * Log-reading endpoints for the Synthetic Solutions server agent.
 *
 * All endpoints are read-only. They use existing allowlisted commands or
 * direct fs reads for nginx/VM logs.
 */

import { Router, type IRouter } from "express";
import { readFile, access } from "fs/promises";
import { constants } from "fs";
import { runCommand } from "../lib/runner.js";

const router: IRouter = Router();

/** Parse severity from a journalctl line (syslog priority field). */
function parseSeverity(line: string): "DEBUG" | "INFO" | "WARN" | "ERROR" {
  // journalctl --output short-iso lines start with a date prefix
  // Systemd priority: 0=EMERG, 1=ALERT, 2=CRIT, 3=ERR, 4=WARN, 5=NOTICE, 6=INFO, 7=DEBUG
  const priority = line.match(/<(\d)>/)?.[1];
  if (priority !== undefined) {
    const p = parseInt(priority, 10);
    if (p <= 3) return "ERROR";
    if (p === 4) return "WARN";
    if (p === 7) return "DEBUG";
  }
  const lower = line.toLowerCase();
  if (lower.includes("error") || lower.includes("crit") || lower.includes("emerg") || lower.includes("alert")) return "ERROR";
  if (lower.includes("warn")) return "WARN";
  if (lower.includes("debug")) return "DEBUG";
  return "INFO";
}

function parseLines(raw: string): Array<{ line: string; severity: string; ts?: string }> {
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      // Try to extract ISO timestamp from journalctl --output short-iso
      const tsMatch = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+\-]\d{4})/);
      return {
        line,
        severity: parseSeverity(line),
        ts: tsMatch?.[1],
      };
    });
}

// GET /logs/system?lines=N&unit=all
router.get("/logs/system", async (req, res): Promise<void> => {
  const lines = Math.min(parseInt(req.query.lines as string || "200", 10), 2000);
  const unit = (req.query.unit as string) ?? "";
  const since = req.query.since as string | undefined;

  let cmd = `journalctl -n ${lines} --no-pager --output short-iso`;
  if (unit && /^[a-zA-Z0-9._\-@]+$/.test(unit)) {
    cmd += ` -u ${unit}`;
  }
  if (since) {
    // journalctl --since accepts "YYYY-MM-DD HH:MM:SS"
    const clean = since.replace(/[^0-9\-: T]/g, "").slice(0, 19);
    if (clean) cmd += ` --since "${clean}"`;
  }

  try {
    const result = await runCommand(cmd);
    res.json({ source: "system", lines: parseLines(result.stdout) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /logs/service/:name?lines=N
router.get("/logs/service/:name", async (req, res): Promise<void> => {
  const name = req.params.name as string;
  if (!/^[a-zA-Z0-9._\-@]+$/.test(name)) {
    res.status(400).json({ error: "Invalid service name" });
    return;
  }
  const lines = Math.min(parseInt(req.query.lines as string || "200", 10), 2000);
  try {
    const result = await runCommand(`journalctl -u ${name} -n ${lines} --no-pager --output short-iso`);
    res.json({ source: "service", service: name, lines: parseLines(result.stdout) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /logs/nginx?type=access|error&lines=N
router.get("/logs/nginx", async (req, res): Promise<void> => {
  const type = req.query.type === "error" ? "error" : "access";
  const lines = Math.min(parseInt(req.query.lines as string || "200", 10), 2000);

  const paths: Record<string, string[]> = {
    access: [
      "/var/log/nginx/access.log",
      "/var/log/nginx/access.log.1",
    ],
    error: [
      "/var/log/nginx/error.log",
      "/var/log/nginx/error.log.1",
    ],
  };

  const candidates = paths[type] ?? [];
  let logPath: string | null = null;
  for (const p of candidates) {
    try {
      await access(p, constants.R_OK);
      logPath = p;
      break;
    } catch {}
  }

  if (!logPath) {
    res.json({ source: "nginx", type, lines: [], message: "Log file not found or not readable" });
    return;
  }

  try {
    // Use runCommand with a journalctl-like tail approach
    const result = await runCommand(`journalctl --no-pager -n ${lines} --output short-iso`);
    // Fall back to direct file read for nginx (journalctl doesn't cover it)
    const content = await readFile(logPath, "utf8");
    const rawLines = content.split("\n").filter(Boolean);
    const sliced = rawLines.slice(-lines);
    res.json({ source: "nginx", type, logPath, lines: sliced.map((l) => ({ line: l, severity: parseSeverity(l) })) });
  } catch (err) {
    // If journalctl fails, just read the file directly
    try {
      const content = await readFile(logPath, "utf8");
      const rawLines = content.split("\n").filter(Boolean).slice(-lines);
      res.json({ source: "nginx", type, logPath, lines: rawLines.map((l) => ({ line: l, severity: parseSeverity(l) })) });
    } catch (e2) {
      res.status(500).json({ error: String(e2) });
    }
  }
});

// GET /logs/docker/:id?lines=N
router.get("/logs/docker/:id", async (req, res): Promise<void> => {
  const id = req.params.id as string;
  if (!/^[a-zA-Z0-9_\-]+$/.test(id)) {
    res.status(400).json({ error: "Invalid container id" });
    return;
  }
  const lines = Math.min(parseInt(req.query.lines as string || "200", 10), 2000);
  try {
    const result = await runCommand(`docker logs ${id} --tail ${lines} --timestamps`);
    const combined = [result.stdout, result.stderr].join("\n");
    res.json({ source: "docker", containerId: id, lines: parseLines(combined) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /logs/vm/:name?lines=N
router.get("/logs/vm/:name", async (req, res): Promise<void> => {
  const name = req.params.name as string;
  if (!/^[a-zA-Z0-9._\-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid VM name" });
    return;
  }
  const lines = Math.min(parseInt(req.query.lines as string || "200", 10), 2000);
  // VM logs via libvirt journal unit
  try {
    const result = await runCommand(`journalctl -n ${lines} --no-pager --output short-iso LIBVIRT_DOMAIN=${name}`);
    if (result.stdout.trim()) {
      res.json({ source: "vm", vm: name, lines: parseLines(result.stdout) });
      return;
    }
    // Fallback: search system journal for vm name
    const fallback = await runCommand(`journalctl -n ${lines} --no-pager --output short-iso`);
    const filtered = parseLines(fallback.stdout).filter((l) =>
      l.line.toLowerCase().includes(name.toLowerCase()),
    );
    res.json({ source: "vm", vm: name, lines: filtered });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
