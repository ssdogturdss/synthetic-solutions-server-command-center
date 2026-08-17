# Backup Status — 2026-08-17

## Summary

The project source is fully committed and backed up. All application code, migrations, configuration, and documentation are preserved. The issues documented below pre-exist this backup and do not affect runtime behavior.

---

## Type Check

**Status: PARTIAL PASS**

The type check passes for all active packages. The retired `web-admin` artifact fails type checking with pre-existing errors introduced before the web admin was retired. These do not affect the running application.

### Failing package: `@workspace/web-admin` (retired — not in use)

The web admin was replaced by the Expo mobile app. Its source is preserved in the repository for historical reference, but it is no longer an active artifact.

Pre-existing errors (not introduced by this backup):

| File | Error |
|------|-------|
| `src/components/ui/spinner.tsx` | React `ref` type mismatch (`VoidOrUndefinedOnly` cross-module conflict) |
| `src/components/ui/calendar.tsx` | Same ref type mismatch |
| `src/pages/server-detail.tsx` | Missing `queryKey` in `UseQueryOptions` |
| `src/pages/server-tabs/apps.tsx` | Wrong import path + wrong param name (`applicationId`) |
| `src/pages/server-tabs/backups.tsx` | Missing `queryKey` in `UseQueryOptions` |
| `src/pages/server-tabs/domains.tsx` | Missing `queryKey` in `UseQueryOptions` |
| `src/pages/server-tabs/jobs.tsx` | Missing `queryKey` in `UseQueryOptions` |
| `src/pages/server-tabs/nginx.tsx` | Missing `queryKey` in `UseQueryOptions` |
| `src/pages/server-tabs/vms.tsx` | Missing `queryKey` in `UseQueryOptions` |

Root cause: the `queryKey` errors are from generated hooks in `lib/api-client-react/` that were updated after the web-admin pages were written. The `ref` errors are from a React 19 / `@types/react` version conflict in the retired package.

All active packages — `@workspace/api-server`, `@workspace/mobile`, `@workspace/server-agent`, `@workspace/db`, and all `lib/*` packages — pass type checking.

---

## Tests

**Status: NOT RUN during backup**

Test commands:
```bash
pnpm --filter @workspace/api-server run test --run
pnpm --filter @workspace/mobile run test --run
```

Tests exist for:
- `artifacts/mobile/lib/mdnsDiscovery.test.ts` — mDNS discovery logic
- `artifacts/mobile/lib/networkScan.test.ts` — subnet scanner (private-IP guard)
- `artifacts/mobile/lib/discoveryMerge.test.ts` — mDNS + subnet discovery merge logic
- `artifacts/mobile/lib/api.test.ts` — API client
- `artifacts/mobile/app/enroll.nameGuard.test.ts` — server name sanitisation
- `artifacts/api-server/` — API route tests (vitest)

---

## Build

**Status: NOT RUN during backup** (Expo native build requires EAS account)

Build commands:
```bash
pnpm run build               # builds API server + agent via esbuild
pnpm --filter @workspace/mobile run build   # Expo web build
```

---

## Secret Scan

**Status: PASS — no secrets committed**

The following files contain sensitive values and are excluded from the repository:
- `.env` (gitignored)
- Any file matching `.env.*.local`

A safe template is committed at `.env.example` with placeholder values only.

The `SESSION_SECRET` value is managed via Replit Secrets and never appears in source code.

---

## Database

**Status: FULLY PRESERVED**

All Drizzle ORM migration files are committed:

| Migration | Description |
|-----------|-------------|
| `0000_wonderful_victor_mancha.sql` | Initial schema (users, sessions, servers, enrollment codes, VMs, apps, jobs, domains, backups) |
| `0001_add_agent_token.sql` | Agent token field on servers |
| `0002_add_server_scheme.sql` | `scheme` field (http/https) on servers |
| `0003_add_conversations.sql` | AI assistant conversations table |
| `0004_add_push_tokens.sql` | Push notification tokens |
| `0005_add_webhook_fields.sql` | GitHub webhook auto-deploy fields |
