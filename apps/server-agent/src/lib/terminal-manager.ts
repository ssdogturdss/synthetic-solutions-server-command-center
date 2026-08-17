/**
 * Terminal session manager for the Synthetic Solutions server agent.
 *
 * Each session spawns an interactive bash process, piping WebSocket messages
 * to stdin and stdout/stderr back to the WebSocket as JSON frames.
 *
 * Security model:
 * - Sessions are validated by agent token BEFORE the WS upgrade (in index.ts).
 * - Max 5 concurrent sessions to prevent resource exhaustion.
 * - Sessions expire after 30 min of inactivity (SIGTERM to bash process).
 * - Audit data is recorded by the API server (not here) since it knows the userId.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import type { WebSocket } from "ws";
import crypto from "crypto";
import { logger } from "./logger.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TerminalSession {
  id: string;
  process: ChildProcessWithoutNullStreams;
  ws: WebSocket;
  createdAt: number;
  lastActivity: number;
  expiryTimer: ReturnType<typeof setTimeout>;
}

// ─── State ────────────────────────────────────────────────────────────────────

const sessions = new Map<string, TerminalSession>();

export const MAX_SESSIONS = 5;
/** 30 min inactivity timeout */
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

// ─── Public API ───────────────────────────────────────────────────────────────

export function getSessionCount(): number {
  return sessions.size;
}

/**
 * Create a new terminal session.
 * Returns the session id or null when the session limit is reached.
 */
export function createTerminalSession(ws: WebSocket): string | null {
  if (sessions.size >= MAX_SESSIONS) return null;

  const id = crypto.randomUUID();

  const proc = spawn("bash", ["--norc", "--noprofile", "-i"], {
    env: {
      ...process.env,
      TERM: "xterm-256color",
      COLUMNS: "200",
      LINES: "50",
      PS1: "\\u@\\h:\\w\\$ ",
      HOME: process.env.HOME ?? "/root",
      PATH: process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    },
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  }) as ChildProcessWithoutNullStreams;

  const send = (frame: Record<string, unknown>) => {
    if (ws.readyState === 1 /* OPEN */) {
      ws.send(JSON.stringify(frame));
    }
  };

  proc.stdout.on("data", (chunk: Buffer) => {
    const session = sessions.get(id);
    if (session) session.lastActivity = Date.now();
    send({ type: "output", data: chunk.toString("utf8") });
  });

  proc.stderr.on("data", (chunk: Buffer) => {
    const session = sessions.get(id);
    if (session) session.lastActivity = Date.now();
    send({ type: "output", data: chunk.toString("utf8") });
  });

  proc.on("close", (code) => {
    logger.info({ id, code }, "Terminal process exited");
    sessions.delete(id);
    send({ type: "exit", code: code ?? 0 });
    try { ws.close(); } catch {}
  });

  proc.on("error", (err) => {
    logger.error({ id, err }, "Terminal process error");
    sessions.delete(id);
    send({ type: "error", message: err.message });
    try { ws.close(); } catch {}
  });

  // Session inactivity expiry
  const expiryTimer = setTimeout(() => {
    const s = sessions.get(id);
    if (s) {
      logger.info({ id }, "Terminal session expired (inactivity)");
      send({ type: "expired", message: "Session expired due to inactivity (30 min)" });
      s.process.kill("SIGTERM");
      sessions.delete(id);
      try { ws.close(); } catch {}
    }
  }, SESSION_TIMEOUT_MS);

  const session: TerminalSession = {
    id,
    process: proc,
    ws,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    expiryTimer,
  };
  sessions.set(id, session);

  logger.info({ id, totalSessions: sessions.size }, "Terminal session created");
  return id;
}

/** Write data to session's bash stdin. Resets the inactivity timer. */
export function writeToSession(id: string, data: string): boolean {
  const session = sessions.get(id);
  if (!session || session.process.killed) return false;
  session.lastActivity = Date.now();
  // Reset the expiry timer on activity
  clearTimeout(session.expiryTimer);
  session.expiryTimer = setTimeout(() => {
    const s = sessions.get(id);
    if (s) {
      s.ws.send(JSON.stringify({ type: "expired", message: "Session expired due to inactivity (30 min)" }));
      s.process.kill("SIGTERM");
      sessions.delete(id);
      try { s.ws.close(); } catch {}
    }
  }, SESSION_TIMEOUT_MS);
  session.process.stdin.write(data, "utf8");
  return true;
}

/** Update COLUMNS/LINES via resize signal (no-op without PTY). */
export function resizeSession(_id: string, _cols: number, _rows: number): void {
  // When node-pty is available, this would call session.process.resize(cols, rows).
  // With child_process.spawn there is no controlling TTY, so we silently ignore.
}

/** Destroy a session cleanly. */
export function destroySession(id: string): void {
  const session = sessions.get(id);
  if (!session) return;
  clearTimeout(session.expiryTimer);
  session.process.kill("SIGTERM");
  sessions.delete(id);
  logger.info({ id }, "Terminal session destroyed");
}
