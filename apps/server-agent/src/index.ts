import { createServer } from "http";
import { WebSocketServer } from "ws";
import app from "./app.js";
import { logger } from "./lib/logger.js";
import { checkAgentToken } from "./lib/auth.js";
import { handleTerminalUpgrade } from "./routes/terminal.js";

const PORT = parseInt(process.env.PORT ?? "7777", 10);
const BIND = process.env.BIND_ADDRESS ?? "127.0.0.1"; // Only loopback by default — NGINX proxies externally

const httpServer = createServer(app);

// ── WebSocket terminal ────────────────────────────────────────────────────────
// The terminal WS is mounted at /terminal with noServer so we can authenticate
// the x-agent-token header before handing the socket to the WS server.
const terminalWss = new WebSocketServer({ noServer: true });
handleTerminalUpgrade(terminalWss);

httpServer.on("upgrade", (request, socket, head) => {
  const url = request.url ?? "";

  if (url === "/terminal" || url.startsWith("/terminal?")) {
    // Authenticate the agent token before accepting the WS upgrade
    const token = request.headers["x-agent-token"] as string | undefined;

    if (!checkAgentToken(token)) {
      logger.warn("Terminal WS upgrade rejected: invalid agent token");
      socket.write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }

    terminalWss.handleUpgrade(request, socket, head, (ws) => {
      terminalWss.emit("connection", ws, request);
    });
  } else {
    // Unknown WS path — destroy
    socket.destroy();
  }
});

// ── HTTP listen ───────────────────────────────────────────────────────────────
httpServer.listen(PORT, BIND, () => {
  logger.info({ port: PORT, bind: BIND }, "Synthetic Agent listening");
});

const shutdown = (signal: string) => {
  logger.info({ signal }, "Shutting down");
  httpServer.close(() => process.exit(0));
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
