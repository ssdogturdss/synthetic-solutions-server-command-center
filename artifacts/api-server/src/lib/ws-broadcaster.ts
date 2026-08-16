import { WebSocketServer, WebSocket } from "ws";
import { logger } from "./logger";

export class WebSocketBroadcaster {
  private wss: WebSocketServer;
  private clients: Map<WebSocket, { userId?: number; serverId?: number }> =
    new Map();

  constructor(wss: WebSocketServer) {
    this.wss = wss;
    this.setupHandlers();
  }

  private setupHandlers() {
    this.wss.on("connection", (ws: WebSocket) => {
      this.clients.set(ws, {});
      logger.info({ clientCount: this.clients.size }, "WebSocket client connected");

      ws.on("message", (data) => {
        try {
          const msg = JSON.parse(data.toString()) as {
            type: string;
            userId?: number;
            serverId?: number;
          };
          if (msg.type === "auth") {
            const meta = this.clients.get(ws) ?? {};
            meta.userId = msg.userId;
            meta.serverId = msg.serverId;
            this.clients.set(ws, meta);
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
      if (serverId !== undefined && meta.serverId !== serverId) continue;
      ws.send(msg);
    }
  }

  sendToUser(userId: number, type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, ts: Date.now() });
    for (const [ws, meta] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (meta.userId === userId) {
        ws.send(msg);
      }
    }
  }
}
