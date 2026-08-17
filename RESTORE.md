# Restore Procedure

Follow these steps on a fresh machine to get the project running from scratch.

## Prerequisites

| Requirement | Version | Notes |
|-------------|---------|-------|
| Node.js     | 24.x    | Use [nvm](https://github.com/nvm-sh/nvm) or [fnm](https://github.com/Schnittstabile/fnm) |
| pnpm        | 9.x     | `npm install -g pnpm` |
| PostgreSQL  | 14+     | Local install or hosted (Neon, Supabase, Railway) |
| Redis       | 6+      | Local install or Redis Cloud free tier |
| Expo CLI    | 54.x    | Installed via devDependency; no global install needed |

---

## Step 1 — Clone the repository

```bash
git clone https://github.com/<owner>/synthetic-solutions-server-command-center.git
cd synthetic-solutions-server-command-center
```

## Step 2 — Install Node.js 24

```bash
# Using nvm:
nvm install 24
nvm use 24

# Verify:
node --version   # v24.x.x
```

## Step 3 — Install dependencies

```bash
pnpm install
```

## Step 4 — Configure environment

```bash
cp .env.example .env
```

Open `.env` and fill in every value. The required ones are:

```
DATABASE_URL=postgres://user:password@localhost:5432/synthetic_solutions
REDIS_URL=redis://localhost:6379
SESSION_SECRET=<min 32 random chars>
ENCRYPTION_KEY=<64 hex chars — run: openssl rand -hex 32>
```

## Step 5 — Create the database

```bash
# Create a database named synthetic_solutions (or whatever DATABASE_URL points to):
createdb synthetic_solutions
```

## Step 6 — Run database migrations

```bash
pnpm --filter @workspace/db run push
```

This applies all migration files in `lib/db/migrations/` via Drizzle ORM.

> **Production note**: `push` is for development only. In production, run migrations explicitly with `drizzle-kit migrate`.

## Step 7 — Start the API server

```bash
pnpm --filter @workspace/api-server run dev
```

The server starts on the port specified by `$PORT` (defaults to 8080 in dev). Verify it is healthy:

```bash
curl http://localhost:8080/api/health
```

## Step 8 — Start the mobile app (Expo)

```bash
pnpm --filter @workspace/mobile run dev
```

- Scan the QR code with **Expo Go** (iOS/Android) to run on a device.
- Press `w` in the terminal to open the web version in a browser.

## Step 9 — (Optional) Regenerate API client code

If you modify `lib/api-spec/openapi.yaml`, regenerate the TypeScript client and Zod schemas:

```bash
pnpm --filter @workspace/api-spec run codegen
```

This runs Orval and then applies the Zod v4 import patch automatically.

## Step 10 — Run type checks

```bash
pnpm run typecheck
```

## Step 11 — Run tests

```bash
# Mobile unit tests
pnpm --filter @workspace/mobile run test

# API server tests
pnpm --filter @workspace/api-server run test
```

## Step 12 — Build for production

```bash
pnpm run build
```

---

## Server Agent (Ubuntu servers only)

The server agent runs on each Ubuntu 20.04 machine you want to manage — **not** on Replit.

```bash
# On each Ubuntu server:
sudo bash scripts/install-ubuntu.sh
```

After installation, enroll the server from the mobile app:

1. Open the mobile app → Servers → Add Server
2. Copy the enrollment code shown in the terminal
3. Run on Ubuntu: `sudo synthetic-agent enroll`
4. Enter the code when prompted

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `ENCRYPTION_KEY` error | Must be exactly 64 hex chars: `openssl rand -hex 32` |
| Metro bundler crash on web | Metro blockList in `artifacts/mobile/metro.config.js` excludes Vite internals — this is intentional |
| Codegen type errors | Run `pnpm --filter @workspace/api-spec run codegen` after any OpenAPI spec change |
| mDNS discovery not working | Set `DISCOVERY_MGMT_HOST/PORT/SCHEME` env vars in the agent's systemd unit |
