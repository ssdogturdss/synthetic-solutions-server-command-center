/**
 * Docker response-mapping tests.
 *
 * These tests verify that the containers list endpoint:
 * 1. Translates Dockerode's raw port objects ({ PublicPort, PrivatePort, Type })
 *    into the mobile DockerPort shape ({ hostPort, containerPort, protocol }).
 * 2. Fetches live stats from /docker/containers/:id/stats for running containers
 *    and merges real (non-zero) CPU, memory, and network values into the response.
 * 3. Returns zero-filled stats for stopped containers (no stats fetch attempted).
 *
 * The agent proxy and auth middleware are mocked so these tests focus purely on
 * the normalisation and stats-merging logic, not on transport or ownership.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import cookieParser from "cookie-parser";

// ─── JWT helper ──────────────────────────────────────────────────────────────

const JWT_SECRET = "test-secret-docker-mapping";
const OWNER = 1;
function makeToken() {
  return jwt.sign({ sub: OWNER, role: "OWNER" }, JWT_SECRET, { expiresIn: "1h" });
}

// ─── Agent-proxy mock ────────────────────────────────────────────────────────

/** Responses keyed by agentPath. Set before each test. */
let agentResponses: Record<string, unknown> = {};

vi.mock("../../lib/agent-proxy", () => ({
  getOwnedServer: vi.fn(async () => ({
    id: 1,
    host: "agent.example.com",
    resolvedIp: "203.0.113.1",
    port: 443,
    scheme: "https",
    agentToken: "tok",
  })),
  fetchAgent: vi.fn(async (_server: unknown, path: string) => {
    // Normalise query strings away so callers can match on path prefix
    const pathKey = path.split("?")[0]!;
    const body = agentResponses[pathKey] ?? agentResponses[path];
    return {
      ok: body !== undefined,
      status: body !== undefined ? 200 : 404,
      json: async () => body ?? { error: "not found" },
    };
  }),
  sendAgentError: vi.fn((res: express.Response, err: unknown) => {
    res.status(500).json({ error: String(err) });
  }),
  AgentError: class AgentError extends Error {
    constructor(public status: number, msg: string) { super(msg); }
  },
}));

vi.mock("../../middlewares/auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../middlewares/auth")>();
  return {
    ...original,
    requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      const auth = req.headers.authorization ?? "";
      const payload = jwt.verify(auth.slice(7), JWT_SECRET) as unknown as { sub: number; role: string };
      (req as express.Request & { user: unknown }).user = { sub: payload.sub, role: payload.role };
      next();
    },
    requireRole: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  };
});

vi.mock("../../lib/audit", () => ({ logAuditEvent: vi.fn(async () => {}) }));

// ─── App bootstrap ────────────────────────────────────────────────────────────

async function buildApp() {
  const { default: dockerRouter } = await import("./index.js");
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", dockerRouter);
  return app;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Docker response mapping", () => {
  let app: express.Express;

  beforeEach(async () => {
    agentResponses = {};
    vi.clearAllMocks();
    app = await buildApp();
  });

  // ── Port translation ──────────────────────────────────────────────────────

  describe("Port normalisation", () => {
    it("translates Dockerode PublicPort/PrivatePort/Type to hostPort/containerPort/protocol", async () => {
      agentResponses["/docker/containers"] = [
        {
          id: "abc123",
          names: ["/web"],
          image: "nginx:latest",
          state: "exited",   // stopped — no stats fetch
          status: "Exited (0) 5 minutes ago",
          ports: [
            { PublicPort: 8080, PrivatePort: 80, Type: "tcp" },
            { PublicPort: 0, PrivatePort: 443, Type: "tcp" },
          ],
          created: 1700000000,
        },
      ];

      const res = await request(app)
        .get("/api/servers/1/docker/containers")
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      const [container] = res.body;
      expect(container.ports).toEqual([
        { hostPort: 8080, containerPort: 80, protocol: "tcp" },
        { hostPort: 0,    containerPort: 443, protocol: "tcp" },
      ]);
    });

    it("handles containers with no ports gracefully", async () => {
      agentResponses["/docker/containers"] = [
        { id: "def456", names: ["/db"], image: "postgres:15", state: "exited", ports: [] },
      ];

      const res = await request(app)
        .get("/api/servers/1/docker/containers")
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(res.status).toBe(200);
      expect(res.body[0].ports).toEqual([]);
    });
  });

  // ── Stats merging ─────────────────────────────────────────────────────────

  describe("Stats merging for running containers", () => {
    it("fetches live stats and returns non-zero CPU/memory/network for running containers", async () => {
      const containerId = "abc123fullid";
      agentResponses["/docker/containers"] = [
        {
          id: containerId,
          names: ["/web"],
          image: "nginx:latest",
          state: "running",
          status: "Up 2 hours",
          ports: [],
          created: 1700000000,
        },
      ];

      // Simulate Dockerode stats response for this container
      agentResponses[`/docker/containers/${containerId}/stats`] = {
        cpu_stats: {
          cpu_usage: { total_usage: 2_000_000_000 },
          system_cpu_usage: 20_000_000_000,
          online_cpus: 4,
        },
        precpu_stats: {
          cpu_usage: { total_usage: 1_000_000_000 },
          system_cpu_usage: 10_000_000_000,
        },
        memory_stats: {
          usage: 256 * 1024 * 1024,   // 256 MB
          limit: 4096 * 1024 * 1024,  // 4 GB
        },
        networks: {
          eth0: { rx_bytes: 10 * 1024 * 1024, tx_bytes: 2 * 1024 * 1024 },
        },
      };

      const res = await request(app)
        .get("/api/servers/1/docker/containers")
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(res.status).toBe(200);
      const [container] = res.body;

      // CPU: (1e9/10e9) × 4 × 100 = 40%
      expect(container.cpuPercent).toBe(40);
      expect(container.memUsageMb).toBe(256);
      expect(container.memLimitMb).toBe(4096);
      expect(container.netRxMb).toBe(10);
      expect(container.netTxMb).toBe(2);
    });

    it("does not fetch stats for stopped containers (stats remain zero)", async () => {
      agentResponses["/docker/containers"] = [
        {
          id: "stopped123",
          names: ["/stopped"],
          image: "alpine",
          state: "exited",
          ports: [],
        },
      ];

      const { fetchAgent } = await import("../../lib/agent-proxy.js");
      const fetchSpy = vi.mocked(fetchAgent);
      fetchSpy.mockClear();

      const res = await request(app)
        .get("/api/servers/1/docker/containers")
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(res.status).toBe(200);
      const [container] = res.body;
      expect(container.cpuPercent).toBe(0);
      expect(container.memUsageMb).toBe(0);
      // fetchAgent called once for /docker/containers, NOT again for stats
      const statsCall = fetchSpy.mock.calls.find(([, path]) =>
        typeof path === "string" && path.includes("/stats"),
      );
      expect(statsCall).toBeUndefined();
    });

    it("returns zero stats when the stats endpoint fails (graceful fallback)", async () => {
      const containerId = "running456";
      agentResponses["/docker/containers"] = [
        {
          id: containerId,
          names: ["/flaky"],
          image: "ubuntu",
          state: "running",
          ports: [],
        },
      ];
      // No entry for /docker/containers/:id/stats → fetchAgent returns ok:false

      const res = await request(app)
        .get("/api/servers/1/docker/containers")
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(res.status).toBe(200);
      const [container] = res.body;
      expect(container.cpuPercent).toBe(0);
      expect(container.memUsageMb).toBe(0);
    });
  });
});
