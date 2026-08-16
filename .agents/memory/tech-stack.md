---
name: Tech stack decisions
description: Key stack choices for the Synthetic Solutions Server Command Center project.
---

## The rules
- **Express, not Fastify**: workspace was pre-scaffolded with Express 5; switching would have been wasteful.
- **Drizzle ORM, not Prisma**: `@workspace/db` was pre-configured with Drizzle + drizzle-kit; the task plan mentioned Prisma but Drizzle was already in place.
- **Server agent is standalone**: `apps/server-agent/` is a Node.js/TypeScript package that runs on the physical Ubuntu server, NOT in Replit. It connects to the API server via agent token (`Authorization: Bearer <token>`). The token hash is stored at `/etc/synthetic-agent/agent.token`.
- **Redis is required for BullMQ**: `REDIS_URL` env var must be set. On Replit dev, Redis ECONNREFUSED errors in logs are expected — the server still starts and HTTP routes work.

**Why:** These choices match existing workspace scaffolding and avoid unnecessary migrations mid-project.
