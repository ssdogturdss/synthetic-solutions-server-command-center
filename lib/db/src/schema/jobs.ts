import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  jsonb,
  pgEnum,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const jobStatusEnum = pgEnum("job_status", [
  "QUEUED",
  "RUNNING",
  "SUCCESS",
  "FAILED",
  "CANCELLED",
]);

export const jobTypeEnum = pgEnum("job_type", [
  "vm_create",
  "vm_delete",
  "vm_snapshot",
  "app_deploy",
  "docker_build",
  "docker_pull",
  "backup_run",
  "ssl_issue",
  "dns_update",
  "nginx_reload",
]);

export const backgroundJobsTable = pgTable("background_jobs", {
  id: serial("id").primaryKey(),
  type: jobTypeEnum("type").notNull(),
  serverId: integer("server_id").notNull(),
  status: jobStatusEnum("status").notNull().default("QUEUED"),
  progress: integer("progress").notNull().default(0),
  currentStep: text("current_step"),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  result: jsonb("result").$type<Record<string, unknown>>(),
  error: text("error"),
  triggeredBy: integer("triggered_by"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertJobSchema = createInsertSchema(backgroundJobsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  progress: true,
  startedAt: true,
  completedAt: true,
  error: true,
  result: true,
  currentStep: true,
});
export type InsertJob = z.infer<typeof insertJobSchema>;
export type BackgroundJob = typeof backgroundJobsTable.$inferSelect;
