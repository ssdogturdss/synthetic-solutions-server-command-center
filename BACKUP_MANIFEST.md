# Backup Manifest

| Field | Value |
|-------|-------|
| **Project name** | Synthetic Solutions Server Command Center |
| **Backup date** | 2026-08-17 |
| **Git branch** | main |
| **Head commit** | f58f55e — Prevent stale mDNS server cards when a server goes offline |
| **Framework** | Expo 54 (mobile) · Express 5 (API) |
| **Runtime** | Node.js 24 |
| **Package manager** | pnpm 9 (workspace) |
| **Database** | PostgreSQL 14+ via Drizzle ORM |
| **Cache / Queue** | Redis 6+ via BullMQ |
| **Build tool** | esbuild (API + agent) · Expo CLI (mobile) |
| **Deployment** | Replit (API server) + Expo Go / EAS (mobile) |

---

## Required Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `REDIS_URL` | ✅ | Redis connection string (default: `redis://localhost:6379`) |
| `SESSION_SECRET` | ✅ | JWT signing secret (min 32 chars) |
| `ENCRYPTION_KEY` | ✅ | AES-256-GCM key, 64 hex chars (`openssl rand -hex 32`) |
| `ADMIN_AUTO_LOGIN` | optional | Set `true` to skip password on first boot |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | optional | OpenAI key for AI assistant feature |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | optional | OpenAI base URL (Replit AI proxy by default) |

---

## Key Commands

| Purpose | Command |
|---------|---------|
| Install deps | `pnpm install` |
| Start API server | `pnpm --filter @workspace/api-server run dev` |
| Start mobile app | `pnpm --filter @workspace/mobile run dev` |
| Start agent (Ubuntu) | `pnpm --filter @workspace/server-agent run dev` |
| Run all tests | `pnpm -r --if-present run test` |
| Full type check | `pnpm run typecheck` |
| Production build | `pnpm run build` |
| Push DB schema | `pnpm --filter @workspace/db run push` |
| Regenerate API client | `pnpm --filter @workspace/api-spec run codegen` |

---

## External Services

| Service | Purpose | Required |
|---------|---------|----------|
| PostgreSQL | Primary database | ✅ |
| Redis | BullMQ job queue | ✅ |
| OpenAI API | AI assistant chat | optional |
| GitHub (OAuth) | Webhook auto-deploy integration | optional |

---

## Project Directory Tree

```
.
├── apps/
│   └── server-agent/          # Node.js agent that runs on Ubuntu servers
│       ├── src/
│       │   ├── routes/        # Express route handlers (terminal, files, logs, docker, vms)
│       │   ├── lib/           # JWT, logger, agent-proxy helpers
│       │   └── cli/           # `synthetic-agent enroll` CLI
│       ├── package.json
│       └── tsconfig.json
├── artifacts/
│   ├── api-server/            # Express 5 API server (Replit-hosted)
│   │   ├── src/
│   │   │   ├── routes/        # Auth, servers, files, docker, vms, deployments, etc.
│   │   │   ├── lib/           # Jobs, WebSocket broadcaster, JWT, audit
│   │   │   └── middlewares/   # Auth middleware, rate limiting
│   │   └── vitest.config.ts
│   ├── mobile/                # Expo Router app (primary UI)
│   │   ├── app/               # Expo Router screens
│   │   │   ├── (tabs)/        # Tab navigator (dashboard, servers, settings)
│   │   │   ├── terminal.tsx   # Web terminal
│   │   │   ├── files.tsx      # File manager
│   │   │   ├── logs.tsx       # Live log viewer
│   │   │   ├── docker/        # Docker containers & compose
│   │   │   ├── vms/           # KVM/QEMU VM management
│   │   │   ├── domains.tsx    # Domain + SSL management
│   │   │   ├── nginx.tsx      # NGINX config editor
│   │   │   ├── backups.tsx    # Backup manager
│   │   │   ├── github.tsx     # GitHub webhook auto-deploy
│   │   │   ├── assistant.tsx  # AI assistant
│   │   │   ├── credentials.tsx # Secrets vault
│   │   │   └── audit.tsx      # Audit log
│   │   ├── components/        # Shared UI components
│   │   ├── context/           # AuthContext, ServerContext
│   │   ├── hooks/             # Custom hooks (metrics WS, notifications, colors)
│   │   ├── lib/               # API client, mDNS discovery, network scan
│   │   └── metro.config.js    # Metro bundler config (Vite blockList fix)
│   ├── web-admin/             # Retired web admin (shows migration notice)
│   └── mockup-sandbox/        # Vite dev server for UI component previews
├── lib/
│   ├── db/                    # Drizzle ORM schema + migrations
│   │   ├── src/schema/        # Table definitions
│   │   └── migrations/        # SQL migration files (0000–0005)
│   ├── api-spec/              # OpenAPI 3.1 spec + Orval codegen config
│   │   └── openapi.yaml       # Source of truth for API contract
│   ├── api-zod/               # Generated Zod validators (do not edit)
│   └── api-client-react/      # Generated React Query hooks (do not edit)
├── scripts/
│   ├── install-ubuntu.sh      # Ubuntu server agent installation script
│   └── post-merge.sh          # Post-merge setup script for task agents
├── .env.example               # Environment variable template
├── .gitignore
├── package.json               # Workspace root
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── tsconfig.base.json
├── BACKUP_MANIFEST.md         # This file
├── RESTORE.md                 # Step-by-step restore instructions
└── replit.md                  # Project overview and developer notes
```
