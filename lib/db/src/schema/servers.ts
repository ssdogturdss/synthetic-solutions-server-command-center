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
  /**
   * Plaintext agent token — stored so the API server can authenticate
   * proxy calls to the agent on behalf of the user.
   * The API server is the issuer, so holding the plaintext is appropriate.
   * Only populated for servers enrolled after this column was added.
   */
  agentToken: text("agent_token"),
  /**
   * Transport scheme for the agent proxy endpoint.
   * MUST be "https" in production — the agent is exposed behind NGINX+TLS.
   * "http" is accepted only for local development and is blocked in production
   * by the SSRF filter (which rejects all non-public IP addresses).
   */
  scheme: text("scheme").notNull().default("https"),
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
