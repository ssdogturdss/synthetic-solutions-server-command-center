/**
 * Expo Push Notification sender.
 *
 * Sends notifications to registered Expo push tokens via the Expo Push API.
 * Tracks per-alert cooldowns in-memory to prevent notification floods.
 * Handles quiet-hours preferences on the token row.
 *
 * No SDK needed — the Expo Push API is a simple HTTP endpoint.
 */
import { db } from "@workspace/db";
import { pushTokensTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { logger } from "./logger";

interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default";
  badge?: number;
}

// Alert types map 1:1 to the column names on push_tokens.
export type AlertType =
  | "alertServerDown"
  | "alertHighCpu"
  | "alertHighDisk"
  | "alertHighMemory"
  | "alertDeploySuccess"
  | "alertDeployFail"
  | "alertBackupSuccess"
  | "alertBackupFail";

// key: `${userId}:${serverId ?? ""}:${alertType}` → last sent timestamp
const cooldowns = new Map<string, number>();
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes per alert type per server per user

function isInQuietHours(token: { quietHoursEnabled: boolean; quietHoursStart: number | null; quietHoursEnd: number | null }): boolean {
  if (!token.quietHoursEnabled) return false;
  const start = token.quietHoursStart ?? 22;
  const end = token.quietHoursEnd ?? 8;
  const hour = new Date().getHours();
  if (start <= end) return hour >= start && hour < end;
  return hour >= start || hour < end; // wraps midnight
}

/**
 * Send a push notification to all tokens registered by `userId`.
 * If `alertType` is provided, respects per-token preferences and cooldowns.
 * If `serverId` is provided, it's included in the notification data for deep-linking.
 */
export async function sendPush(
  userId: number,
  alertType: AlertType,
  msg: PushMessage,
  serverId?: number,
): Promise<void> {
  try {
    const tokens = await db
      .select()
      .from(pushTokensTable)
      .where(eq(pushTokensTable.userId, userId));

    if (tokens.length === 0) return;

    const now = Date.now();
    const cooldownKey = `${userId}:${serverId ?? ""}:${alertType}`;
    const lastSent = cooldowns.get(cooldownKey) ?? 0;
    if (now - lastSent < COOLDOWN_MS) return; // global cooldown for this user+server+alert

    const eligible = tokens.filter((t) => {
      if (!t[alertType]) return false; // alert type disabled
      if (isInQuietHours(t)) return false; // quiet hours
      return true;
    });
    if (eligible.length === 0) return;

    cooldowns.set(cooldownKey, now);

    const messages = eligible.map((t) => ({
      to: t.token,
      sound: "default" as const,
      title: msg.title,
      body: msg.body,
      data: { ...msg.data, serverId, alertType },
    }));

    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
      },
      body: JSON.stringify(messages),
    });

    if (!res.ok) {
      logger.warn({ status: res.status }, "Expo Push API returned non-200");
      return;
    }

    const result = await res.json() as { data?: Array<{ status: string; id?: string; message?: string; details?: { error?: string } }> };
    const tickets = result.data ?? [];

    // Correlate by index: tickets[i] corresponds to eligible[i] (Expo returns in same order)
    const staleIds: number[] = [];
    for (let i = 0; i < tickets.length; i++) {
      const ticket = tickets[i];
      if (
        ticket?.status === "error" &&
        (ticket.details?.error === "DeviceNotRegistered" || ticket.message?.includes("DeviceNotRegistered"))
      ) {
        const staleToken = eligible[i];
        if (staleToken) staleIds.push(staleToken.id);
      }
    }
    if (staleIds.length > 0) {
      logger.info({ staleIds }, "Removing stale push tokens (DeviceNotRegistered)");
      await db.delete(pushTokensTable)
        .where(staleIds.length === 1
          ? eq(pushTokensTable.id, staleIds[0]!)
          : sql`${pushTokensTable.id} = ANY(${staleIds})`)
        .catch(() => {});
    }
    const failures = tickets.filter((r) => r.status !== "ok");
    if (failures.length > 0) {
      logger.warn({ failures }, "Some push notifications failed");
    }

    logger.info({ userId, alertType, serverId, count: eligible.length }, "Push notifications sent");
  } catch (err) {
    logger.error({ err, userId, alertType }, "Failed to send push notification");
  }
}

/**
 * Send to all tokens owned by any of the given user IDs.
 * Used for server-level alerts where we know the ownerId.
 */
export async function sendPushToUsers(
  userIds: number[],
  alertType: AlertType,
  msg: PushMessage,
  serverId?: number,
): Promise<void> {
  await Promise.all(userIds.map((uid) => sendPush(uid, alertType, msg, serverId)));
}
