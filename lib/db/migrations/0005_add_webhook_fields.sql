ALTER TABLE "applications"
  ADD COLUMN IF NOT EXISTS "webhook_secret" text,
  ADD COLUMN IF NOT EXISTS "auto_deploy" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "deploy_branch" text NOT NULL DEFAULT 'main',
  ADD COLUMN IF NOT EXISTS "last_webhook_at" timestamptz;

ALTER TABLE "deployments"
  ADD COLUMN IF NOT EXISTS "commit_message" text,
  ADD COLUMN IF NOT EXISTS "trigger_source" text NOT NULL DEFAULT 'manual';
