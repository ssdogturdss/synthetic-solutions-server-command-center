# Synthetic Solutions Server Command Center

Remotely manage a fleet of Ubuntu servers from your phone — no SSH required.

The system has three components:

| Component | What it is |
|---|---|
| **Mobile app** | Expo/React Native app — the primary interface for managing servers |
| **API server** | Express REST API + WebSocket backend, PostgreSQL + Redis |
| **Server agent** | Lightweight Node.js daemon installed on each Ubuntu server |

---

## Requirements

- **Node.js** 20 or later (`node --version`)
- **pnpm** 9 or later (`npm install -g pnpm`)
- **PostgreSQL** 14 or later (or use Docker Compose)
- **Redis** 7 or later — used by the job queue (or use Docker Compose)
- **Expo Go** app on your phone for mobile development, or EAS CLI for builds

---

## Quick start (local development)

```bash
# 1. Clone and install
git clone https://github.com/ssdogturdss/synthetic-solutions-server-command-center.git
cd synthetic-solutions-server-command-center
pnpm install

# 2. Configure
cp .env.example .env
# Edit .env — set DATABASE_URL, SESSION_SECRET, ENCRYPTION_KEY at minimum

# 3. Run database migrations
pnpm --filter @workspace/db run migrate

# 4. Start the API server
pnpm --filter @workspace/api-server run dev

# 5. Start the mobile app (separate terminal)
cd artifacts/mobile
EXPO_PUBLIC_DOMAIN=localhost:8080 pnpm run dev
# Scan the QR code with Expo Go on your phone
```

---

## Environment variables

### API server (`artifacts/api-server`)

| Variable | Required | Description |
|---|---|---|
| `PORT` | ✅ | Port to listen on (e.g. `8080`) |
| `DATABASE_URL` | ✅ | PostgreSQL connection string (`postgres://user:pass@host:5432/db`) |
| `SESSION_SECRET` | ✅ | JWT signing secret — minimum 32 characters. Generate: `openssl rand -base64 48` |
| `ENCRYPTION_KEY` | ✅ | AES-256-GCM key — exactly 64 hex chars. Generate: `openssl rand -hex 32` |
| `REDIS_URL` | ❌ | Redis connection string. Defaults to `redis://localhost:6379` |
| `ADMIN_AUTO_LOGIN` | ❌ | Set `true` to enable passwordless auto-login for the first OWNER user |
| `PUBLIC_URL` | ❌ | Public hostname used in generated webhook URLs (e.g. `https://api.example.com`) |
| `OPENAI_API_KEY` | ❌ | OpenAI API key for the AI assistant feature |
| `OPENAI_BASE_URL` | ❌ | OpenAI-compatible base URL (for Azure, self-hosted, etc.) |

### Server agent (`apps/server-agent`)

| Variable | Required | Description |
|---|---|---|
| `PORT` | ❌ | Agent loopback port. Default: `7777` |
| `AGENT_TOKEN` | ✅ prod | Shared secret for authenticating API server requests |
| `SESSION_SECRET` | ✅ prod | Secret for signing session cookies |
| `DISCOVERY_PORT` | ❌ | LAN discovery port bound to `0.0.0.0`. Default: `7778`. Set `0` to disable |
| `DISCOVERY_MGMT_HOST` | ❌ | Public hostname the API server uses to reach this agent (e.g. `myserver.example.com`) |
| `DISCOVERY_MGMT_PORT` | ❌ | Management port advertised to the mobile app. Default: `443` |
| `DISCOVERY_MGMT_SCHEME` | ❌ | `https` or `http`. Default: `https` |
| `MDNS_NAME` | ❌ | Human-readable name shown on mobile discovery cards. Default: `Synthetic Agent on <hostname>` |
| `MDNS_DISABLED` | ❌ | Set `true` to suppress the Bonjour/mDNS advertisement |

### Mobile app (`artifacts/mobile`)

| Variable | Required | Description |
|---|---|---|
| `EXPO_PUBLIC_DOMAIN` | ✅ | Host (and optional port) of the API server, e.g. `api.example.com` or `192.168.1.10:8080` |

---

## Development

```bash
# Install all workspace dependencies
pnpm install

# API server (hot-reload via tsx watch)
pnpm --filter @workspace/api-server run dev

# Mobile app
cd artifacts/mobile
EXPO_PUBLIC_DOMAIN=localhost:8080 pnpm run dev

# Server agent (on the Ubuntu target machine, not this machine)
pnpm --filter @workspace/server-agent run dev

# Run all tests
pnpm test

# Type-check everything
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/mobile run typecheck

# Lint
pnpm --filter @workspace/api-server run lint
```

---

## Production

### Building and running the API server

```bash
pnpm --filter @workspace/api-server run build
PORT=8080 node --enable-source-maps artifacts/api-server/dist/index.mjs
```

### Running database migrations

```bash
pnpm --filter @workspace/db run migrate
```

### Running the server agent on a managed Ubuntu server

```bash
# On the Ubuntu server
pnpm --filter @workspace/server-agent run build
node --enable-source-maps apps/server-agent/dist/index.mjs
```

For production, run the agent as a systemd service — see `deploy/agent.service.example`.

---

## Docker

### Build and run the API server

```bash
docker build -t synthetic-solutions-api .
docker run -p 8080:8080 \
  -e PORT=8080 \
  -e DATABASE_URL=postgres://user:pass@host:5432/db \
  -e SESSION_SECRET=your_secret \
  -e ENCRYPTION_KEY=your_64_hex_chars \
  synthetic-solutions-api
```

### Full development stack (API + PostgreSQL + Redis)

```bash
cp .env.example .env
# Set SESSION_SECRET and ENCRYPTION_KEY in .env

docker compose up

# Run migrations (first time or after schema changes)
docker compose run --rm migrate
```

### Stop and clean up

```bash
docker compose down        # keep database
docker compose down -v     # destroy database volume
```

---

## Database

The project uses PostgreSQL with Drizzle ORM. Migrations live in `lib/db/migrations/`.

```bash
# Apply all pending migrations
pnpm --filter @workspace/db run migrate

# Generate a new migration after schema changes
pnpm --filter @workspace/db run generate
```

---

## Mobile app builds

For development, scan the QR code from `pnpm run dev` with the **Expo Go** app.

For production builds, use [EAS Build](https://docs.expo.dev/build/introduction/):

```bash
npm install -g eas-cli
eas build --platform android
eas build --platform ios
```

Before building, set `EXPO_PUBLIC_DOMAIN` to your production API server hostname.

---

## Installing the server agent on Ubuntu

Run these commands on each Ubuntu server you want to manage:

```bash
# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
npm install -g pnpm

# Clone the repo
git clone https://github.com/ssdogturdss/synthetic-solutions-server-command-center.git /opt/synthetic-solutions
cd /opt/synthetic-solutions
pnpm install

# Configure
cp apps/server-agent/.env.example apps/server-agent/.env
# Edit apps/server-agent/.env — set AGENT_TOKEN, SESSION_SECRET, DISCOVERY_MGMT_HOST

# Open discovery port
sudo ufw allow 7778/tcp comment "Synthetic Agent discovery"

# Build and start
pnpm --filter @workspace/server-agent run build
node --enable-source-maps apps/server-agent/dist/index.mjs

# Or install as a systemd service (recommended for production):
sudo cp deploy/agent.service.example /etc/systemd/system/synthetic-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now synthetic-agent
```

---

## Deployment (VPS / cloud VM)

1. Provision an Ubuntu 22.04 VM, install Node.js 20 and pnpm
2. Clone the repository
3. Copy `.env.example` to `.env` and fill in all values
4. Run database migrations
5. Build the API server: `pnpm --filter @workspace/api-server run build`
6. Start with a process manager (PM2, systemd, or Docker)
7. Put NGINX in front of the API server — see `deploy/nginx.conf.example`

---

## Repository structure

```
├── artifacts/
│   ├── api-server/          Express REST API + WebSocket backend
│   ├── mobile/              Expo React Native mobile app
│   ├── web-admin/           Web admin (retired — redirects to mobile)
│   └── mockup-sandbox/      Component preview server (development only)
├── apps/
│   └── server-agent/        Agent that runs on each managed Ubuntu server
├── lib/
│   └── db/                  Drizzle schema + migrations (shared)
├── deploy/                  NGINX config, systemd unit examples
├── Dockerfile               API server production container
└── docker-compose.yml       Full dev stack (API + PostgreSQL + Redis)
```

---

## Testing

```bash
# All tests
pnpm test

# Mobile unit tests only
pnpm --filter @workspace/mobile run test

# API server tests (if present)
pnpm --filter @workspace/api-server run test
```

---

## Troubleshooting

**API server fails to start — "PORT environment variable is required"**
Set `PORT=8080` before running.

**API server fails — "DATABASE_URL is required" or connection refused**
Make sure PostgreSQL is running and `DATABASE_URL` is correct. Test with:
`psql "$DATABASE_URL" -c "SELECT 1"`

**Mobile app can't reach the API**
Check `EXPO_PUBLIC_DOMAIN` — it should be the IP/hostname of the machine running the API server, reachable from your phone's network (not `localhost` unless running on the same device).

**Discovery scan finds nothing**
The server agent must be running on the target machine and port `7778` must be open in UFW (`sudo ufw allow 7778/tcp`). The phone and server must be on the same WiFi subnet.

**mDNS discovery doesn't work (instant discovery)**
mDNS requires a custom dev build of the mobile app. It does not work in Expo Go. The subnet scan fallback works in Expo Go and finds servers within ~30 seconds.

**Webhook URLs point to the wrong host**
Set `PUBLIC_URL` to the public hostname of your API server (e.g. `https://api.example.com`).

---

## CI / GitHub Actions

`.github/workflows/ci.yml` runs on every push and pull request:
1. Install dependencies
2. Type-check API server and mobile app
3. Run all tests
4. Build the API server

---

## License

MIT
