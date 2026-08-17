import { createServer } from "http";
import express from "express";
import { WebSocketServer } from "ws";
import app from "./app.js";
import { logger } from "./lib/logger.js";
import { checkAgentToken } from "./lib/auth.js";
import { handleTerminalUpgrade } from "./routes/terminal.js";

const PORT = parseInt(process.env.PORT ?? "7777", 10);
const BIND = process.env.BIND_ADDRESS ?? "127.0.0.1"; // Only loopback by default — NGINX proxies externally

/**
 * LAN Discovery listener — separate minimal HTTP server bound to all interfaces
 * on DISCOVERY_PORT (default 7778).  It serves ONLY GET /healthz with no auth
 * and no other routes.  Set DISCOVERY_PORT=0 to disable it entirely.
 *
 * The main agent stays on BIND:PORT behind NGINX/TLS; this server is ONLY for
 * subnet scanning from the mobile app and discloses no sensitive data.
 *
 * Management metadata (optional)
 * ─────────────────────────────
 * By default the response confirms presence only.  If the admin sets the env
 * vars below, the response also includes a `management` block so the mobile
 * app can pre-fill the correct public hostname/port/scheme instead of using
 * the raw LAN IP address.  This is important because the cloud API server
 * must be able to reach the management endpoint — a LAN IP alone is rarely
 * sufficient when the API server runs outside the local network.
 *
 *   DISCOVERY_MGMT_HOST   public hostname the API server uses to reach NGINX
 *                         (e.g. myserver.example.com or a Tailscale hostname)
 *   DISCOVERY_MGMT_PORT   management port; defaults to 443
 *   DISCOVERY_MGMT_SCHEME scheme (https|http); defaults to https
 */
const DISCOVERY_PORT_RAW = process.env.DISCOVERY_PORT ?? "7778";
const DISCOVERY_PORT = DISCOVERY_PORT_RAW === "0" ? null : parseInt(DISCOVERY_PORT_RAW, 10);

const MGMT_HOST = process.env.DISCOVERY_MGMT_HOST ?? null;
const MGMT_PORT = process.env.DISCOVERY_MGMT_PORT
  ? parseInt(process.env.DISCOVERY_MGMT_PORT, 10)
  : 443;
const MGMT_SCHEME = process.env.DISCOVERY_MGMT_SCHEME ?? "https";

if (DISCOVERY_PORT !== null) {
  const discoveryApp = express();
  discoveryApp.get("/healthz", (_req, res) => {
    const body: Record<string, unknown> = { status: "ok", agent: "synthetic-agent" };
    if (MGMT_HOST) {
      // Only include management block when explicitly configured; never expose
      // the loopback agent address (127.0.0.1:7777) as a management target.
      body.management = { host: MGMT_HOST, port: MGMT_PORT, scheme: MGMT_SCHEME };
    }
    res.json(body);
  });
  // Reject everything else — no route leakage
  discoveryApp.use((_req, res) => {
    res.status(404).end();
  });
  const discoveryServer = createServer(discoveryApp);
  discoveryServer.listen(DISCOVERY_PORT, "0.0.0.0", () => {
    logger.info(
      { port: DISCOVERY_PORT, mgmtConfigured: !!MGMT_HOST },
      "Discovery listener ready (LAN)",
    );
  });
}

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
