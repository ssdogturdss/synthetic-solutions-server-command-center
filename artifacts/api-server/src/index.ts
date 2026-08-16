import { createServer } from "http";
import { WebSocketServer } from "ws";
import app from "./app";
import { logger } from "./lib/logger";
import { WebSocketBroadcaster } from "./lib/ws-broadcaster";
import { startJobWorker, setBroadcaster } from "./lib/jobs";
import { closeRedis } from "./lib/redis";
import { db, serversTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = createServer(app);

// WebSocket server attached to the same HTTP server
const wss = new WebSocketServer({ server: httpServer, path: "/api/ws" });

// Ownership verifier: ensures that the userId is the ownerId of the requested serverId.
// Prevents cross-tenant subscription — any auth frame that names a server the user
// does not own is rejected and the socket is closed.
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

// Start background job worker
const jobWorker = startJobWorker();

httpServer.listen(port, () => {
  logger.info({ port }, "Server listening");
});

// Graceful shutdown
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
