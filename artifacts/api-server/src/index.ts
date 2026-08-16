import { createServer } from "http";
import { WebSocketServer } from "ws";
import app from "./app";
import { logger } from "./lib/logger";
import { WebSocketBroadcaster } from "./lib/ws-broadcaster";
import { startJobWorker, setBroadcaster } from "./lib/jobs";
import { closeRedis } from "./lib/redis";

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
const broadcaster = new WebSocketBroadcaster(wss);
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
