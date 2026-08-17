import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  jsonb,
  pgEnum,
  boolean,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const appStatusEnum = pgEnum("app_status", [
  "DEPLOYING",
  "RUNNING",
  "STOPPED",
  "FAILED",
  "BUILDING",
]);

export const deploymentTypeEnum = pgEnum("deployment_type", [
  "docker",
  "docker-compose",
  "nodejs",
  "python",
  "static",
  "nextjs",
  "react",
]);

export const applicationsTable = pgTable("applications", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id").notNull(),
  name: text("name").notNull(),
  domain: text("domain"),
  status: appStatusEnum("status").notNull().default("STOPPED"),
  deploymentType: deploymentTypeEnum("deployment_type").notNull().default("docker"),
  source: jsonb("source").$type<Record<string, unknown>>(),
  containerName: text("container_name"),
  internalPort: integer("internal_port"),
  webhookSecret: text("webhook_secret"), // HMAC-SHA256 secret for GitHub push webhooks
  autoDeploy: boolean("auto_deploy").notNull().default(false),
  deployBranch: text("deploy_branch").notNull().default("main"),
  lastWebhookAt: timestamp("last_webhook_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertApplicationSchema = createInsertSchema(
  applicationsTable,
).omit({ id: true, createdAt: true, updatedAt: true, status: true });
export type InsertApplication = z.infer<typeof insertApplicationSchema>;
export type Application = typeof applicationsTable.$inferSelect;
