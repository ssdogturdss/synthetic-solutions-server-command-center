CREATE TABLE IF NOT EXISTS "push_tokens" (
  "id" serial PRIMARY KEY,
  "user_id" integer NOT NULL,
  "token" text NOT NULL UNIQUE,
  "device_id" text,
  "alert_server_down" boolean NOT NULL DEFAULT true,
  "alert_high_cpu" boolean NOT NULL DEFAULT true,
  "alert_high_disk" boolean NOT NULL DEFAULT true,
  "alert_high_memory" boolean NOT NULL DEFAULT true,
  "alert_deploy_success" boolean NOT NULL DEFAULT true,
  "alert_deploy_fail" boolean NOT NULL DEFAULT true,
  "alert_backup_success" boolean NOT NULL DEFAULT false,
  "alert_backup_fail" boolean NOT NULL DEFAULT true,
  "quiet_hours_enabled" boolean NOT NULL DEFAULT false,
  "quiet_hours_start" integer DEFAULT 22,
  "quiet_hours_end" integer DEFAULT 8,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
