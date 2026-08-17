/**
 * Merge/deduplication helper for mDNS + subnet-scan discovery results.
 *
 * mDNS results arrive almost instantly and take precedence — when the same IP
 * is returned by both sources, the mDNS entry wins and the subnet entry is
 * suppressed.  mDNS entries are listed first in the output so they surface
 * at the top of the "Nearby Servers" card before the slower subnet probe
 * finishes.
 */

import type { DiscoveredServer } from './networkScan';

/**
 * Remove a server from the mDNS list by IP address.
 *
 * Called when the mDNS browser fires an `unresolved` event signalling that a
 * previously-advertised service has gone offline.  When the IP is not present
 * in `prev` the original array reference is returned unchanged so React skips
 * an unnecessary re-render.
 *
 * @param prev  Current mDNS list held in state.
 * @param ip    IP address of the server that has departed.
 * @returns     `{ list, wasPresent }` — `list` is the updated array (same
 *              reference when `ip` was not found); `wasPresent` is `true` when
 *              an entry was actually removed.
 */
export function removeMdnsServer(
  prev: DiscoveredServer[],
  ip: string,
): { list: DiscoveredServer[]; wasPresent: boolean } {
  const idx = prev.findIndex((s) => s.ip === ip);
  if (idx === -1) {
    return { list: prev, wasPresent: false };
  }
  const updated = prev.filter((s) => s.ip !== ip);
  return { list: updated, wasPresent: true };
}

/**
 * Merge two discovery result sets, deduplicating by IP address.
 *
 * - Entries in `mdnsResults` appear first (faster, higher-quality metadata).
 * - Entries in `subnetResults` are appended only when their IP is not already
 *   present in `mdnsResults`.
 *
 * @param mdnsResults   Servers found via mDNS (may be empty on Expo Go / web).
 * @param subnetResults Servers found via subnet probe (slower, always full /24).
 * @returns             Deduplicated list: mDNS entries first, subnet-only entries last.
 */
export function mergeDiscoveredServers(
  mdnsResults: DiscoveredServer[],
  subnetResults: DiscoveredServer[],
): DiscoveredServer[] {
  const mdnsIpSet = new Set(mdnsResults.map((s) => s.ip));
  const subnetOnly = subnetResults.filter((s) => !mdnsIpSet.has(s.ip));
  return [...mdnsResults, ...subnetOnly];
}

/**
 * Upsert an incoming mDNS server into an existing list.
 *
 * mDNS browsers can fire `resolved` events multiple times for the same IP
 * (e.g. when the agent restarts and re-advertises with updated metadata such
 * as a new management hostname).  A plain "skip if already seen" guard
 * silently discards those updates; this function applies them instead.
 *
 * Behaviour:
 * - If `incoming.ip` is not in `prev`, append it → `isNew: true`.
 * - If `incoming.ip` is already present and the entry is identical, return
 *   the original array reference unchanged → `isNew: false` (no re-render).
 * - If `incoming.ip` is already present but the metadata changed, replace
 *   the existing entry in-place → `isNew: false` (silent update, no haptic).
 *
 * @param prev     Current mDNS list held in state.
 * @param incoming Freshly resolved server from the mDNS browser callback.
 * @returns        `{ list, isNew }` — `list` is the updated array; `isNew`
 *                 is `true` only when the IP was not previously known (so the
 *                 caller can decide whether to trigger a haptic).
 */
export function upsertMdnsServer(
  prev: DiscoveredServer[],
  incoming: DiscoveredServer,
): { list: DiscoveredServer[]; isNew: boolean } {
  const idx = prev.findIndex((s) => s.ip === incoming.ip);

  // Brand-new IP — append.
  if (idx === -1) {
    return { list: [...prev, incoming], isNew: true };
  }

  // Already known — check whether any field changed.
  const existing = prev[idx];
  const unchanged =
    existing.displayName === incoming.displayName &&
    existing.management?.host === incoming.management?.host &&
    existing.management?.port === incoming.management?.port &&
    existing.management?.scheme === incoming.management?.scheme;

  if (unchanged) {
    // Return the original reference so React skips an unnecessary re-render.
    return { list: prev, isNew: false };
  }

  // Metadata changed — replace in-place and return a new array.
  const updated = [...prev];
  updated[idx] = incoming;
  return { list: updated, isNew: false };
}
