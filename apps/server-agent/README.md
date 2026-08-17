# Synthetic Agent (`@workspace/server-agent`)

The server-side agent that runs on each managed Ubuntu server.  It exposes a
local HTTP/WebSocket API (proxied through NGINX) and advertises itself on the
LAN so the Synthetic Solutions mobile app can discover it automatically.

---

## Quick start

```bash
# Development (auto-restarts on file changes)
pnpm --filter @workspace/server-agent run dev

# Production build
pnpm --filter @workspace/server-agent run build
node --enable-source-maps dist/index.mjs
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `7777` | Port the agent HTTP/WebSocket server listens on. NGINX proxies this externally. |
| `BIND_ADDRESS` | `127.0.0.1` | Bind address for the main agent server. Keep loopback so only NGINX can reach it. |
| `AGENT_TOKEN` | — | Shared secret used to authenticate mobile app requests. Required in production. |
| `SESSION_SECRET` | — | Secret for signing session cookies. Required in production. |

### LAN discovery

| Variable | Default | Description |
|---|---|---|
| `DISCOVERY_PORT` | `7778` | Port for the LAN discovery listener (bound to `0.0.0.0`). Set to `0` to disable the subnet-probe server entirely. |
| `DISCOVERY_MGMT_HOST` | — | Public hostname the cloud API server uses to reach this agent through NGINX (e.g. `myserver.example.com` or a Tailscale hostname). When set, discovery responses and mDNS TXT records include this so the mobile app can pre-fill the correct public endpoint. |
| `DISCOVERY_MGMT_PORT` | `443` | Management port advertised to the mobile app. Only used when `DISCOVERY_MGMT_HOST` is set. |
| `DISCOVERY_MGMT_SCHEME` | `https` | Scheme advertised to the mobile app (`https` or `http`). Only used when `DISCOVERY_MGMT_HOST` is set. |

### mDNS / Bonjour

The agent advertises itself as `_synthetic-agent._tcp` on the local network.
The mobile app browser picks this up in under a second — much faster than the
subnet-probe fallback.

| Variable | Default | Description |
|---|---|---|
| `MDNS_DISABLED` | `false` | Set to `true` to suppress the Bonjour advertisement entirely. The subnet-probe discovery server (`DISCOVERY_PORT`) continues to work as a fallback. Useful on networks that do not support multicast. |
| `MDNS_NAME` | `Synthetic Agent on <hostname>` | Human-readable name advertised in the mDNS service record. The mobile app shows this label on the discovery card in the **Add Server** flow so users can confirm they are connecting to the right machine. Set a meaningful name for each server in a managed fleet (e.g. `prod-web-1`, `staging-db`, `office-build-box`) instead of relying on an opaque hostname. |

**Example** — `.env` on a production machine:

```dotenv
MDNS_NAME=prod-web-1
DISCOVERY_MGMT_HOST=prod-web-1.example.com
DISCOVERY_MGMT_PORT=443
DISCOVERY_MGMT_SCHEME=https
```

The mobile app will display **prod-web-1** on the discovery card and
pre-fill the host/port/scheme fields automatically when the user taps it.

---

## Architecture notes

- The **main agent** (`PORT`/`BIND_ADDRESS`) is TLS-terminated by NGINX and
  requires a valid `x-agent-token` header on every request.
- The **discovery listener** (`DISCOVERY_PORT`) is intentionally minimal: it
  serves only `GET /healthz` with no auth and no other routes, so it discloses
  no sensitive data.  It is the fallback for networks that filter multicast.
- The **mDNS advertisement** is the fastest discovery path but may be blocked
  on some enterprise Wi-Fi networks; the subnet probe handles those cases.
- On shutdown (`SIGTERM`/`SIGINT`) the agent unpublishes the mDNS record
  cleanly before exiting.
