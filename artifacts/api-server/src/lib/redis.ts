/**
 * Redis stub — Redis has been replaced by the PostgreSQL job queue.
 * This file is kept only so any remaining imports compile without error.
 */
export function getRedis(): never {
  throw new Error("Redis is not used — jobs run via the PG-backed queue.");
}

export async function closeRedis(): Promise<void> {
  // No-op: Redis is not used
}
