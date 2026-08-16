-- Additive migration: add agent_token column to servers table.
-- Safe to run on any database state (fresh or existing).
-- IF NOT EXISTS prevents failure on databases that already have the column
-- (e.g. those created with drizzle-kit push after the schema change).
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "agent_token" text;
