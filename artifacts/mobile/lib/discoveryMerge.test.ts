/**
 * Unit tests for the mDNS + subnet-scan merge/deduplication helper.
 *
 * Covers:
 *  1. Deduplication — same IP from both sources appears exactly once (mDNS wins)
 *  2. Ordering     — mDNS entries always precede subnet-only entries
 *  3. No overlap   — disjoint sets are concatenated without mutation
 *  4. Empty inputs — any combination of empty arrays is handled gracefully
 *  5. Metadata     — when the same IP arrives via both sources, mDNS metadata
 *                    is preserved (not the subnet-scan metadata)
 */

import { describe, it, expect } from 'vitest';
import { mergeDiscoveredServers } from './discoveryMerge';
import type { DiscoveredServer } from './networkScan';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const serverA: DiscoveredServer = {
  ip: '192.168.1.10',
  management: { host: 'a.example.com', port: 443, scheme: 'https' },
};

const serverB: DiscoveredServer = {
  ip: '192.168.1.20',
  management: { host: 'b.example.com', port: 443, scheme: 'https' },
};

const serverC: DiscoveredServer = {
  ip: '192.168.1.30',
};

/** Same IP as serverA, but from subnet scan — no management metadata. */
const serverA_subnet: DiscoveredServer = {
  ip: '192.168.1.10',
};

/** Same IP as serverB, from subnet scan with different management metadata. */
const serverB_subnet: DiscoveredServer = {
  ip: '192.168.1.20',
  management: { host: 'b-subnet.example.com', port: 80, scheme: 'http' },
};

// ---------------------------------------------------------------------------
// 1. Deduplication — same IP from both sources appears exactly once
// ---------------------------------------------------------------------------

describe('deduplication by IP', () => {
  it('shows a server exactly once when mDNS and subnet scan find the same IP', () => {
    const result = mergeDiscoveredServers([serverA], [serverA_subnet]);

    const matchingIps = result.filter((s) => s.ip === serverA.ip);
    expect(matchingIps).toHaveLength(1);
    expect(result).toHaveLength(1);
  });

  it('shows each IP exactly once when all three sources overlap', () => {
    const result = mergeDiscoveredServers(
      [serverA, serverB],
      [serverA_subnet, serverB_subnet, serverC],
    );

    const ips = result.map((s) => s.ip);
    const uniqueIps = new Set(ips);
    expect(uniqueIps.size).toBe(ips.length); // no duplicates
    expect(result).toHaveLength(3); // A, B, C — each once
  });

  it('handles multiple duplicate IPs in the subnet results', () => {
    const subnet = [serverA_subnet, serverA_subnet, serverB_subnet];
    const result = mergeDiscoveredServers([serverA, serverB], subnet);

    expect(result).toHaveLength(2);
    expect(result.map((s) => s.ip)).toEqual([serverA.ip, serverB.ip]);
  });
});

// ---------------------------------------------------------------------------
// 2. Ordering — mDNS entries precede subnet-only entries
// ---------------------------------------------------------------------------

describe('ordering', () => {
  it('lists mDNS entries before subnet-only entries', () => {
    const result = mergeDiscoveredServers([serverA], [serverC]);

    expect(result[0].ip).toBe(serverA.ip); // mDNS first
    expect(result[1].ip).toBe(serverC.ip); // subnet-only second
  });

  it('preserves relative order within the mDNS group', () => {
    const result = mergeDiscoveredServers([serverA, serverB], [serverC]);

    expect(result[0].ip).toBe(serverA.ip);
    expect(result[1].ip).toBe(serverB.ip);
    expect(result[2].ip).toBe(serverC.ip);
  });

  it('preserves relative order within the subnet-only group', () => {
    const result = mergeDiscoveredServers([], [serverA, serverB, serverC]);

    expect(result.map((s) => s.ip)).toEqual([serverA.ip, serverB.ip, serverC.ip]);
  });

  it('places a subnet entry after all mDNS entries even when found first', () => {
    // Simulate: subnet scan finds serverC before mDNS finds serverA
    const result = mergeDiscoveredServers([serverA], [serverC, serverB_subnet]);

    // serverA (mDNS) must be index 0; serverC and serverB (subnet-only) follow
    expect(result[0].ip).toBe(serverA.ip);
    expect(result.slice(1).map((s) => s.ip)).toContain(serverC.ip);
    expect(result.slice(1).map((s) => s.ip)).toContain(serverB_subnet.ip);
  });
});

// ---------------------------------------------------------------------------
// 3. No overlap — disjoint sets are simply concatenated
// ---------------------------------------------------------------------------

describe('disjoint result sets', () => {
  it('returns all entries when there is no IP overlap', () => {
    const result = mergeDiscoveredServers([serverA], [serverB, serverC]);

    expect(result).toHaveLength(3);
    expect(result.map((s) => s.ip)).toEqual([serverA.ip, serverB.ip, serverC.ip]);
  });
});

// ---------------------------------------------------------------------------
// 4. Empty inputs
// ---------------------------------------------------------------------------

describe('empty inputs', () => {
  it('returns an empty array when both inputs are empty', () => {
    expect(mergeDiscoveredServers([], [])).toEqual([]);
  });

  it('returns only subnet entries when mDNS finds nothing', () => {
    const result = mergeDiscoveredServers([], [serverA, serverB]);
    expect(result).toEqual([serverA, serverB]);
  });

  it('returns only mDNS entries when subnet scan finds nothing', () => {
    const result = mergeDiscoveredServers([serverA, serverB], []);
    expect(result).toEqual([serverA, serverB]);
  });
});

// ---------------------------------------------------------------------------
// 5. Metadata fidelity — mDNS entry wins when the same IP appears in both
// ---------------------------------------------------------------------------

describe('metadata precedence', () => {
  it('keeps the mDNS management metadata when the subnet scan finds the same IP', () => {
    const result = mergeDiscoveredServers([serverA], [serverA_subnet]);

    expect(result).toHaveLength(1);
    expect(result[0].management?.host).toBe('a.example.com');
    expect(result[0].management?.port).toBe(443);
    expect(result[0].management?.scheme).toBe('https');
  });

  it('does not overwrite mDNS metadata with subnet metadata for the same IP', () => {
    // serverB has mDNS management; serverB_subnet has different management
    const result = mergeDiscoveredServers([serverB], [serverB_subnet]);

    expect(result).toHaveLength(1);
    expect(result[0].management?.host).toBe('b.example.com'); // mDNS wins
  });

  it('preserves management metadata from subnet when mDNS found a different IP', () => {
    // serverA via mDNS, serverB only via subnet — subnet metadata must be kept
    const result = mergeDiscoveredServers([serverA], [serverB_subnet]);

    const bEntry = result.find((s) => s.ip === serverB.ip);
    expect(bEntry).toBeDefined();
    expect(bEntry?.management?.host).toBe('b-subnet.example.com');
  });
});
