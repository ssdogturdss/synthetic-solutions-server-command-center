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

export const deploymentStatusEnum = pgEnum("deployment_status", [
  "QUEUED",
  "CLONING",
  "BUILDING",
  "STARTING",
  "CONFIGURING",
  "HEALTH_CHECK",
  "SUCCESS",
  "FAILED",
  "ROLLED_BACK",
]);

export const deploymentsTable = pgTable("deployments", {
  id: serial("id").primaryKey(),
  applicationId: integer("application_id").notNull(),
  serverId: integer("server_id").notNull(),
  status: deploymentStatusEnum("status").notNull().default("QUEUED"),
  source: jsonb("source").$type<Record<string, unknown>>(),
  commitSha: text("commit_sha"),
  commitMessage: text("commit_message"),
  triggerSource: text("trigger_source").notNull().default("manual"), // manual | github-push
  log: text("log"),
  triggeredBy: integer("triggered_by"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertDeploymentSchema = createInsertSchema(deploymentsTable).omit(
  { id: true, createdAt: true, status: true, startedAt: true, completedAt: true },
);
export type InsertDeployment = z.infer<typeof insertDeploymentSchema>;
export type Deployment = typeof deploymentsTable.$inferSelect;
