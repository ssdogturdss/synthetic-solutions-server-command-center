import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { getRedis } from "../lib/redis";

const router: IRouter = Router();

router.get("/healthz", async (_req, res): Promise<void> => {
  res.json({ status: "ok" });
});

router.get("/ready", async (_req, res): Promise<void> => {
  try {
    await db.execute(sql`SELECT 1`);
    const redis = getRedis();
    await redis.ping();
    res.json({ status: "ready", db: "ok", redis: "ok" });
  } catch (err) {
    res.status(503).json({ status: "not ready", error: String(err) });
  }
});

export default router;
