import { Redis } from "ioredis";
import { logger } from "./logger";

const REDIS_URL = process.env["REDIS_URL"] ?? "redis://localhost:6379";

let redisInstance: Redis | null = null;

export function getRedis(): Redis {
  if (!redisInstance) {
    redisInstance = new Redis(REDIS_URL, {
      maxRetriesPerRequest: null,
      lazyConnect: false,
    });

    redisInstance.on("error", (err) => {
      logger.error({ err }, "Redis connection error");
    });

    redisInstance.on("connect", () => {
      logger.info("Redis connected");
    });
  }
  return redisInstance;
}

export async function closeRedis(): Promise<void> {
  if (redisInstance) {
    await redisInstance.quit();
    redisInstance = null;
  }
}
