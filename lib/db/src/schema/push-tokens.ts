import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  boolean,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const pushTokensTable = pgTable("push_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  token: text("token").notNull().unique(), // Expo push token
  deviceId: text("device_id"),

  // Per-alert-type preferences
  alertServerDown: boolean("alert_server_down").notNull().default(true),
  alertHighCpu: boolean("alert_high_cpu").notNull().default(true),
  alertHighDisk: boolean("alert_high_disk").notNull().default(true),
  alertHighMemory: boolean("alert_high_memory").notNull().default(true),
  alertDeploySuccess: boolean("alert_deploy_success").notNull().default(true),
  alertDeployFail: boolean("alert_deploy_fail").notNull().default(true),
  alertBackupSuccess: boolean("alert_backup_success").notNull().default(false),
  alertBackupFail: boolean("alert_backup_fail").notNull().default(true),

  // Quiet hours (local hour 0–23; null = disabled)
  quietHoursEnabled: boolean("quiet_hours_enabled").notNull().default(false),
  quietHoursStart: integer("quiet_hours_start").default(22),
  quietHoursEnd: integer("quiet_hours_end").default(8),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertPushTokenSchema = createInsertSchema(pushTokensTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPushToken = z.infer<typeof insertPushTokenSchema>;
export type PushToken = typeof pushTokensTable.$inferSelect;
