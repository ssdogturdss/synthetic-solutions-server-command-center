import { db, auditEventsTable } from "@workspace/db";
import { logger } from "./logger";
import type { Request } from "express";
import crypto from "crypto";

export interface AuditParams {
  userId?: number;
  serverId?: number;
  action: string;
  targetType?: string;
  targetId?: string;
  result?: "SUCCESS" | "FAILURE" | "PARTIAL";
  metadata?: Record<string, unknown>;
  req?: Request;
}

export async function logAuditEvent(params: AuditParams): Promise<void> {
  try {
    await db.insert(auditEventsTable).values({
      userId: params.userId,
      serverId: params.serverId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      result: params.result ?? "SUCCESS",
      ipAddress:
        params.req?.ip ??
        (params.req?.headers["x-forwarded-for"] as string),
      operationId: crypto.randomUUID(),
      metadata: params.metadata,
    });
  } catch (err) {
    logger.error({ err, params }, "Failed to write audit event");
  }
}
