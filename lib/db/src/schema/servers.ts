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

export const serverStatusEnum = pgEnum("server_status", [
  "PENDING",
  "ONLINE",
  "OFFLINE",
  "ERROR",
]);

export const serversTable = pgTable("servers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull().default(7777),
  agentTokenHash: text("agent_token_hash"),
  status: serverStatusEnum("status").notNull().default("PENDING"),
  capabilities: jsonb("capabilities").$type<Record<string, unknown>>(),
  osInfo: text("os_info"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  ownerId: integer("owner_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertServerSchema = createInsertSchema(serversTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastSeenAt: true,
  agentTokenHash: true,
  capabilities: true,
  osInfo: true,
  status: true,
});
export type InsertServer = z.infer<typeof insertServerSchema>;
export type Server = typeof serversTable.$inferSelect;
