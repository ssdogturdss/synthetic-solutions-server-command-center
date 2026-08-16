-- Additive migration: add scheme column to servers table.
-- The agent proxy must use a configurable transport scheme (default: https).
-- Safe to run on any database state — IF NOT EXISTS prevents failure on fresh
-- installs where 0000 already included this column.
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "scheme" text NOT NULL DEFAULT 'https';
