import {
  pgTable,
  text,
  serial,
  timestamp,
  integer,
  boolean,
  pgEnum,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const vmStatusEnum = pgEnum("vm_status", [
  "CREATING",
  "RUNNING",
  "STOPPED",
  "PAUSED",
  "CRASHED",
  "DELETING",
  "UNKNOWN",
]);

export const vmsTable = pgTable("vms", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id").notNull(),
  name: text("name").notNull(),
  libvirtName: text("libvirt_name"),
  status: vmStatusEnum("status").notNull().default("STOPPED"),
  cpuCount: integer("cpu_count").notNull().default(1),
  ramMb: integer("ram_mb").notNull().default(1024),
  diskGb: integer("disk_gb").notNull().default(20),
  network: text("network").notNull().default("default"),
  os: text("os"),
  osVersion: text("os_version"),
  autostart: boolean("autostart").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertVmSchema = createInsertSchema(vmsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  libvirtName: true,
});
export type InsertVm = z.infer<typeof insertVmSchema>;
export type Vm = typeof vmsTable.$inferSelect;
