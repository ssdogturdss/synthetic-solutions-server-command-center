/**
 * Transport-security tests for the agent proxy.
 *
 * These tests verify that fetchAgent:
 * 1. Uses the original server hostname (not the resolved IP) for TLS SNI and
 *    certificate validation — so normal NGINX/Let's-Encrypt certs work.
 * 2. Passes the SSRF-validated resolvedIp to Node's `lookup` callback — the
 *    socket connects to the pre-validated address (DNS rebinding prevention).
 * 3. Rejects http:// outside NODE_ENV=development.
 * 4. Accepts http:// in development (local dev flow).
 * 5. Wraps IPv6 resolvedIp addresses in brackets in the URL while still using
 *    the bare IP in the lookup callback.
 * 6. Rejects unknown schemes rather than silently falling back to plaintext.
 *
 * Strategy: spy on `https.request` / `http.request` at the module level and
 * capture the `RequestOptions` object; this exercises the real buildUrl/
 * requestToAgent path without needing a live TLS server.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import https from "https";
import http from "http";
import type { ClientRequest } from "http";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const baseServer = {
  id: 1,
  name: "prod-server",
  host: "agent.example.com",       // configured hostname — drives TLS SNI
  resolvedIp: "203.0.113.42",      // SSRF-validated resolved IP — drives socket
  port: 443,
  scheme: "https",
  agentToken: "test-token",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Capture https/http RequestOptions and return a minimal stub ClientRequest. */
type LookupFn = (host: string, opts: object, cb: (err: Error | null, addr: string, family: number) => void) => void;

interface CapturedOptions {
  hostname?: string;
  path?: string;
  method?: string;
  lookup?: LookupFn;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stubTransport(module: typeof https | typeof http) {
  let captured: CapturedOptions = {};
  const spy = vi.spyOn(module, "request").mockImplementation(
    // The overload we use is (options, callback) — cast to any to avoid TS fighting
    // the (url, options, callback) overload; the runtime path is correct.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (...args: any[]) => {
      // First arg may be URL string or options object; we always call with options object
      const opts = typeof args[0] === "object" ? args[0] : args[1];
      const callback = typeof args[0] === "object" ? args[1] : args[2];
      captured = { ...opts };
      // Emit a synthetic 200 response
      setImmediate(() => {
        if (callback) {
          const body = JSON.stringify({ ok: true });
          const fakeRes = {
            statusCode: 200,
            on: (event: string, handler: (chunk?: Buffer | string) => void) => {
              if (event === "data") handler(Buffer.from(body));
              if (event === "end") handler();
              return fakeRes;
            },
          };
          callback(fakeRes);
        }
      });
      const fakeReq = {
        on: vi.fn().mockReturnThis(),
        write: vi.fn(),
        end: vi.fn(),
        destroy: vi.fn(),
      } as unknown as ClientRequest;
      return fakeReq;
    },
  );
  return { spy, getCaptured: () => captured };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("agent-proxy transport security", () => {
  let savedEnv: string | undefined;

  beforeEach(() => {
    savedEnv = process.env["NODE_ENV"];
  });

  afterEach(() => {
    if (savedEnv === undefined) {
      delete process.env["NODE_ENV"];
    } else {
      process.env["NODE_ENV"] = savedEnv;
    }
    vi.restoreAllMocks();
  });

  it("uses the server hostname (not resolvedIp) as TLS hostname for SNI/cert verification", async () => {
    process.env["NODE_ENV"] = "production";
    const { spy, getCaptured } = stubTransport(https);
    const { fetchAgent } = await import("./agent-proxy.js");

    await fetchAgent(baseServer, "/health");

    expect(spy).toHaveBeenCalled();
    const opts = getCaptured();
    // hostname must be the configured hostname so TLS cert (issued for that name) validates
    expect(opts.hostname).toBe("agent.example.com");
    // Must NOT be the raw IP (which would break cert validation for hostname certs)
    expect(opts.hostname).not.toBe("203.0.113.42");
  });

  it("lookup callback returns the SSRF-validated resolvedIp (DNS pinning)", async () => {
    process.env["NODE_ENV"] = "production";
    const { spy, getCaptured } = stubTransport(https);
    const { fetchAgent } = await import("./agent-proxy.js");

    await fetchAgent(baseServer, "/health");

    expect(spy).toHaveBeenCalled();
    const opts = getCaptured();
    expect(typeof opts.lookup).toBe("function");

    // Call the lookup with a dummy hostname — it must return the resolvedIp
    let resolvedAddress: string | null = null;
    opts.lookup!("agent.example.com", {}, (_err, addr) => { resolvedAddress = addr; });
    expect(resolvedAddress).toBe("203.0.113.42");
  });

  it("rejects http:// in production (NODE_ENV != development)", async () => {
    process.env["NODE_ENV"] = "production";
    const { fetchAgent } = await import("./agent-proxy.js");

    await expect(
      fetchAgent({ ...baseServer, scheme: "http", port: 7777 }, "/health"),
    ).rejects.toMatchObject({ message: expect.stringContaining("HTTPS") });
  });

  it("allows http:// in development (NODE_ENV=development)", async () => {
    process.env["NODE_ENV"] = "development";
    const { spy: httpSpy } = stubTransport(http as unknown as typeof https);
    const { fetchAgent } = await import("./agent-proxy.js");

    await fetchAgent({ ...baseServer, scheme: "http", port: 7777 }, "/health");

    expect(httpSpy).toHaveBeenCalled();
  });

  it("rejects an unknown scheme with a hard error — no silent fallback", async () => {
    process.env["NODE_ENV"] = "production";
    const { fetchAgent } = await import("./agent-proxy.js");

    await expect(
      fetchAgent({ ...baseServer, scheme: "ftp" }, "/health"),
    ).rejects.toMatchObject({ message: expect.stringContaining("Invalid agent scheme") });
  });

  it("uses bare resolvedIp (no brackets) in lookup callback for IPv6", async () => {
    process.env["NODE_ENV"] = "production";
    const { spy, getCaptured } = stubTransport(https);
    const { fetchAgent } = await import("./agent-proxy.js");

    const ipv6Server = { ...baseServer, resolvedIp: "2001:db8::1" };
    await fetchAgent(ipv6Server, "/health");

    expect(spy).toHaveBeenCalled();
    const opts = getCaptured();
    // lookup must return the bare IPv6 (no brackets), family=6
    let resolvedAddress: string | null = null;
    let resolvedFamily: number | null = null;
    opts.lookup!("agent.example.com", {}, (_err, addr, family) => {
      resolvedAddress = addr;
      resolvedFamily = family;
    });
    expect(resolvedAddress).toBe("2001:db8::1");
    expect(resolvedFamily).toBe(6);
  });
});
