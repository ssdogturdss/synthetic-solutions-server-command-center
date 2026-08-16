import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  pgEnum,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const sslStatusEnum = pgEnum("ssl_status", [
  "NONE",
  "PENDING",
  "ACTIVE",
  "EXPIRED",
  "FAILED",
]);

export const domainsTable = pgTable("domains", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id").notNull(),
  name: text("name").notNull(),
  dnsProvider: text("dns_provider"),
  dnsCredentialId: integer("dns_credential_id"),
  sslStatus: sslStatusEnum("ssl_status").notNull().default("NONE"),
  sslExpiresAt: timestamp("ssl_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const dnsRecordTypeEnum = pgEnum("dns_record_type", [
  "A",
  "AAAA",
  "CNAME",
  "TXT",
  "MX",
  "NS",
  "SRV",
]);

export const dnsRecordsTable = pgTable("dns_records", {
  id: serial("id").primaryKey(),
  domainId: integer("domain_id").notNull(),
  type: dnsRecordTypeEnum("type").notNull(),
  name: text("name").notNull(),
  value: text("value").notNull(),
  ttl: integer("ttl").notNull().default(3600),
  priority: integer("priority"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const nginxRulesTable = pgTable("nginx_rules", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id").notNull(),
  applicationId: integer("application_id"),
  domain: text("domain").notNull(),
  target: text("target").notNull(),
  sslEnabled: integer("ssl_enabled").notNull().default(0),
  configPath: text("config_path"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertDomainSchema = createInsertSchema(domainsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  sslStatus: true,
  sslExpiresAt: true,
});
export type InsertDomain = z.infer<typeof insertDomainSchema>;
export type Domain = typeof domainsTable.$inferSelect;

export const insertDnsRecordSchema = createInsertSchema(dnsRecordsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertDnsRecord = z.infer<typeof insertDnsRecordSchema>;
export type DnsRecord = typeof dnsRecordsTable.$inferSelect;
