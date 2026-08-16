DO $$ BEGIN CREATE TYPE "public"."user_role" AS ENUM('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."server_status" AS ENUM('PENDING', 'ONLINE', 'OFFLINE', 'ERROR'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."vm_status" AS ENUM('CREATING', 'RUNNING', 'STOPPED', 'PAUSED', 'CRASHED', 'DELETING', 'UNKNOWN'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."app_status" AS ENUM('DEPLOYING', 'RUNNING', 'STOPPED', 'FAILED', 'BUILDING'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."deployment_type" AS ENUM('docker', 'docker-compose', 'nodejs', 'python', 'static', 'nextjs', 'react'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."deployment_status" AS ENUM('QUEUED', 'CLONING', 'BUILDING', 'STARTING', 'CONFIGURING', 'HEALTH_CHECK', 'SUCCESS', 'FAILED', 'ROLLED_BACK'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."dns_record_type" AS ENUM('A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."ssl_status" AS ENUM('NONE', 'PENDING', 'ACTIVE', 'EXPIRED', 'FAILED'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."backup_destination" AS ENUM('local', 's3', 'external'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."backup_status" AS ENUM('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'VERIFYING'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."backup_type" AS ENUM('application', 'docker_volume', 'postgres', 'vm_snapshot', 'nginx_config', 'full'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."job_status" AS ENUM('QUEUED', 'RUNNING', 'SUCCESS', 'FAILED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."job_type" AS ENUM('vm_create', 'vm_delete', 'vm_snapshot', 'app_deploy', 'docker_build', 'docker_pull', 'backup_run', 'ssl_issue', 'dns_update', 'nginx_reload'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'VIEWER' NOT NULL,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"user_agent" text,
	"ip_address" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "servers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 7777 NOT NULL,
	"agent_token_hash" text,
	"agent_token" text,
	"scheme" text DEFAULT 'https' NOT NULL,
	"status" "server_status" DEFAULT 'PENDING' NOT NULL,
	"capabilities" jsonb,
	"os_info" text,
	"last_seen_at" timestamp with time zone,
	"owner_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "enrollment_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used" boolean DEFAULT false NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollment_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vms" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer NOT NULL,
	"name" text NOT NULL,
	"libvirt_name" text,
	"status" "vm_status" DEFAULT 'STOPPED' NOT NULL,
	"cpu_count" integer DEFAULT 1 NOT NULL,
	"ram_mb" integer DEFAULT 1024 NOT NULL,
	"disk_gb" integer DEFAULT 20 NOT NULL,
	"network" text DEFAULT 'default' NOT NULL,
	"os" text,
	"os_version" text,
	"autostart" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"status" "app_status" DEFAULT 'STOPPED' NOT NULL,
	"deployment_type" "deployment_type" DEFAULT 'docker' NOT NULL,
	"source" jsonb,
	"container_name" text,
	"internal_port" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deployments" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"server_id" integer NOT NULL,
	"status" "deployment_status" DEFAULT 'QUEUED' NOT NULL,
	"source" jsonb,
	"commit_sha" text,
	"log" text,
	"triggered_by" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dns_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"domain_id" integer NOT NULL,
	"type" "dns_record_type" NOT NULL,
	"name" text NOT NULL,
	"value" text NOT NULL,
	"ttl" integer DEFAULT 3600 NOT NULL,
	"priority" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "domains" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer NOT NULL,
	"name" text NOT NULL,
	"dns_provider" text,
	"dns_credential_id" integer,
	"ssl_status" "ssl_status" DEFAULT 'NONE' NOT NULL,
	"ssl_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nginx_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer NOT NULL,
	"application_id" integer,
	"domain" text NOT NULL,
	"target" text NOT NULL,
	"ssl_enabled" integer DEFAULT 0 NOT NULL,
	"config_path" text,
	"is_active" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "credentials_store" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"service" text NOT NULL,
	"encrypted_value" text NOT NULL,
	"iv" text NOT NULL,
	"server_id" integer,
	"user_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"server_id" integer,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"result" text DEFAULT 'SUCCESS' NOT NULL,
	"ip_address" text,
	"operation_id" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "backups" (
	"id" serial PRIMARY KEY NOT NULL,
	"server_id" integer NOT NULL,
	"name" text NOT NULL,
	"type" "backup_type" NOT NULL,
	"status" "backup_status" DEFAULT 'PENDING' NOT NULL,
	"size_bytes" bigint,
	"destination" text,
	"destination_type" "backup_destination" DEFAULT 'local' NOT NULL,
	"target_id" text,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "background_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" "job_type" NOT NULL,
	"server_id" integer NOT NULL,
	"status" "job_status" DEFAULT 'QUEUED' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"current_step" text,
	"payload" jsonb,
	"result" jsonb,
	"error" text,
	"triggered_by" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"server_id" integer,
	"user_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
