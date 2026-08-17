/**
 * Proxy requests from the API server to the Synthetic Solutions server agent.
 * The agent runs behind NGINX/TLS on the enrolled Ubuntu server.
 *
 * ── Transport security ────────────────────────────────────────────────────────
 *  "https" scheme (production default): Uses Node's https.request with a custom
 *  lookup function so that:
 *    - The URL / TLS SNI / certificate verification use the configured hostname.
 *    - The TCP socket connects to the SSRF-validated resolved IP (not DNS).
 *  This prevents both DNS rebinding (socket is pinned to the validated IP) and
 *  TLS misconfiguration (hostname appears in SNI so normal NGINX certs work).
 *
 *  "http" scheme: Accepted only when NODE_ENV=development.  Because the SSRF
 *  filter blocks all private/loopback addresses, an http agent on a public IP
 *  would send bearer tokens in cleartext across the internet, so http is never
 *  allowed in production.
 *
 * ── SSRF protection (DNS-resolving) ─────────────────────────────────────────
 *  - Resolve the configured hostname before connecting; check EVERY returned IP.
 *  - Block loopback (127/8, ::1), link-local/metadata (169.254/16), CGNAT
 *    (100.64/10), RFC 1918 private (10/8, 172.16/12, 192.168/16), unroutable
 *    (0/8), reserved (240/4), IPv6 unspecified (::).
 *  - Full IPv6 fe80::/10 link-local (fe80–febf): /^fe[89ab][0-9a-f]:/i
 *  - IPv6 ULA fc00::/7 (fc00–fdff): /^f[cd][0-9a-f]{2}:/i
 *  - IPv6 multicast ff00::/8: /^ff[0-9a-f]{2}:/i
 *  - IPv4-mapped in hex form (::ffff:7f00:1) decoded and re-checked.
 *  - AWS IPv6 metadata fd00:ec2::/120 blocked.
 *  - Private RFC 1918 ranges blocked: any authenticated user can register a
 *    server pointing to any host; allowing private ranges turns this proxy
 *    into a tool for scanning internal infrastructure.
 */

import https from "https";
import http from "http";
import type { ClientRequest, IncomingMessage } from "http";
import net from "net";
import dns from "dns/promises";
import { db, serversTable } from "@workspace/db";
import { decryptToken } from "./token-crypto.js";
import { eq, and } from "drizzle-orm";

// ─── Error type ───────────────────────────────────────────────────────────────

export class AgentError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    options?: { cause?: string },
  ) {
    super(message, options);
    this.name = "AgentError";
  }
}

// ─── IP validation ────────────────────────────────────────────────────────────

interface BlockResult {
  blocked: boolean;
  reason?: string;
}

function checkIpv4(ip: string): BlockResult {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => isNaN(p))) return { blocked: false };
  const [a, b] = parts as [number, number, number, number];

  if (a === 0) return { blocked: true, reason: "Unroutable address (0.0.0.0/8)" };
  if (a === 10) return { blocked: true, reason: "RFC 1918 private range (10/8)" };
  if (a === 100 && (b & 0xc0) === 64)
    return { blocked: true, reason: "CGNAT shared address space (100.64/10)" };
  if (a === 127) return { blocked: true, reason: "Loopback (127/8)" };
  if (a === 169 && b === 254) return { blocked: true, reason: "Link-local / cloud metadata (169.254/16)" };
  if (a === 172 && b >= 16 && b <= 31)
    return { blocked: true, reason: "RFC 1918 private range (172.16/12)" };
  if (a === 192 && b === 168) return { blocked: true, reason: "RFC 1918 private range (192.168/16)" };
  if (a >= 240) return { blocked: true, reason: "Reserved address (240/4)" };
  return { blocked: false };
}

function checkIpv6(ip: string): BlockResult {
  // Loopback ::1
  if (ip === "::1") return { blocked: true, reason: "IPv6 loopback (::1)" };
  // Unspecified ::
  if (ip === "::") return { blocked: true, reason: "IPv6 unspecified (::)" };

  const lower = ip.toLowerCase();

  // fe80::/10 link-local — fe80 through febf
  if (/^fe[89ab][0-9a-f]:/i.test(lower))
    return { blocked: true, reason: "IPv6 link-local (fe80::/10)" };

  // fc00::/7 ULA — fc00 through fdff
  if (/^f[cd][0-9a-f]{2}:/i.test(lower))
    return { blocked: true, reason: "IPv6 unique local address (fc00::/7)" };

  // ff00::/8 multicast
  if (/^ff[0-9a-f]{2}:/i.test(lower))
    return { blocked: true, reason: "IPv6 multicast (ff00::/8)" };

  // AWS IPv6 metadata fd00:ec2::
  if (lower.startsWith("fd00:ec2:"))
    return { blocked: true, reason: "AWS IPv6 metadata (fd00:ec2::/120)" };

  // IPv4-mapped: ::ffff:0:0/96 — both dot-decimal and hex-word forms
  // Dot-decimal form: ::ffff:w.x.y.z
  const dotDecMatch = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotDecMatch) {
    const check = checkIpv4(dotDecMatch[1]!);
    if (check.blocked) return { blocked: true, reason: `IPv4-mapped: ${check.reason}` };
  }
  // Hex-word form: ::ffff:xxxx:xxxx
  const hexMatch = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1]!, 16);
    const lo = parseInt(hexMatch[2]!, 16);
    const synthetic = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return checkIpv4(synthetic);
  }

  return { blocked: false };
}

/** Resolve hostname → IPs and return the first safe address.
 *  Throws AgentError if the hostname resolves to a blocked address or cannot
 *  be resolved. */
async function resolveAndValidate(host: string): Promise<string> {
  // If host is already a bare IP, validate directly without DNS
  if (net.isIPv4(host)) {
    const check = checkIpv4(host);
    if (check.blocked) throw new AgentError(403, `Agent host rejected: ${check.reason}`);
    return host;
  }
  if (net.isIPv6(host) || (host.startsWith("[") && host.endsWith("]"))) {
    const bare = host.replace(/^\[|\]$/g, "");
    const check = checkIpv6(bare);
    if (check.blocked) throw new AgentError(403, `Agent host rejected: ${check.reason}`);
    return bare;
  }

  // Resolve via DNS — check ALL returned addresses to prevent partial bypass
  const v4Addresses = await dns.resolve4(host).catch(() => [] as string[]);
  const v6Addresses = await dns.resolve6(host).catch(() => [] as string[]);
  const addresses = [...v4Addresses, ...v6Addresses];

  if (!addresses.length) {
    throw new AgentError(502, `Cannot resolve agent hostname: ${host}`);
  }

  for (const ip of addresses) {
    const check = net.isIPv6(ip) ? checkIpv6(ip) : checkIpv4(ip);
    if (check.blocked) {
      throw new AgentError(
        403,
        `Agent hostname "${host}" resolves to a blocked address (${ip}): ${check.reason}`,
      );
    }
  }

  // Return first IPv4 if available (more URL-compatible), otherwise first IPv6
  return v4Addresses[0] ?? v6Addresses[0];
}

// ─── Server lookup ────────────────────────────────────────────────────────────

export interface OwnedServer {
  id: number;
  name: string;
  host: string;
  resolvedIp: string; // SSRF-validated & resolved — used for socket pinning
  port: number;
  scheme: string;     // transport scheme ("https" required in production)
  agentToken: string | null;
  [k: string]: unknown;
}

/** Fetch the server record, verify the authenticated user owns it, resolve the
 *  agent hostname, validate against blocked IP ranges, and decrypt the stored token. */
export async function getOwnedServer(serverId: number, ownerId: number): Promise<OwnedServer> {
  const [server] = await db
    .select()
    .from(serversTable)
    .where(and(eq(serversTable.id, serverId), eq(serversTable.ownerId, ownerId)))
    .limit(1);

  if (!server) throw new AgentError(404, "Server not found");
  if (server.status !== "ONLINE") {
    throw new AgentError(503, "Server agent is offline");
  }
  if (!server.agentToken) {
    throw new AgentError(
      503,
      "Server must be re-enrolled to enable API proxy (run the agent enroll command again)",
    );
  }

  // Decrypt the stored agent token (encrypted with AES-256-GCM at enrollment time).
  // Tokens written before encryption was introduced are stored as plain hex and will
  // trigger a decryption error — those servers must re-enroll.
  let plaintextToken: string;
  try {
    plaintextToken = decryptToken(server.agentToken);
  } catch {
    throw new AgentError(
      503,
      "Agent token decryption failed — the server must re-enroll (run the agent enroll command again)",
    );
  }

  const resolvedIp = await resolveAndValidate(server.host);

  return { ...server, agentToken: plaintextToken, resolvedIp };
}

// ─── Low-level request ────────────────────────────────────────────────────────

/**
 * Make an HTTP(S) request to the agent using Node's https/http module.
 *
 * Security design for HTTPS (production):
 *  - `options.hostname` is the ORIGINAL server hostname — this drives TLS SNI
 *    and certificate verification, so a normal NGINX/Let's-Encrypt cert works.
 *  - `options.lookup` returns the pre-validated `resolvedIp` for the socket,
 *    preventing DNS rebinding (the socket goes to the IP we already checked,
 *    not to whatever DNS returns at connection time).
 *
 * For HTTP (development only, NODE_ENV=development):
 *  - The same lookup override applies for consistency.
 *  - Rejected in production because bearer tokens must never travel in cleartext.
 */
async function requestToAgent(
  server: { host: string; resolvedIp: string; port: number; scheme: string; agentToken: string | null },
  agentPath: string,
  method: string,
  body?: unknown,
  timeoutMs?: number,
): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> {
  const safeScheme = (server.scheme ?? "https").toLowerCase();

  if (safeScheme !== "https" && safeScheme !== "http") {
    throw new AgentError(500, `Invalid agent scheme: ${server.scheme}`);
  }
  if (safeScheme === "http" && process.env["NODE_ENV"] !== "development") {
    throw new AgentError(
      500,
      "Agent proxy requires HTTPS in production — re-enroll the server with an HTTPS endpoint",
    );
  }

  const family: 4 | 6 = net.isIPv6(server.resolvedIp) ? 6 : 4;
  const bodyStr =
    body !== undefined && method !== "GET" ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
    const options: https.RequestOptions = {
      // TLS SNI and certificate validation use the configured hostname.
      hostname: server.host,
      port: server.port,
      path: agentPath,
      method,
      headers: {
        "X-Agent-Token": server.agentToken ?? "",
        "Content-Type": "application/json",
        ...(bodyStr ? { "Content-Length": Buffer.byteLength(bodyStr) } : {}),
      },
      timeout: timeoutMs ?? 15_000,
      // DNS pinning: the socket connects to the SSRF-validated IP.
      // This is Node's standard mechanism for providing a pre-resolved address
      // while preserving the hostname for TLS.
      lookup: (
        _hostname: string,
        _opts: { family?: number; hints?: number; all?: boolean },
        callback: (err: Error | null, address: string, family: number) => void,
      ) => {
        callback(null, server.resolvedIp, family);
      },
    };

    const transport: typeof https = safeScheme === "https" ? https : (http as unknown as typeof https);
    const req: ClientRequest = transport.request(options, (res: IncomingMessage) => {
      let data = "";
      res.on("data", (chunk: Buffer) => { data += chunk.toString(); });
      res.on("end", () => {
        const status = res.statusCode ?? 500;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          json: () => {
            try { return Promise.resolve(JSON.parse(data) as unknown); }
            catch { return Promise.resolve({} as unknown); }
          },
        });
      });
      res.on("error", reject);
    });

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("Agent request timed out"));
    });

    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

/** Low-level fetch to the agent. Caller must have already validated the server
 *  via `getOwnedServer`. Uses DNS-pinning to prevent rebinding; TLS uses the
 *  original hostname for SNI and certificate verification. */
export async function fetchAgent(
  server: OwnedServer | { host: string; resolvedIp: string; port: number; scheme: string; agentToken: string | null },
  agentPath: string,
  method = "GET",
  body?: unknown,
  timeoutMs?: number,
) {
  try {
    return await requestToAgent(server, agentPath, method, body, timeoutMs);
  } catch (err) {
    if (err instanceof AgentError) throw err;
    throw new AgentError(
      502,
      `Cannot reach agent at ${server.host}:${server.port} — is the agent running?`,
      { cause: String(err) },
    );
  }
}

// ─── Higher-level proxy ───────────────────────────────────────────────────────

export interface AgentProxyResult<T = unknown> {
  data: T;
  status: number;
}

/** Proxy a single request to the agent and return the parsed JSON response. */
export async function proxyAgent<T = unknown>(
  _req: unknown, // Express or Fetch Request — not used; kept for API symmetry
  serverId: number,
  ownerId: number,
  agentPath: string,
  method = "GET",
  body?: unknown,
): Promise<AgentProxyResult<T>> {
  const server = await getOwnedServer(serverId, ownerId);
  const res = await fetchAgent(server, agentPath, method, body);

  let data: T;
  try {
    data = await res.json() as T;
  } catch {
    data = {} as T;
  }

  return { data, status: res.status };
}

/**
 * Retrieve a server record for use in job workers (no ownership check —
 * the job was enqueued by an authenticated user; the server ID comes from
 * our own database, not from user input at call time).
 *
 * Performs SSRF protection (DNS resolution + private-range block) just like
 * `getOwnedServer`, so the agent connection is equally safe.
 */
export async function getServerForJob(serverId: number): Promise<OwnedServer> {
  const [server] = await db
    .select()
    .from(serversTable)
    .where(eq(serversTable.id, serverId))
    .limit(1);

  if (!server) {
    throw new AgentError(404, `Server ${serverId} not found`);
  }

  let plaintextToken: string | null = null;
  if (server.agentToken) {
    try {
      plaintextToken = decryptToken(server.agentToken);
    } catch {
      throw new AgentError(
        503,
        "Agent token decryption failed — the server must re-enroll",
      );
    }
  }

  const resolvedIp = await resolveAndValidate(server.host);

  return {
    id: server.id,
    name: server.name,
    host: server.host,
    port: server.port,
    scheme: (server.scheme ?? "https") as "https" | "http",
    agentToken: plaintextToken,
    resolvedIp,
    ownerId: server.ownerId,
  };
}

/** Send an appropriate HTTP response when the agent returns an error. */
export function sendAgentError(
  res: import("express").Response,
  err: unknown,
): void {
  if (err instanceof AgentError) {
    res.status(err.status).json({ error: err.message });
  } else {
    res.status(502).json({ error: "Agent communication error" });
  }
}

// ─── WebSocket proxy ──────────────────────────────────────────────────────────

/**
 * Open an authenticated WebSocket connection to the agent's terminal endpoint.
 *
 * Applies the same SSRF and scheme protections as `fetchAgent`:
 *  - Socket is pinned to the pre-validated `resolvedIp` (DNS rebinding prevention).
 *  - Hostname is used for TLS SNI / certificate verification.
 *  - `http` scheme rejected in production.
 */
export async function connectAgentWs(
  server: OwnedServer,
): Promise<import("ws").WebSocket> {
  const { WebSocket } = await import("ws");

  const safeScheme = (server.scheme ?? "https").toLowerCase();

  if (safeScheme !== "https" && safeScheme !== "http") {
    throw new AgentError(500, `Invalid agent scheme: ${server.scheme}`);
  }
  if (safeScheme === "http" && process.env["NODE_ENV"] !== "development") {
    throw new AgentError(
      500,
      "Agent WebSocket requires HTTPS in production — re-enroll the server with an HTTPS endpoint",
    );
  }

  const wsProto = safeScheme === "https" ? "wss" : "ws";
  const url = `${wsProto}://${server.host}:${server.port}/terminal`;

  const resolvedIp = server.resolvedIp;
  const family: 4 | 6 = net.isIPv6(resolvedIp) ? 6 : 4;

  return new Promise<import("ws").WebSocket>((resolve, reject) => {
    const wsOptions = {
      headers: { "x-agent-token": server.agentToken ?? "" },
      // Pin socket to the SSRF-validated IP; hostname still used for TLS SNI.
      lookup: (
        _hostname: string,
        _opts: unknown,
        callback: (err: Error | null, addresses: Array<{ address: string; family: number }>) => void,
      ) => {
        callback(null, [{ address: resolvedIp, family }]);
      },
      handshakeTimeout: 10_000,
    };
    const ws = new WebSocket(url, wsOptions as unknown as import("ws").ClientOptions);

    ws.once("open", () => resolve(ws));
    ws.once("error", (err) => reject(new AgentError(502, `Cannot connect to agent terminal: ${err.message}`)));
  });
}
