import { createServer } from "http";
import { WebSocketServer, WebSocket } from "ws";
import app from "./app";
import { logger } from "./lib/logger";
import { WebSocketBroadcaster } from "./lib/ws-broadcaster";
import { startJobWorker, setBroadcaster } from "./lib/jobs";
import { closeRedis } from "./lib/redis";
import { db, serversTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { verifyAccessToken } from "./lib/jwt";
import { getOwnedServer, connectAgentWs, AgentError } from "./lib/agent-proxy";
import { logAuditEvent } from "./lib/audit";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = createServer(app);

// ── Metrics WebSocket (existing) ──────────────────────────────────────────────

const wss = new WebSocketServer({ server: httpServer, path: "/api/ws" });

const broadcaster = new WebSocketBroadcaster(
  wss,
  async (userId: number, serverId: number): Promise<boolean> => {
    const [row] = await db
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, serverId), eq(serversTable.ownerId, userId)))
      .limit(1);
    return !!row;
  },
);

setBroadcaster(broadcaster);

// ── Terminal WebSocket proxy ──────────────────────────────────────────────────
//
// Flow:
//   1. Mobile client connects to /api/ws/terminal
//   2. Client sends {type:"auth", token:"<JWT>", serverId:<id>}
//   3. Server verifies JWT + ownership, opens WS to agent /terminal endpoint
//   4. Server sends {type:"auth_ok", expiresAt:"..."} to client
//   5. Bidirectional proxy: client ↔ API server ↔ agent
//
// Security: JWT verification, server-ownership check, SSRF-protected agent
//           connection, audit log on session start, 10s auth timeout.

const terminalWss = new WebSocketServer({ server: httpServer, path: "/api/ws/terminal" });

terminalWss.on("connection", (clientWs: WebSocket) => {
  let agentWs: WebSocket | null = null;
  let authenticated = false;

  // Send initial connected frame (signals to the client that the WS is live)
  clientWs.send(JSON.stringify({ type: "connected" }));

  // 10 second window to complete authentication
  const authTimeout = setTimeout(() => {
    if (!authenticated) {
      clientWs.send(JSON.stringify({ type: "auth_error", message: "Authentication timeout" }));
      clientWs.close();
    }
  }, 10_000);

  // The first message must be the auth frame
  const onFirstMessage = async (raw: Buffer | string) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;

      if (msg["type"] !== "auth" || typeof msg["token"] !== "string" || typeof msg["serverId"] !== "number") {
        clientWs.send(JSON.stringify({ type: "auth_error", message: "Expected {type:'auth', token, serverId}" }));
        clientWs.close();
        return;
      }

      const token = msg["token"] as string;
      const serverId = msg["serverId"] as number;

      // Verify JWT
      let payload: ReturnType<typeof verifyAccessToken>;
      try {
        payload = verifyAccessToken(token);
      } catch {
        clientWs.send(JSON.stringify({ type: "auth_error", message: "Invalid or expired token" }));
        clientWs.close();
        return;
      }

      // Verify server ownership + SSRF-validate agent hostname
      let server: Awaited<ReturnType<typeof getOwnedServer>>;
      try {
        server = await getOwnedServer(serverId, payload.sub);
      } catch (err) {
        const msg2 = err instanceof AgentError ? err.message : "Server not found or unavailable";
        clientWs.send(JSON.stringify({ type: "auth_error", message: msg2 }));
        clientWs.close();
        return;
      }

      // Connect to agent terminal WebSocket
      try {
        agentWs = await connectAgentWs(server);
      } catch (err) {
        const msg2 = err instanceof AgentError ? err.message : "Cannot reach agent terminal";
        clientWs.send(JSON.stringify({ type: "auth_error", message: msg2 }));
        clientWs.close();
        return;
      }

      clearTimeout(authTimeout);
      authenticated = true;

      // Audit the terminal session start
      await logAuditEvent({
        userId: payload.sub,
        serverId,
        action: "TERMINAL_SESSION_START",
        result: "SUCCESS",
        metadata: { serverName: server.name },
      });

      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      clientWs.send(JSON.stringify({ type: "auth_ok", expiresAt }));

      logger.info({ userId: payload.sub, serverId }, "Terminal proxy session started");

      // ── Bidirectional proxy ──────────────────────────────────────────────────

      // Agent → Client
      agentWs.on("message", (data: Buffer | string) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(data.toString());
        }
      });

      // Client → Agent (after auth, all subsequent messages are terminal I/O)
      clientWs.on("message", (data: Buffer | string) => {
        if (agentWs?.readyState === WebSocket.OPEN) {
          agentWs.send(data.toString());
        }
      });

      agentWs.on("close", () => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: "exit", code: 0 }));
          clientWs.close();
        }
      });

      agentWs.on("error", (err) => {
        logger.error({ err }, "Agent terminal WS error");
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: "error", message: "Agent connection lost" }));
          clientWs.close();
        }
      });

    } catch (err) {
      logger.error({ err }, "Terminal proxy auth error");
      clientWs.send(JSON.stringify({ type: "auth_error", message: "Internal error" }));
      clientWs.close();
    }
  };

  clientWs.once("message", onFirstMessage);

  clientWs.on("close", () => {
    clearTimeout(authTimeout);
    if (agentWs?.readyState === WebSocket.OPEN) {
      agentWs.close();
    }
    logger.info("Terminal proxy client disconnected");
  });

  clientWs.on("error", (err) => {
    clearTimeout(authTimeout);
    logger.error({ err }, "Terminal proxy client error");
    agentWs?.close();
  });
});

// ── HTTP listen ───────────────────────────────────────────────────────────────

const jobWorker = startJobWorker();

httpServer.listen(port, () => {
  logger.info({ port }, "Server listening");
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, "Shutting down gracefully");
  httpServer.close(() => {
    logger.info("HTTP server closed");
  });
  await jobWorker.close();
  await closeRedis();
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
