/**
 * Authorization regression tests for VM routes.
 *
 * Ownership model:
 * ─ Routes that use a DB ownership predicate (GET list, GET single, DELETE):
 *   `mockServerLookupReturnsRow` controls whether the server select returns a
 *   row.  Set it to false to simulate a cross-tenant server ID — the DB WHERE
 *   clause (ownerId = user.sub) finds no row.
 *
 * ─ Routes that delegate the ownership check to getOwnedServer (POST action):
 *   `mockServerOwner` controls the mock.  getOwnedServer throws AgentError(404)
 *   when `mockServerOwner !== requesting user.sub`.  This lets us put a VM row
 *   in DB (mockVmExists = true) and still verify the agent-proxy ownership gate.
 *
 * ─ The HTTP DELETE route security gate is the DB ownership check.
 *   The subsequent getOwnedServer call is best-effort (errors swallowed) so the
 *   DB mock — not getOwnedServer — must be tested for the DELETE route.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import cookieParser from "cookie-parser";

// ─── JWT helpers ──────────────────────────────────────────────────────────────

const JWT_SECRET = "test-secret-for-auth-regression";

function makeToken(userId: number, role = "OWNER"): string {
  return jwt.sign({ sub: userId, role }, JWT_SECRET, { expiresIn: "1h" });
}

// ─── Mock state ───────────────────────────────────────────────────────────────

/**
 * mockServerLookupReturnsRow:
 *   Controls the server-table DB select.  Set false to simulate the case where
 *   the requesting user's ownerId does not match the server's stored ownerId.
 *
 * mockVmExists:
 *   Controls the VM-table DB select.  Set false to simulate VM not found.
 *
 * mockServerOwner:
 *   Used by the getOwnedServer mock (agent-proxy).  If the requesting user's
 *   `sub` !== mockServerOwner, getOwnedServer throws AgentError(404).
 */
let mockServerLookupReturnsRow = false;
let mockVmExists               = true;
let mockServerOwner: number | null = null;

// ─── DB mock ──────────────────────────────────────────────────────────────────

/** Stub table objects — compared by reference inside makeSelect(). */
const _serversTable = { id: "id", ownerId: "owner_id" };
const _vmsTable     = { id: "id", serverId: "server_id", libvirtName: "libvirt_name" };
const _bgJobsTable  = { id: "id" };

vi.mock("@workspace/db", () => {
  const makeSelect = () => ({
    from: (table: unknown) => ({
      where: () => ({
        limit: () => {
          if (table === _vmsTable) {
            return mockVmExists
              ? [{ id: 99, name: "test-vm", libvirtName: "test-vm", serverId: 1, status: "RUNNING" }]
              : [];
          }
          // For the server table (and any other table), honour mockServerLookupReturnsRow.
          // This simulates the DB WHERE (id = sid AND ownerId = user.sub) predicate:
          // when the requesting user does not own the server, the query returns [].
          return mockServerLookupReturnsRow ? [{ id: 1 }] : [];
        },
      }),
    }),
  });

  return {
    db: {
      select: vi.fn(makeSelect),
      insert: vi.fn(() => ({
        values: () => ({ returning: () => [{ id: 99, name: "test-vm", serverId: 1, status: "CREATING" }] }),
      })),
      update: vi.fn(() => ({ set: () => ({ where: () => Promise.resolve() }) })),
      delete: vi.fn(() => ({ where: () => Promise.resolve() })),
    },
    serversTable: _serversTable,
    vmsTable:     _vmsTable,
    backgroundJobsTable: _bgJobsTable,
  };
});

// ─── Auth middleware stub ─────────────────────────────────────────────────────

vi.mock("../../middlewares/auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../middlewares/auth")>();
  return {
    ...original,
    requireAuth: (req: any, res: any, next: any) => {
      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Bearer ")) return res.status(401).json({ error: "Unauthorized" });
      try {
        const payload = jwt.verify(auth.slice(7), JWT_SECRET) as unknown as { sub: number; role: string };
        req.user = { sub: payload.sub, role: payload.role };
        next();
      } catch {
        res.status(401).json({ error: "Invalid token" });
      }
    },
    requireRole: (..._roles: string[]) => (_req: any, _res: any, next: any) => next(),
  };
});

// ─── Agent-proxy stub ─────────────────────────────────────────────────────────

/**
 * MockAgentError — mirrors the real AgentError shape (has numeric `status`).
 * Used so `sendAgentError` can return the correct HTTP status code.
 */
class MockAgentError extends Error {
  constructor(public readonly status: number, msg: string) {
    super(msg);
    this.name = "AgentError";
  }
}

vi.mock("../../lib/agent-proxy", () => ({
  /**
   * Models the server ownership predicate in the proxy layer.
   * Throws MockAgentError(404) when the requesting user does not own the server
   * (i.e. their userId ≠ mockServerOwner).
   *
   * Routes that rely exclusively on a DB ownership check do not call
   * getOwnedServer, so this mock only applies to routes that call it
   * (currently: POST action).
   */
  getOwnedServer: vi.fn(async (_sid: number, ownerId: number) => {
    if (mockServerOwner === null || mockServerOwner !== ownerId) {
      throw new MockAgentError(404, "Server not found");
    }
    return { id: 1, host: "203.0.113.1", resolvedIp: "203.0.113.1", port: 7777, scheme: "https", agentToken: "tok" };
  }),

  fetchAgent: vi.fn(async () => ({ ok: true, json: async () => ({}) })),

  /**
   * Mirrors the real sendAgentError implementation:
   * returns the AgentError's status when the error carries one, otherwise 500.
   */
  sendAgentError: vi.fn((res: any, err: unknown) => {
    if (err instanceof MockAgentError) {
      return res.status(err.status).json({ error: err.message });
    }
    return res.status(500).json({ error: "Internal server error" });
  }),

  AgentError: MockAgentError,
}));

vi.mock("../../lib/audit", () => ({
  logAuditEvent: vi.fn(async () => {}),
}));

// ─── App bootstrap ────────────────────────────────────────────────────────────

async function buildApp() {
  const { default: vmsRouter } = await import("./index.js");
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", vmsRouter);
  return app;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("VM route authorization — cross-tenant access prevention", () => {
  const OWNER_A = 1;
  const OWNER_B = 2;

  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockServerLookupReturnsRow = false;
    mockVmExists               = true;
    mockServerOwner            = null;
    app = await buildApp();
  });

  // ─── List VMs ──────────────────────────────────────────────────────────────

  describe("GET /api/servers/:serverId/vms", () => {
    it("returns 200 when the caller owns the server", async () => {
      mockServerLookupReturnsRow = true; // DB predicate matches OWNER_A
      const res = await request(app)
        .get("/api/servers/1/vms")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`);
      expect(res.status).toBe(200);
    });

    it("returns 404 when the caller does NOT own the server (DB predicate rejects)", async () => {
      mockServerLookupReturnsRow = false; // WHERE ownerId=2 finds no server
      const res = await request(app)
        .get("/api/servers/1/vms")
        .set("Authorization", `Bearer ${makeToken(OWNER_B)}`);
      expect(res.status).toBe(404);
    });
  });

  // ─── Get single VM ─────────────────────────────────────────────────────────

  describe("GET /api/servers/:serverId/vms/:id", () => {
    it("returns 200 when the caller owns the server", async () => {
      mockServerLookupReturnsRow = true;
      mockVmExists               = true;
      const res = await request(app)
        .get("/api/servers/1/vms/99")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`);
      expect(res.status).toBe(200);
    });

    it("returns 404 for cross-owner server request (DB predicate rejects)", async () => {
      mockServerLookupReturnsRow = false;
      const res = await request(app)
        .get("/api/servers/1/vms/99")
        .set("Authorization", `Bearer ${makeToken(OWNER_B)}`);
      expect(res.status).toBe(404);
    });
  });

  // ─── Create VM ─────────────────────────────────────────────────────────────

  describe("POST /api/servers/:serverId/vms (create)", () => {
    const createBody = {
      name: "test-vm",
      cpuCount: 2,
      ramMb: 2048,
      diskGb: 40,
      os: "ubuntu",
      osVersion: "22.04",
    };

    it("proceeds past ownership check when the caller owns the server", async () => {
      mockServerLookupReturnsRow = true;
      mockServerOwner            = OWNER_A;
      const res = await request(app)
        .post("/api/servers/1/vms")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`)
        .send(createBody);
      // 201 on success; ownership gate passed — exact status depends on agent stub
      expect(res.status).not.toBe(404);
      expect(res.status).not.toBe(403);
    });

    it("returns 404 and does NOT create DB records when caller does NOT own server", async () => {
      mockServerLookupReturnsRow = false; // DB predicate fails for OWNER_B
      const { db } = await import("@workspace/db");
      const insertSpy = vi.spyOn(db, "insert");

      const res = await request(app)
        .post("/api/servers/1/vms")
        .set("Authorization", `Bearer ${makeToken(OWNER_B)}`)
        .send(createBody);

      expect(res.status).toBe(404);
      // Critical: no VM or job record inserted for a cross-tenant request
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });

  // ─── VM action (POST) ──────────────────────────────────────────────────────
  //
  // The action route does NOT perform a server-table DB select — it delegates
  // the ownership check to getOwnedServer (agent-proxy).  Tests here exercise
  // the agent-proxy ownership predicate, not the DB predicate.

  describe("POST /api/servers/:serverId/vms/:id/:action", () => {
    it("proxies the action when the caller owns the server", async () => {
      mockServerOwner = OWNER_A;
      mockVmExists    = true;
      const res = await request(app)
        .post("/api/servers/1/vms/99/start")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`);
      expect(res.status).not.toBe(404);
      expect(res.status).not.toBe(403);
    });

    it("returns 404 via getOwnedServer when caller does NOT own the server", async () => {
      // VM row exists (mockVmExists = true), so the VM lookup succeeds.
      // getOwnedServer is then called with ownerId = OWNER_B (2).
      // mockServerOwner = OWNER_A (1)  →  1 ≠ 2  →  MockAgentError(404) thrown.
      // sendAgentError translates that to a 404 response.
      mockServerOwner = OWNER_A; // server is owned by A, not B
      mockVmExists    = true;

      const res = await request(app)
        .post("/api/servers/1/vms/99/start")
        .set("Authorization", `Bearer ${makeToken(OWNER_B)}`);

      expect(res.status).toBe(404);
    });
  });

  // ─── Invalid OS — no DB write ─────────────────────────────────────────────
  //
  // OS/version validation occurs before any DB insert in the create route.
  // An unsupported combination must be rejected without creating VM or job records.

  describe("POST /api/servers/:serverId/vms — OS validation before DB write", () => {
    it("returns 400 and does NOT insert VM or job records for an unsupported OS", async () => {
      mockServerLookupReturnsRow = true; // server exists and is owned by OWNER_A

      const { db } = await import("@workspace/db");
      const insertSpy = vi.spyOn(db, "insert");

      const res = await request(app)
        .post("/api/servers/1/vms")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`)
        .send({
          name: "test-vm",
          cpuCount: 2,
          ramMb: 2048,
          diskGb: 40,
          os: "unsupported-os",
          osVersion: "99.99",
        });

      expect(res.status).toBe(400);
      // Critical: no VM or job record should be persisted for an invalid OS
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });

  // ─── Delete VM (HTTP DELETE) ───────────────────────────────────────────────
  //
  // The HTTP DELETE route's security gate is the DB server ownership predicate.
  // The subsequent getOwnedServer call is best-effort (agent-unreachable errors
  // are swallowed) so the DB predicate mock is what matters here.

  describe("DELETE /api/servers/:serverId/vms/:id", () => {
    it("returns 204 when the caller owns the server and agent delete succeeds", async () => {
      mockServerLookupReturnsRow = true;
      mockVmExists               = true;
      mockServerOwner            = OWNER_A; // getOwnedServer succeeds; fetchAgent returns ok:true
      const res = await request(app)
        .delete("/api/servers/1/vms/99")
        .set("Authorization", `Bearer ${makeToken(OWNER_A)}`);
      expect(res.status).toBe(204);
    });

    it("returns 404 and does NOT call db.delete when caller does NOT own server", async () => {
      // DB server predicate returns [] for OWNER_B → route returns 404 before
      // any db.delete is invoked.
      mockServerLookupReturnsRow = false;
      mockVmExists               = true;

      const { db } = await import("@workspace/db");
      const deleteSpy = vi.spyOn(db, "delete");

      const res = await request(app)
        .delete("/api/servers/1/vms/99")
        .set("Authorization", `Bearer ${makeToken(OWNER_B)}`);

      expect(res.status).toBe(404);
      // Critical: db.delete must not run for a cross-tenant request
      expect(deleteSpy).not.toHaveBeenCalled();
    });
  });
});
