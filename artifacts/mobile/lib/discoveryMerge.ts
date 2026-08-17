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
