# Synthetic Solutions Server Command Center

A production-ready mobile-first app to control a physical Ubuntu 20.04 server from iOS/Android. Supports VM/KVM management, Docker, terminal, file manager, domains/NGINX, deployments, backups, GitHub integration, AI assistant, and credentials management.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port from `$PORT`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string
- Required env: `REDIS_URL` — Redis connection string (defaults to `redis://localhost:6379`)
- Required env: `SESSION_SECRET` — JWT signing secret (min 32 chars)
- Required env: `ENCRYPTION_KEY` — AES-256-GCM key for credentials store (64 hex chars)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- **API**: Express 5, BullMQ (background jobs), ws (WebSockets)
- **DB**: PostgreSQL + Drizzle ORM (`lib/db/`)
- **Auth**: JWT (access + refresh token rotation), bcryptjs
- **Validation**: Zod (`zod/v4`), drizzle-zod
- **API codegen**: Orval 8 (from `lib/api-spec/openapi.yaml` → `lib/api-zod/` + `lib/api-client-react/`)
- **Build**: esbuild (ESM bundle)
- **Server Agent**: standalone Node.js package (`apps/server-agent/`) that runs on the Ubuntu server

## Where things live

- `lib/db/src/schema/` — Drizzle ORM schema (source of truth for DB)
- `lib/api-spec/openapi.yaml` — OpenAPI 3.1 spec (source of truth for API contract)
- `lib/api-zod/src/generated/api.ts` — generated Zod validators (do not edit)
- `lib/api-client-react/src/generated/` — generated React Query hooks (do not edit)
- `artifacts/api-server/src/routes/` — Express route handlers
- `apps/server-agent/src/` — agent that runs on the Ubuntu server

## Architecture decisions

- **Agent enrollment**: API server generates 6-digit enrollment code → user runs `sudo synthetic-agent enroll` on server → mobile app pairs by sending code → API server returns agent token → agent stores token hash at `/etc/synthetic-agent/agent.token`.
- **Agent communication**: All agent routes go through `Authorization: Bearer <agent-token>` on port 7777 (loopback only); NGINX proxies externally over TLS.
- **Zod v4 shim**: orval 8.23 generates Zod v4 syntax; `lib/api-spec/patch-zod-import.mjs` rewrites the import to `zod/v4` after codegen, and `lib/api-zod/tsconfig.json` has paths aliasing for typecheck. This must be kept in sync if orval or zod versions change.
- **Job queue**: BullMQ + Redis for background jobs (VM creation, deployments, backups). `artifacts/api-server/src/lib/jobs.ts` enqueues; workers dispatch to the server agent.
- **WebSocket**: `/api/ws` broadcasts typed events (job progress, metrics, heartbeats) to authenticated clients.

## User preferences

_None yet._

## Gotchas

- After running `codegen`, the patch script `lib/api-spec/patch-zod-import.mjs` must run to fix the `zod` → `zod/v4` import in the generated zod file. The `codegen` npm script does this automatically.
- `pnpm --filter @workspace/db run push` only works in development. For production, run migrations explicitly.
- The server agent (`apps/server-agent/`) is NOT part of the Replit deployment — it's installed on the physical Ubuntu server via `scripts/install-ubuntu.sh`.
- `ENCRYPTION_KEY` must be a 64-character hex string. Generate with: `openssl rand -hex 32`.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
- Full feature spec: `attached_assets/Pasted--Build-Synthetic-Solutions-Server-Command-Center-Create_1786915732910.txt`
