/**
 * Local-network server-agent discovery via subnet probe.
 *
 * Strategy:
 *  1. Confirm the device is connected via WiFi (not cellular / unknown / web).
 *  2. Read the device's WiFi IP; confirm it is a private IPv4 address.
 *  3. Derive the /24 subnet and fire parallel fetch probes to
 *     http://<ip>:<DISCOVERY_PORT>/healthz with a short AbortController timeout.
 *  4. Any host that replies with { agent: "synthetic-agent" } is yielded
 *     immediately so the UI can stream results as they arrive.
 *
 * Architecture note — why DISCOVERY_PORT (7778) and not the agent's main port:
 *   The server-agent binds its main port (7777) to 127.0.0.1 and is reached
 *   externally via NGINX/TLS.  A LAN probe to port 7777 always times out.
 *   Instead, the agent runs a separate, minimal HTTP server on DISCOVERY_PORT
 *   (default 7778, 0.0.0.0) that serves ONLY GET /healthz with no auth.
 *
 *   Critically, 7778 is the DISCOVERY port, never the MANAGEMENT port.
 *   The management connection (cloud API → agent) goes through NGINX/TLS on 443.
 *   If the agent is configured with DISCOVERY_MGMT_HOST/PORT/SCHEME env vars,
 *   the healthz response includes a `management` block; the mobile pre-fills
 *   the enrollment form from that.  Otherwise only the LAN IP is surfaced and
 *   the user provides the management details manually.
 *
 * Safety gates (all checked before any scan):
 *   - Device must be on WiFi (getNetworkStateAsync().type === WIFI + connected).
 *     Cellular and unknown states are rejected to prevent scanning carrier /24s.
 *   - Web platform is excluded; expo-network may return a public IP via ipify,
 *     and LAN HTTP probes from a browser context have different constraints.
 *   - The device's own IP must be in a private IPv4 range (RFC 1918).
 *     If it is a public address we abort rather than scan unrelated public hosts.
 *
 * Out of scope:
 *  - Subnets other than /24 (covers 99% of home/office networks).
 *  - mDNS/Bonjour (requires native modules; deferred to task #51).
 */

import { Platform } from 'react-native';
import * as Network from 'expo-network';

/** The discovery-only port bound to 0.0.0.0 on the agent host (never the management port). */
const DISCOVERY_PORT = 7778;
const PROBE_TIMEOUT_MS = 1000;
const BATCH_SIZE = 50; // concurrent fetches per batch to avoid socket exhaustion

/** Management endpoint config returned by the agent when DISCOVERY_MGMT_HOST is set. */
export interface ManagementEndpoint {
  /** The publicly reachable hostname the cloud API server uses (e.g. myserver.example.com). */
  host: string;
  /** Management port — typically 443 (NGINX/TLS). Never 7778 (discovery) or 7777 (agent loopback). */
  port: number;
  /** "https" or "http". */
  scheme: string;
}

export interface DiscoveredServer {
  /** LAN IP address where the discovery probe responded. */
  ip: string;
  /**
   * Management endpoint to use for enrollment — only present when the agent
   * is configured with DISCOVERY_MGMT_HOST.  When absent the user must supply
   * the correct public hostname manually; the raw LAN IP is not routable from
   * the cloud API server.
   */
  management?: ManagementEndpoint;
  /**
   * Human-readable server name from the mDNS advertisement (e.g. "Synthetic
   * Agent on my-server").  Only populated by the mDNS browser; absent for
   * servers discovered via the subnet probe.
   */
  displayName?: string;
}

/**
 * True if the string is an RFC 1918 private IPv4 address.
 *
 * Explicitly rejects:
 *   - Non-IPv4 strings (IPv6, hostnames, …)
 *   - 127.x.x.x loopback range (RFC 5735) — scanning loopback addresses is
 *     both pointless and potentially dangerous if the device itself runs the
 *     agent on a non-standard port.
 */
export function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split('.');
  if (octets.length !== 4) return false;
  // Reject leading zeros and any non-canonical decimal form (e.g. '010', '0x0a').
  // URL parsers (WHATWG) interpret leading-zero octets as octal, so '010.0.0.1'
  // would pass the range check as 10 but resolve to 8.0.0.1 in a fetch URL.
  if (octets.some((o) => !/^(0|[1-9]\d*)$/.test(o))) return false;
  const parts = octets.map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = parts;
  // Explicitly reject loopback (127.0.0.0/8) — not a routable private range.
  if (a === 127) return false;
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Returns true only when the device is actively on a WiFi interface.
 * Cellular, Ethernet (uncommon on mobile), unknown, and unavailable states
 * all return false to prevent scanning non-LAN or carrier subnets.
 * Always false on web (expo-network may return a public IP via ipify).
 */
export async function isWifiConnected(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const state = await Network.getNetworkStateAsync();
    return (
      state.isConnected === true &&
      state.type === Network.NetworkStateType.WIFI
    );
  } catch {
    return false;
  }
}

/**
 * Returns the device's local IPv4 address if it is on WiFi and the address
 * is a private RFC 1918 range.  Returns null otherwise (cellular, public IP,
 * web, or unavailable).  Callers should call isWifiConnected() first if they
 * need to distinguish "no WiFi" from "private IP check failed".
 */
export async function getLocalIp(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const ip = await Network.getIpAddressAsync();
    // Reject unset, unrouted, and the full 127.x.x.x loopback range (not just .1).
    if (!ip || ip === '0.0.0.0' || ip.startsWith('127.')) return null;
    if (!isPrivateIpv4(ip)) return null; // reject public/cellular addresses
    return ip;
  } catch {
    return null;
  }
}

/** Derive the /24 subnet prefix from an IP (e.g. "192.168.1.50" → "192.168.1"). */
function subnetPrefix(ip: string): string {
  return ip.split('.').slice(0, 3).join('.');
}

/**
 * Probe a single IP on the discovery port.
 * Returns a DiscoveredServer (with optional management metadata) if the host
 * runs a synthetic-agent, or null otherwise.
 */
export async function probeHost(
  ip: string,
  signal: AbortSignal,
): Promise<DiscoveredServer | null> {
  // Defense-in-depth: reject any non-private or loopback address before
  // issuing a network request, even if the caller bypasses scanSubnet's guards.
  if (!isPrivateIpv4(ip)) return null;
  // Always use the canonicalized decimal form in the URL so that an input like
  // "010.0.0.1" (which Number() reads as 10 but WHATWG URL parses as octal 8)
  // cannot slip through as a non-private address after the guard passes.
  const canonicalIp = ip.split('.').map(Number).join('.');
  try {
    const res = await fetch(`http://${canonicalIp}:${DISCOVERY_PORT}/healthz`, { signal });
    if (!res.ok) return null;
    const body = await res.json() as Record<string, unknown>;
    if (body?.agent !== 'synthetic-agent' || body?.status !== 'ok') return null;

    // Extract optional management block (present only when the agent is
    // configured with DISCOVERY_MGMT_HOST).
    const mgmt = body?.management as {
      host?: unknown;
      port?: unknown;
      scheme?: unknown;
    } | undefined;

    const management: ManagementEndpoint | undefined =
      typeof mgmt?.host === 'string' && mgmt.host.length > 0
        ? {
            host: mgmt.host,
            port: typeof mgmt.port === 'number' ? mgmt.port : 443,
            scheme: typeof mgmt.scheme === 'string' ? mgmt.scheme : 'https',
          }
        : undefined;

    return { ip, management };
  } catch {
    return null;
  }
}

export type ScanProgressCallback = (checked: number, total: number) => void;

/**
 * Scan the local /24 subnet for server-agent instances.
 *
 * Prerequisites (callers must verify before calling):
 *   - Device is on WiFi (isWifiConnected() === true)
 *   - Device IP is a private address (getLocalIp() !== null)
 *
 * @param onProgress  Called after each batch completes with (checked, total).
 * @param onFound     Called immediately when a server is discovered.
 * @param cancelRef   A per-scan token object; set `.cancelled = true` to stop.
 *                    Callers must hold the same object for the scan's lifetime.
 * @returns           Array of all discovered servers.
 */
export async function scanSubnet(
  onProgress: ScanProgressCallback,
  onFound: (server: DiscoveredServer) => void,
  cancelRef: { cancelled: boolean },
): Promise<DiscoveredServer[]> {
  const localIp = await getLocalIp();
  if (!localIp) return [];

  const prefix = subnetPrefix(localIp);
  // Generate .1–.254, skip own IP
  const targets: string[] = [];
  for (let i = 1; i <= 254; i++) {
    const ip = `${prefix}.${i}`;
    if (ip !== localIp) targets.push(ip);
  }

  const total = targets.length;
  let checked = 0;
  const found: DiscoveredServer[] = [];

  // Process in batches to avoid saturating the device's socket pool
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    if (cancelRef.cancelled) break;

    const batch = targets.slice(i, i + BATCH_SIZE);
    const controllers = batch.map(() => new AbortController());

    // Abort each controller after PROBE_TIMEOUT_MS
    const timers = controllers.map((ctrl) =>
      setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS),
    );

    await Promise.all(
      batch.map(async (ip, j) => {
        if (cancelRef.cancelled) return;
        const server = await probeHost(ip, controllers[j].signal);
        clearTimeout(timers[j]);
        if (server && !cancelRef.cancelled) {
          found.push(server);
          onFound(server);
        }
        checked++;
      }),
    );

    onProgress(Math.min(checked, total), total);
  }

  return found;
}
