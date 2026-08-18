# ── Synthetic Solutions API Server ────────────────────────────────────────────
# Multi-stage build — final image contains only the bundled dist + Node runtime.
# The API server is bundled by esbuild into a single dist/index.mjs file, so
# no node_modules are needed at runtime.
#
# Build:  docker build -t synthetic-solutions-api .
# Run:    docker run -p 8080:8080 --env-file .env synthetic-solutions-api
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: install & build ──────────────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

# Enable corepack for pnpm
RUN corepack enable && corepack prepare pnpm@9 --activate

# Copy workspace manifests first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY lib/db/package.json ./lib/db/
COPY artifacts/api-server/package.json ./artifacts/api-server/
COPY apps/server-agent/package.json ./apps/server-agent/
COPY artifacts/web-admin/package.json ./artifacts/web-admin/
COPY artifacts/mobile/package.json ./artifacts/mobile/
COPY artifacts/mockup-sandbox/package.json ./artifacts/mockup-sandbox/

RUN pnpm install --frozen-lockfile

# Copy full source and build
COPY . .
RUN pnpm --filter @workspace/api-server run build

# ── Stage 2: production runner ────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Only the bundled output is needed — esbuild inlines all dependencies
COPY --from=builder /app/artifacts/api-server/dist ./dist

ENV NODE_ENV=production
ENV PORT=8080

USER appuser
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://localhost:${PORT}/health 2>/dev/null || exit 1

CMD ["node", "--enable-source-maps", "dist/index.mjs"]
