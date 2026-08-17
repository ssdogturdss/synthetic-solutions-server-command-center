/**
 * mDNS/Bonjour discovery for synthetic-agent instances on the local network.
 *
 * Uses react-native-zeroconf to browse for `_synthetic-agent._tcp.local.`
 * services.  The agent advertises itself on startup using the bonjour-service
 * npm package and optionally includes management metadata in TXT records:
 *   mgmt_host   — public hostname the cloud API server uses to reach NGINX
 *   mgmt_port   — management port (default 443)
 *   mgmt_scheme — "https" or "http"
 *
 * This module loads the native module lazily so the app degrades gracefully
 * when running in Expo Go (which lacks the compiled native module).  In that
 * case startMdnsDiscovery returns immediately without emitting any servers —
 * the subnet-probe fallback in networkScan.ts takes over.
 *
 * iOS notes:
 *   NSBonjourServices must list "_synthetic-agent._tcp" in Info.plist (already
 *   added to app.json) or iOS 14+ silently drops the browse request.
 */

import { Platform } from 'react-native';
import type { DiscoveredServer } from './networkScan';
import { isPrivateIpv4 } from './networkScan';

export type MdnsFoundCallback = (server: DiscoveredServer) => void;
/**
 * Called when the mDNS browser signals that a previously-advertised service
 * has gone offline.  The argument is the IP address of the departed server.
 */
export type MdnsLostCallback = (ip: string) => void;
/** Call the returned function to stop the browser and release resources. */
export type MdnsCleanup = () => void;

/**
 * Start browsing for `_synthetic-agent._tcp.local.` services.
 *
 * @param onFound  Called once per discovered service (may fire multiple times
 *                 if the same host re-advertises — callers should deduplicate).
 * @param onLost   Optional. Called when the mDNS browser signals a service has
 *                 departed (e.g. the server shut down).  Receives the IP that
 *                 was previously reported via `onFound`.
 * @returns        A cleanup function; call it when the component unmounts or
 *                 the user navigates away.
 */
/**
 * Build the `resolved` and `unresolved` event handlers for a Zeroconf browser.
 *
 * Extracted so the event logic can be unit-tested without a native module.
 * Not part of the public API — use `startMdnsDiscovery` instead.
 *
 * @internal
 */
export function _buildMdnsHandlers(
  onFound: MdnsFoundCallback,
  onLost?: MdnsLostCallback,
): {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onResolved: (service: any) => void;
  /**
   * Handler for the Zeroconf `remove` event (react-native-zeroconf@0.14.x).
   * The library emits this event with a plain service-name string when
   * `RNZeroconfRemove` fires on the native side.
   */
  onRemoved: (name: string) => void;
} {
  // Track service name → IP so the `remove` event (which only carries the
  // service name string) can look up the IP to pass to `onLost`.
  const nameToIp = new Map<string, string>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function onResolved(service: any): void {
    // service shape: { name, fullName, host, port, addresses: string[], txt: Record<string, string> }
    const ip: string | undefined = service?.addresses?.[0];
    if (!ip) return;

    // Defense-in-depth: a spoofed or misconfigured mDNS packet could advertise
    // a public or loopback IP.  Reject anything that is not a private RFC 1918
    // address before calling onFound or recording the name→IP mapping, so that
    // the mDNS path cannot bypass the scanner's private-network guard.
    if (!isPrivateIpv4(ip)) return;

    // Record the mapping so we can resolve the IP on departure.
    if (service?.name) {
      nameToIp.set(String(service.name), ip);
    }

    const txt: Record<string, string> = service?.txt ?? {};
    const mgmtHost: string | undefined = txt['mgmt_host'];

    const discovered: DiscoveredServer = {
      ip,
      ...(mgmtHost && mgmtHost.length > 0
        ? {
            management: {
              host: mgmtHost,
              port: parseInt(txt['mgmt_port'] ?? '443', 10) || 443,
              scheme: txt['mgmt_scheme'] === 'http' ? 'http' : 'https',
            },
          }
        : {}),
      // service.name is the human-readable name from the bonjour advertisement
      // (e.g. "Synthetic Agent on my-server" or a custom MDNS_NAME value).
      ...(service?.name ? { displayName: String(service.name) } : {}),
    };

    onFound(discovered);
  }

  function onRemoved(name: string): void {
    // react-native-zeroconf@0.14.x emits the `remove` event with a plain
    // service-name string (not an object) when `RNZeroconfRemove` fires on
    // the native side — the agent has gone offline or left the network.
    if (!onLost) return;
    if (!name) return;
    const ip = nameToIp.get(name);
    if (ip) {
      nameToIp.delete(name);
      onLost(ip);
    }
  }

  return { onResolved, onRemoved };
}

export function startMdnsDiscovery(
  onFound: MdnsFoundCallback,
  onLost?: MdnsLostCallback,
): MdnsCleanup {
  // mDNS requires a native development build; not available on web or Expo Go.
  if (Platform.OS === 'web') return noop;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let zeroconf: any;
  try {
    // Dynamic require so bundlers don't hard-error on Expo Go where the native
    // module is absent.  If the NativeModule is undefined the require succeeds
    // but instantiation throws, which we also catch below.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ZeroconfClass = require('react-native-zeroconf').default;
    zeroconf = new ZeroconfClass();
  } catch {
    // Native module not compiled — running in Expo Go.  Subnet scan takes over.
    return noop;
  }

  // Guard: if the underlying NativeModule is null (Expo Go ships without it),
  // the Zeroconf instance is constructed but calling .scan() will throw.
  // Check for a telltale method to detect this before we error at runtime.
  if (typeof zeroconf?.scan !== 'function') {
    return noop;
  }

  const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

  zeroconf.on('resolved', onResolved);
  // react-native-zeroconf@0.14.x emits 'remove' (not 'unresolved') with a
  // plain service-name string when the native RNZeroconfRemove event fires.
  zeroconf.on('remove', onRemoved);
  zeroconf.on('error', (err: Error) => {
    // Non-fatal: log but don't bubble — subnet scan is the fallback.
    console.warn('[mDNS] browse error:', err?.message ?? err);
  });

  try {
    // Scan for _synthetic-agent._tcp.local.
    zeroconf.scan('synthetic-agent', 'tcp', 'local.');
  } catch (err) {
    // Scan can throw synchronously on some Android versions.
    console.warn('[mDNS] scan() threw:', err);
    return noop;
  }

  return () => {
    try {
      zeroconf.stop();
      zeroconf.removeDeviceListeners();
    } catch {
      // Ignore cleanup errors — component is already unmounting.
    }
  };
}

function noop() {/* no-op cleanup for unsupported platforms */}
