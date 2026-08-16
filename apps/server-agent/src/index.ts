import app from "./app.js";
import { logger } from "./lib/logger.js";

const PORT = parseInt(process.env.PORT ?? "7777", 10);
const BIND = process.env.BIND_ADDRESS ?? "127.0.0.1"; // Only loopback by default — NGINX proxies externally

const server = app.listen(PORT, BIND, () => {
  logger.info({ port: PORT, bind: BIND }, "Synthetic Agent listening");
});

const shutdown = (signal: string) => {
  logger.info({ signal }, "Shutting down");
  server.close(() => process.exit(0));
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
