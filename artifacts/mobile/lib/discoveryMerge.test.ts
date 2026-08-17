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
 *  6. upsertMdnsServer — re-advertisement updates metadata instead of being dropped
 */

import { describe, it, expect } from 'vitest';
import { mergeDiscoveredServers, upsertMdnsServer, removeMdnsServer } from './discoveryMerge';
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

// ---------------------------------------------------------------------------
// 6. upsertMdnsServer — re-advertisement updates stored metadata
// ---------------------------------------------------------------------------

describe('upsertMdnsServer', () => {
  // ── 6a. New IP ──────────────────────────────────────────────────────────

  it('appends a brand-new IP to an empty list', () => {
    const { list, isNew } = upsertMdnsServer([], serverA);

    expect(list).toHaveLength(1);
    expect(list[0]).toBe(serverA);
    expect(isNew).toBe(true);
  });

  it('appends a brand-new IP to a non-empty list', () => {
    const { list, isNew } = upsertMdnsServer([serverA], serverB);

    expect(list).toHaveLength(2);
    expect(list[1]).toBe(serverB);
    expect(isNew).toBe(true);
  });

  // ── 6b. Re-advertisement with updated metadata ───────────────────────────

  it('updates the management host when the same IP re-advertises with a new host', () => {
    const updated: DiscoveredServer = {
      ip: serverA.ip,
      management: { host: 'a-new.example.com', port: 443, scheme: 'https' },
    };

    const { list, isNew } = upsertMdnsServer([serverA], updated);

    expect(list).toHaveLength(1);
    expect(list[0].management?.host).toBe('a-new.example.com');
    expect(isNew).toBe(false);
  });

  it('updates the management port when the same IP re-advertises with a new port', () => {
    const updated: DiscoveredServer = {
      ip: serverA.ip,
      management: { host: 'a.example.com', port: 8443, scheme: 'https' },
    };

    const { list, isNew } = upsertMdnsServer([serverA], updated);

    expect(list[0].management?.port).toBe(8443);
    expect(isNew).toBe(false);
  });

  it('updates the management scheme when the same IP re-advertises with a new scheme', () => {
    const updated: DiscoveredServer = {
      ip: serverA.ip,
      management: { host: 'a.example.com', port: 443, scheme: 'http' },
    };

    const { list, isNew } = upsertMdnsServer([serverA], updated);

    expect(list[0].management?.scheme).toBe('http');
    expect(isNew).toBe(false);
  });

  it('updates the displayName when the same IP re-advertises with a new name', () => {
    const initial: DiscoveredServer = { ip: '192.168.1.10', displayName: 'Old Name' };
    const updated: DiscoveredServer = { ip: '192.168.1.10', displayName: 'New Name' };

    const { list, isNew } = upsertMdnsServer([initial], updated);

    expect(list[0].displayName).toBe('New Name');
    expect(isNew).toBe(false);
  });

  it('replaces only the re-advertised entry and leaves others untouched', () => {
    const updated: DiscoveredServer = {
      ip: serverA.ip,
      management: { host: 'a-new.example.com', port: 443, scheme: 'https' },
    };

    const { list } = upsertMdnsServer([serverA, serverB], updated);

    expect(list).toHaveLength(2);
    expect(list[0].management?.host).toBe('a-new.example.com'); // updated
    expect(list[1]).toBe(serverB);                               // untouched
  });

  // ── 6c. Identical re-advertisement — no unnecessary re-render ───────────

  it('returns the original array reference when the re-advertisement is identical', () => {
    const prev = [serverA];
    const { list, isNew } = upsertMdnsServer(prev, { ...serverA });

    // Same reference → React can bail out of re-rendering.
    expect(list).toBe(prev);
    expect(isNew).toBe(false);
  });

  // ── 6d. UI projection — mergeDiscoveredServers reflects updated mDNS state ──

  it('reflects a fresh management endpoint in the merged list shown to the UI', () => {
    const updatedA: DiscoveredServer = {
      ip: serverA.ip,
      management: { host: 'a-refreshed.example.com', port: 9443, scheme: 'https' },
    };

    // Simulate: mDNS state is upserted first, then merged with subnet results.
    const { list: mdnsState } = upsertMdnsServer([serverA], updatedA);
    const merged = mergeDiscoveredServers(mdnsState, [serverA_subnet, serverC]);

    // The merged list must show the refreshed endpoint, not the stale one.
    const entry = merged.find((s) => s.ip === serverA.ip);
    expect(entry?.management?.host).toBe('a-refreshed.example.com');
    expect(entry?.management?.port).toBe(9443);

    // Subnet entry for the same IP must still be suppressed.
    expect(merged.filter((s) => s.ip === serverA.ip)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 7. removeMdnsServer — entry is removed when mDNS signals departure
// ---------------------------------------------------------------------------

describe('removeMdnsServer', () => {
  // ── 7a. Basic removal ────────────────────────────────────────────────────

  it('removes the matching IP from a single-entry list', () => {
    const { list, wasPresent } = removeMdnsServer([serverA], serverA.ip);

    expect(list).toHaveLength(0);
    expect(wasPresent).toBe(true);
  });

  it('removes only the matching IP and leaves other entries untouched', () => {
    const { list, wasPresent } = removeMdnsServer([serverA, serverB, serverC], serverA.ip);

    expect(list).toHaveLength(2);
    expect(list.map((s) => s.ip)).toEqual([serverB.ip, serverC.ip]);
    expect(wasPresent).toBe(true);
  });

  it('removes an entry from the middle of the list', () => {
    const { list, wasPresent } = removeMdnsServer([serverA, serverB, serverC], serverB.ip);

    expect(list).toHaveLength(2);
    expect(list[0].ip).toBe(serverA.ip);
    expect(list[1].ip).toBe(serverC.ip);
    expect(wasPresent).toBe(true);
  });

  it('removes the last entry from a multi-entry list', () => {
    const { list, wasPresent } = removeMdnsServer([serverA, serverB], serverB.ip);

    expect(list).toHaveLength(1);
    expect(list[0]).toBe(serverA);
    expect(wasPresent).toBe(true);
  });

  // ── 7b. IP not present — no mutation, stable reference ──────────────────

  it('returns the original array reference when the IP is not found', () => {
    const prev = [serverA, serverB];
    const { list, wasPresent } = removeMdnsServer(prev, '10.0.0.99');

    expect(list).toBe(prev);
    expect(wasPresent).toBe(false);
  });

  it('returns wasPresent=false and the original ref on an empty list', () => {
    const prev: DiscoveredServer[] = [];
    const { list, wasPresent } = removeMdnsServer(prev, serverA.ip);

    expect(list).toBe(prev);
    expect(wasPresent).toBe(false);
  });

  // ── 7c. Removed server no longer appears in the merged list ─────────────

  it('is absent from the merged list after removal from both mDNS and subnet lists', () => {
    // Simulate: mDNS found serverA and serverB; serverA also appeared via
    // subnet scan; then serverA goes offline.
    // The UI removes serverA's IP from BOTH lists on mDNS departure, so no
    // card should remain regardless of the source.
    const mdnsInitial = [serverA, serverB];
    const { list: mdnsAfter } = removeMdnsServer(mdnsInitial, serverA.ip);

    // Also remove from the subnet list (mirrors enroll.tsx onLost behaviour).
    const subnetInitial: DiscoveredServer[] = [serverA_subnet, serverC];
    const { list: subnetAfter } = removeMdnsServer(subnetInitial, serverA.ip);

    const merged = mergeDiscoveredServers(mdnsAfter, subnetAfter);

    // serverA must not appear at all — removed from both sources.
    expect(merged.map((s) => s.ip)).not.toContain(serverA.ip);

    // serverB (mDNS) and serverC (subnet-only) are unaffected.
    expect(merged).toHaveLength(2);
    expect(merged.map((s) => s.ip)).toContain(serverB.ip);
    expect(merged.map((s) => s.ip)).toContain(serverC.ip);
  });

  it('does not affect other entries when removing one from a long list', () => {
    const many: DiscoveredServer[] = Array.from({ length: 8 }, (_, i) => ({
      ip: `192.168.1.${i + 1}`,
    }));

    const { list } = removeMdnsServer(many, '192.168.1.4');

    expect(list).toHaveLength(7);
    expect(list.map((s) => s.ip)).not.toContain('192.168.1.4');
    // All other IPs must be present.
    for (let i = 1; i <= 8; i++) {
      if (i === 4) continue;
      expect(list.map((s) => s.ip)).toContain(`192.168.1.${i}`);
    }
  });

  // ── 7d. Sequential removals ──────────────────────────────────────────────

  it('removes all entries one by one, ending with an empty list', () => {
    let state: DiscoveredServer[] = [serverA, serverB, serverC];

    ({ list: state } = removeMdnsServer(state, serverB.ip));
    expect(state).toHaveLength(2);

    ({ list: state } = removeMdnsServer(state, serverA.ip));
    expect(state).toHaveLength(1);

    ({ list: state } = removeMdnsServer(state, serverC.ip));
    expect(state).toHaveLength(0);
  });

  it('is idempotent — removing the same IP twice does not throw or corrupt state', () => {
    let state: DiscoveredServer[] = [serverA, serverB];

    const { list: after1, wasPresent: wp1 } = removeMdnsServer(state, serverA.ip);
    expect(wp1).toBe(true);

    const { list: after2, wasPresent: wp2 } = removeMdnsServer(after1, serverA.ip);
    expect(wp2).toBe(false);
    expect(after2).toBe(after1); // stable reference — no mutation
    expect(after2).toHaveLength(1);
    expect(after2[0].ip).toBe(serverB.ip);
  });
});

// ---------------------------------------------------------------------------
// 8. Burst / rapid-fire upserts — many events for multiple IPs in quick
//    succession must produce a consistent, deduplicated final list.
// ---------------------------------------------------------------------------

describe('burst upserts — rapid-fire mDNS events', () => {
  // ── 7a. No duplicates after burst of new-IP events ──────────────────────

  it('contains each IP exactly once after a burst of new-IP events', () => {
    const ips = Array.from({ length: 10 }, (_, i) => `192.168.1.${i + 1}`);
    const servers: DiscoveredServer[] = ips.map((ip) => ({ ip }));

    // Fire all events sequentially, simulating rapid resolution.
    let state: DiscoveredServer[] = [];
    for (const s of servers) {
      ({ list: state } = upsertMdnsServer(state, s));
    }

    expect(state).toHaveLength(10);
    const uniqueIps = new Set(state.map((s) => s.ip));
    expect(uniqueIps.size).toBe(10);
  });

  it('contains no duplicates when the same IP is re-fired many times in a burst', () => {
    const burst: DiscoveredServer[] = Array.from({ length: 20 }, (_, i) => ({
      ip: serverA.ip,
      management: { host: `host-${i}.example.com`, port: 443, scheme: 'https' as const },
    }));

    let state: DiscoveredServer[] = [];
    for (const s of burst) {
      ({ list: state } = upsertMdnsServer(state, s));
    }

    expect(state).toHaveLength(1);
    expect(state[0].ip).toBe(serverA.ip);
  });

  // ── 7b. Last event wins for metadata ────────────────────────────────────

  it('stores the metadata from the last event in a burst, not an earlier one', () => {
    const events: DiscoveredServer[] = [
      { ip: serverA.ip, management: { host: 'first.example.com',  port: 443,  scheme: 'https' } },
      { ip: serverA.ip, management: { host: 'second.example.com', port: 8080, scheme: 'http'  } },
      { ip: serverA.ip, management: { host: 'third.example.com',  port: 9443, scheme: 'https' } },
      { ip: serverA.ip, management: { host: 'last.example.com',   port: 1234, scheme: 'http'  } },
    ];

    let state: DiscoveredServer[] = [];
    for (const ev of events) {
      ({ list: state } = upsertMdnsServer(state, ev));
    }

    expect(state).toHaveLength(1);
    expect(state[0].management?.host).toBe('last.example.com');
    expect(state[0].management?.port).toBe(1234);
    expect(state[0].management?.scheme).toBe('http');
  });

  it('last-writer-wins across multiple interleaved IPs in a burst', () => {
    // Interleave updates for serverA and serverB, each with multiple metadata revisions.
    const events: DiscoveredServer[] = [
      { ip: serverA.ip, management: { host: 'a-v1.example.com', port: 443,  scheme: 'https' } },
      { ip: serverB.ip, management: { host: 'b-v1.example.com', port: 80,   scheme: 'http'  } },
      { ip: serverA.ip, management: { host: 'a-v2.example.com', port: 8443, scheme: 'https' } },
      { ip: serverB.ip, management: { host: 'b-v2.example.com', port: 8080, scheme: 'http'  } },
      { ip: serverA.ip, management: { host: 'a-v3.example.com', port: 9000, scheme: 'http'  } },
    ];

    let state: DiscoveredServer[] = [];
    for (const ev of events) {
      ({ list: state } = upsertMdnsServer(state, ev));
    }

    expect(state).toHaveLength(2);

    const entryA = state.find((s) => s.ip === serverA.ip);
    expect(entryA?.management?.host).toBe('a-v3.example.com');
    expect(entryA?.management?.port).toBe(9000);

    const entryB = state.find((s) => s.ip === serverB.ip);
    expect(entryB?.management?.host).toBe('b-v2.example.com');
    expect(entryB?.management?.port).toBe(8080);
  });

  it('handles a randomised burst of events across many IPs without duplicates', () => {
    // Build a pool of IPs and multiple events per IP with varying metadata.
    const ipPool = Array.from({ length: 5 }, (_, i) => `10.0.0.${i + 1}`);
    const allEvents: DiscoveredServer[] = [];
    for (const ip of ipPool) {
      for (let rev = 1; rev <= 6; rev++) {
        allEvents.push({
          ip,
          management: { host: `host-${rev}.${ip}.example.com`, port: 8000 + rev, scheme: 'https' },
        });
      }
    }

    // Shuffle deterministically using a simple Fisher-Yates with a fixed seed sequence.
    const shuffled = [...allEvents];
    const swapOrder = [29, 14, 7, 22, 3, 18, 11, 26, 5, 20, 13, 28, 1, 16, 9, 24, 2, 17, 10, 25,
                       4, 19, 12, 27, 6, 21, 0, 15, 8, 23];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = swapOrder[i % swapOrder.length] % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    let state: DiscoveredServer[] = [];
    for (const ev of shuffled) {
      ({ list: state } = upsertMdnsServer(state, ev));
    }

    // Each IP must appear exactly once.
    expect(state).toHaveLength(ipPool.length);
    const uniqueIps = new Set(state.map((s) => s.ip));
    expect(uniqueIps.size).toBe(ipPool.length);
  });

  // ── 7c. Round-trip: upsertMdnsServer → mergeDiscoveredServers under burst ──

  it('round-trip: merged list has no duplicates after burst upserts across mDNS and subnet', () => {
    // Simulate a burst of mDNS re-advertisements for serverA while the subnet
    // scan has already found both serverA and serverC.
    const burstEvents: DiscoveredServer[] = [
      { ip: serverA.ip, management: { host: 'a-burst-1.example.com', port: 443,  scheme: 'https' } },
      { ip: serverA.ip, management: { host: 'a-burst-2.example.com', port: 8443, scheme: 'https' } },
      { ip: serverB.ip, management: { host: 'b-burst-1.example.com', port: 80,   scheme: 'http'  } },
      { ip: serverA.ip, management: { host: 'a-burst-3.example.com', port: 9443, scheme: 'https' } },
      { ip: serverB.ip, management: { host: 'b-burst-2.example.com', port: 8080, scheme: 'http'  } },
    ];

    let mdnsState: DiscoveredServer[] = [];
    for (const ev of burstEvents) {
      ({ list: mdnsState } = upsertMdnsServer(mdnsState, ev));
    }

    const subnetResults: DiscoveredServer[] = [serverA_subnet, serverB_subnet, serverC];
    const merged = mergeDiscoveredServers(mdnsState, subnetResults);

    // No IP should appear more than once.
    const ips = merged.map((s) => s.ip);
    expect(new Set(ips).size).toBe(ips.length);

    // Total: A (mDNS), B (mDNS), C (subnet-only) = 3 entries.
    expect(merged).toHaveLength(3);

    // mDNS entries appear before subnet-only entries.
    const mdnsIps = mdnsState.map((s) => s.ip);
    const cIdx = merged.findIndex((s) => s.ip === serverC.ip);
    const lastMdnsIdx = Math.max(...mdnsIps.map((ip) => merged.findIndex((s) => s.ip === ip)));
    expect(cIdx).toBeGreaterThan(lastMdnsIdx);
  });

  it('round-trip: last burst event metadata is reflected in the merged output', () => {
    const events: DiscoveredServer[] = [
      { ip: serverA.ip, management: { host: 'a-stale.example.com',  port: 80,   scheme: 'http'  } },
      { ip: serverA.ip, management: { host: 'a-latest.example.com', port: 9443, scheme: 'https' } },
    ];

    let mdnsState: DiscoveredServer[] = [];
    for (const ev of events) {
      ({ list: mdnsState } = upsertMdnsServer(mdnsState, ev));
    }

    const merged = mergeDiscoveredServers(mdnsState, [serverA_subnet, serverC]);

    const entry = merged.find((s) => s.ip === serverA.ip);
    expect(entry?.management?.host).toBe('a-latest.example.com');
    expect(entry?.management?.port).toBe(9443);
    // Subnet entry for the same IP must be suppressed.
    expect(merged.filter((s) => s.ip === serverA.ip)).toHaveLength(1);
  });

  it('round-trip: all IPs from a large burst appear exactly once in the final merged list', () => {
    const mDnsIps = Array.from({ length: 8 }, (_, i) => `192.168.2.${i + 1}`);
    const subnetOnlyIps = Array.from({ length: 4 }, (_, i) => `192.168.2.${i + 9}`);

    // Build burst: each mDNS IP fires 5 events.
    let mdnsState: DiscoveredServer[] = [];
    for (let rev = 1; rev <= 5; rev++) {
      for (const ip of mDnsIps) {
        const ev: DiscoveredServer = {
          ip,
          management: { host: `${ip}-rev${rev}.example.com`, port: 8000 + rev, scheme: 'https' },
        };
        ({ list: mdnsState } = upsertMdnsServer(mdnsState, ev));
      }
    }

    const subnetResults: DiscoveredServer[] = [
      // Include all mDNS IPs (should be suppressed) plus subnet-only IPs.
      ...mDnsIps.map((ip) => ({ ip })),
      ...subnetOnlyIps.map((ip) => ({ ip })),
    ];

    const merged = mergeDiscoveredServers(mdnsState, subnetResults);

    const allIps = merged.map((s) => s.ip);
    expect(new Set(allIps).size).toBe(allIps.length); // no duplicates

    const expectedTotal = mDnsIps.length + subnetOnlyIps.length;
    expect(merged).toHaveLength(expectedTotal);

    // mDNS IPs appear before subnet-only IPs.
    const firstSubnetOnlyIdx = merged.findIndex((s) => subnetOnlyIps.includes(s.ip));
    const lastMdnsIdx = Math.max(...mDnsIps.map((ip) => merged.findIndex((s) => s.ip === ip)));
    expect(firstSubnetOnlyIdx).toBeGreaterThan(lastMdnsIdx);
  });
});
