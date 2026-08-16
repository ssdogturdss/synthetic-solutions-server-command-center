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

export const enrollmentCodesTable = pgTable("enrollment_codes", {
  id: serial("id").primaryKey(),
  serverId: integer("server_id"),
  codeHash: text("code_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  used: boolean("used").notNull().default(false),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertEnrollmentCodeSchema = createInsertSchema(
  enrollmentCodesTable,
).omit({ id: true, createdAt: true, used: true, usedAt: true });
export type InsertEnrollmentCode = z.infer<typeof insertEnrollmentCodeSchema>;
export type EnrollmentCode = typeof enrollmentCodesTable.$inferSelect;
