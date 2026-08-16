import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  pgEnum,
  bigint,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const backupStatusEnum = pgEnum("backup_status", [
  "PENDING",
  "RUNNING",
  "SUCCESS",
  "FAILED",
  "VERIFYING",
]);

export const backupTypeEnum = pgEnum("backup_type", [
  "application",
  "docker_volume",
  "postgres",
  "vm_snapshot",
  "nginx_config",
  "full",
]);

export const backupDestinationEnum = pgEnum("backup_destination", [
  "local",
  "s3",
  "external",
]);

export const backupsTable = pgTable("backups", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id").notNull(),
  name: text("name").notNull(),
  type: backupTypeEnum("type").notNull(),
  status: backupStatusEnum("status").notNull().default("PENDING"),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  destination: text("destination"),
  destinationType: backupDestinationEnum("destination_type")
    .notNull()
    .default("local"),
  targetId: text("target_id"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertBackupSchema = createInsertSchema(backupsTable).omit({
  id: true,
  createdAt: true,
  status: true,
  sizeBytes: true,
  startedAt: true,
  completedAt: true,
  verifiedAt: true,
  error: true,
});
export type InsertBackup = z.infer<typeof insertBackupSchema>;
export type Backup = typeof backupsTable.$inferSelect;
