/**
 * WebSocket terminal route for the server agent.
 *
 * This module exports a function that wires the pre-created WebSocketServer
 * to the terminal session manager. The HTTP upgrade request is already
 * authenticated by index.ts before this code runs.
 */

import { WebSocketServer, type WebSocket } from "ws";
import {
  createTerminalSession,
  writeToSession,
  resizeSession,
  destroySession,
} from "../lib/terminal-manager.js";
import { logger } from "../lib/logger.js";

/** Message sent from the API server (terminal proxy) to the agent. */
interface TerminalInput {
  type: "input" | "resize" | "ping";
  data?: string;    // for type:"input"
  cols?: number;    // for type:"resize"
  rows?: number;    // for type:"resize"
}

export function handleTerminalUpgrade(wss: WebSocketServer): void {
  wss.on("connection", (ws: WebSocket) => {
    const sessionId = createTerminalSession(ws);

    if (!sessionId) {
      ws.send(JSON.stringify({ type: "error", message: "Session limit reached. Try again later." }));
      ws.close();
      return;
    }

    ws.send(JSON.stringify({ type: "ready", sessionId }));

    ws.on("message", (raw: Buffer | string) => {
      try {
        const msg: TerminalInput = JSON.parse(raw.toString());
        switch (msg.type) {
          case "input":
            if (typeof msg.data === "string") {
              writeToSession(sessionId, msg.data);
            }
            break;
          case "resize":
            if (typeof msg.cols === "number" && typeof msg.rows === "number") {
              resizeSession(sessionId, msg.cols, msg.rows);
            }
            break;
          case "ping":
            ws.send(JSON.stringify({ type: "pong" }));
            break;
          default:
            break;
        }
      } catch (err) {
        logger.debug({ err }, "Terminal: failed to parse WS message");
      }
    });

    ws.on("close", () => {
      destroySession(sessionId);
    });

    ws.on("error", (err) => {
      logger.error({ err, sessionId }, "Terminal WebSocket error");
      destroySession(sessionId);
    });
  });
}
