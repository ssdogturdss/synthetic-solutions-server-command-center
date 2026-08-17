import type { Request, Response, NextFunction } from "express";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import crypto from "crypto";

const CONFIG_DIR = process.env.AGENT_CONFIG_DIR ?? "/etc/synthetic-agent";
const TOKEN_FILE = join(CONFIG_DIR, "agent.token");

function getStoredTokenHash(): string | null {
  try {
    if (existsSync(TOKEN_FILE)) {
      return readFileSync(TOKEN_FILE, "utf8").trim();
    }
  } catch {
    // ignore
  }
  // Fallback for development: env var
  const devToken = process.env.AGENT_TOKEN;
  if (devToken) {
    return crypto.createHash("sha256").update(devToken).digest("hex");
  }
  return null;
}

/** Standalone token check used by the WebSocket upgrade handler. */
export function checkAgentToken(token: string | undefined): boolean {
  if (!token) return false;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const storedHash = getStoredTokenHash();
  return !!storedHash && tokenHash === storedHash;
}

export function agentAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Health check is always public
  if (req.path === "/healthz") {
    next();
    return;
  }

  const token = req.headers["x-agent-token"] as string | undefined;
  if (!token) {
    res.status(401).json({ error: "Missing X-Agent-Token header" });
    return;
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const storedHash = getStoredTokenHash();

  if (!storedHash || tokenHash !== storedHash) {
    res.status(401).json({ error: "Invalid agent token" });
    return;
  }

  next();
}
