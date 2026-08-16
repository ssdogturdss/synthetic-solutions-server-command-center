import { WebSocketServer, WebSocket } from "ws";
import { logger } from "./logger";
import { verifyAccessToken } from "./jwt";

interface ClientMeta {
  userId?: number;
  serverId?: number;
  authenticated: boolean;
}

/**
 * Called during WebSocket auth to verify that `userId` owns `serverId`.
 * Returns true only if the user is the server's owner.
 */
export type ServerOwnershipVerifier = (
  userId: number,
  serverId: number,
) => Promise<boolean>;

export class WebSocketBroadcaster {
  private wss: WebSocketServer;
  private clients: Map<WebSocket, ClientMeta> = new Map();
  private verifyOwnership: ServerOwnershipVerifier;

  constructor(wss: WebSocketServer, verifyOwnership: ServerOwnershipVerifier) {
    this.wss = wss;
    this.verifyOwnership = verifyOwnership;
    this.setupHandlers();
  }

  private setupHandlers() {
    this.wss.on("connection", (ws: WebSocket) => {
      this.clients.set(ws, { authenticated: false });
      logger.info({ clientCount: this.clients.size }, "WebSocket client connected");

      ws.on("message", async (data) => {
        try {
          const msg = JSON.parse(data.toString()) as {
            type: string;
            token?: string;
            serverId?: number;
          };

          if (msg.type === "auth") {
            if (!msg.token || !msg.serverId) {
              ws.send(JSON.stringify({ type: "auth_error", message: "Missing token or serverId" }));
              ws.close();
              return;
            }

            // Step 1: Verify the JWT is valid
            let payload: ReturnType<typeof verifyAccessToken>;
            try {
              payload = verifyAccessToken(msg.token);
            } catch {
              ws.send(JSON.stringify({ type: "auth_error", message: "Invalid or expired token" }));
              ws.close();
              return;
            }

            // Step 2: Verify the requested serverId belongs to this user (prevents cross-tenant bypass)
            const owns = await this.verifyOwnership(payload.sub, msg.serverId);
            if (!owns) {
              ws.send(JSON.stringify({ type: "auth_error", message: "Access denied" }));
              ws.close();
              return;
            }

            const meta = this.clients.get(ws) ?? { authenticated: false };
            meta.userId = payload.sub;
            meta.serverId = msg.serverId;
            meta.authenticated = true;
            this.clients.set(ws, meta);

            ws.send(JSON.stringify({ type: "auth_ok" }));
            logger.info({ userId: payload.sub, serverId: msg.serverId }, "WebSocket client authenticated");
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on("close", () => {
        this.clients.delete(ws);
        logger.info({ clientCount: this.clients.size }, "WebSocket client disconnected");
      });

      ws.on("error", (err) => {
        logger.error({ err }, "WebSocket error");
        this.clients.delete(ws);
      });

      ws.send(JSON.stringify({ type: "connected" }));
    });
  }

  broadcast(type: string, payload: unknown, serverId?: number) {
    const msg = JSON.stringify({ type, payload, ts: Date.now() });
    for (const [ws, meta] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (!meta.authenticated) continue;
      if (serverId !== undefined && meta.serverId !== serverId) continue;
      ws.send(msg);
    }
  }

  sendToUser(userId: number, type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, ts: Date.now() });
    for (const [ws, meta] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (!meta.authenticated) continue;
      if (meta.userId === userId) {
        ws.send(msg);
      }
    }
  }
}
