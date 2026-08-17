/**
 * Unit tests for networkScan safety guards.
 *
 * Covers:
 *  1. isPrivateIpv4 — RFC 1918 acceptance
 *  2. isPrivateIpv4 — 127.x.x.x loopback rejection
 *  3. isPrivateIpv4 — IPv6 / non-IPv4 string rejection
 *  4. isPrivateIpv4 — public IPv4 rejection
 *  5. isPrivateIpv4 — edge-case boundary values
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// networkScan.ts imports react-native (Flow syntax) and expo-network.
// Neither can be parsed in the Node/vitest environment, so we stub them out
// before the module is imported.  The guards under test (isPrivateIpv4) have
// no runtime dependency on these imports.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-network', () => ({
  getNetworkStateAsync: vi.fn(),
  getIpAddressAsync: vi.fn(),
  NetworkStateType: { WIFI: 'WIFI' },
}));

import * as ExpoNetwork from 'expo-network';
import * as NetworkScan from './networkScan';
import { isPrivateIpv4, probeHost, getLocalIp, scanSubnet } from './networkScan';

// ---------------------------------------------------------------------------
// 1. RFC 1918 addresses — should be accepted
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — RFC 1918 addresses accepted', () => {
  it.each([
    ['10.0.0.1',       '10.x.x.x class A start'],
    ['10.255.255.254', '10.x.x.x class A end'],
    ['172.16.0.1',     '172.16–31.x.x start'],
    ['172.31.255.254', '172.16–31.x.x end'],
    ['192.168.0.1',    '192.168.x.x start'],
    ['192.168.255.254','192.168.x.x end'],
  ])('accepts %s (%s)', (ip) => {
    expect(isPrivateIpv4(ip)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. 127.x.x.x loopback — must be rejected
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — 127.x.x.x loopback rejected', () => {
  it.each([
    ['127.0.0.1',   'canonical loopback'],
    ['127.0.0.0',   'network address of loopback range'],
    ['127.1.2.3',   'non-canonical loopback'],
    ['127.255.255.255', 'broadcast of loopback range'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPrivateIpv4(ip)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. IPv6 / non-IPv4 strings — must be rejected
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — IPv6 and non-IPv4 strings rejected', () => {
  it.each([
    ['::1',                   'IPv6 loopback'],
    ['fe80::1',               'IPv6 link-local'],
    ['2001:db8::1',           'IPv6 documentation range'],
    ['fc00::1',               'IPv6 unique local'],
    ['',                      'empty string'],
    ['not-an-ip',             'hostname-like string'],
    ['192.168.1',             'too few octets'],
    ['192.168.1.1.1',         'too many octets'],
    ['192.168.1.256',         'octet out of range'],
    ['192.168.1.-1',          'negative octet'],
    ['192.168.1.abc',         'non-numeric octet'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPrivateIpv4(ip)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. Public IPv4 addresses — must be rejected
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — public IPv4 addresses rejected', () => {
  it.each([
    ['1.1.1.1',      'Cloudflare DNS'],
    ['8.8.8.8',      'Google DNS'],
    ['172.15.255.255','just below 172.16 range'],
    ['172.32.0.0',   'just above 172.31 range'],
    ['0.0.0.0',      'unspecified address'],
    ['255.255.255.255','broadcast'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPrivateIpv4(ip)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. Boundary values
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — boundary values', () => {
  it('accepts the lowest 10.x address', () => {
    expect(isPrivateIpv4('10.0.0.0')).toBe(true);
  });

  it('accepts the highest 10.x address', () => {
    expect(isPrivateIpv4('10.255.255.255')).toBe(true);
  });

  it('rejects 11.0.0.0 (just above 10.x range)', () => {
    expect(isPrivateIpv4('11.0.0.0')).toBe(false);
  });

  it('accepts 172.16.0.0 (first address of 172.16–31 range)', () => {
    expect(isPrivateIpv4('172.16.0.0')).toBe(true);
  });

  it('accepts 172.31.255.255 (last address of 172.16–31 range)', () => {
    expect(isPrivateIpv4('172.31.255.255')).toBe(true);
  });

  it('rejects 172.15.255.255 (one below 172.16–31 range)', () => {
    expect(isPrivateIpv4('172.15.255.255')).toBe(false);
  });

  it('rejects 172.32.0.0 (one above 172.16–31 range)', () => {
    expect(isPrivateIpv4('172.32.0.0')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 6. isPrivateIpv4 — leading-zero / non-canonical decimal bypass prevention
// ---------------------------------------------------------------------------

describe('isPrivateIpv4 — non-canonical decimal forms rejected', () => {
  it.each([
    ['010.0.0.1',     'leading-zero first octet (octal 8 in URL parsers)'],
    ['0172.16.0.1',   'leading-zero that looks like 172 but resolves to 122'],
    ['192.0168.1.1',  'leading-zero second octet'],
    ['192.168.01.1',  'leading-zero third octet'],
    ['192.168.1.01',  'leading-zero fourth octet'],
    ['0x0a.0.0.1',   'hex first octet'],
    [' 10.0.0.1',    'leading whitespace'],
    ['10.0.0.1 ',    'trailing whitespace'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPrivateIpv4(ip)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 7. getLocalIp — rejects loopback variants, 0.0.0.0, and public addresses
// ---------------------------------------------------------------------------

describe('getLocalIp — loopback and invalid addresses return null', () => {
  const mockGetIpAddress = ExpoNetwork.getIpAddressAsync as ReturnType<typeof vi.fn>;

  it.each([
    ['127.0.0.1', 'canonical loopback'],
    ['127.1.2.3', 'non-canonical loopback variant'],
    ['127.255.255.255', 'broadcast of loopback range'],
    ['0.0.0.0', 'unspecified/unrouted address'],
    ['8.8.8.8', 'public IPv4 address'],
    ['1.1.1.1', 'public IPv4 address (Cloudflare)'],
  ])('returns null for %s (%s)', async (ip) => {
    mockGetIpAddress.mockResolvedValueOnce(ip);
    const result = await getLocalIp();
    expect(result).toBeNull();
  });
});

describe('getLocalIp — valid RFC 1918 addresses are returned', () => {
  const mockGetIpAddress = ExpoNetwork.getIpAddressAsync as ReturnType<typeof vi.fn>;

  it.each([
    ['192.168.1.100', '192.168.x.x typical home network'],
    ['10.0.0.5', '10.x.x.x class A'],
    ['172.16.50.1', '172.16–31.x.x range'],
  ])('returns %s for a valid private address (%s)', async (ip) => {
    mockGetIpAddress.mockResolvedValueOnce(ip);
    const result = await getLocalIp();
    expect(result).toBe(ip);
  });
});

describe('getLocalIp — handles errors and empty values gracefully', () => {
  const mockGetIpAddress = ExpoNetwork.getIpAddressAsync as ReturnType<typeof vi.fn>;

  it('returns null when getIpAddressAsync throws', async () => {
    mockGetIpAddress.mockRejectedValueOnce(new Error('network error'));
    const result = await getLocalIp();
    expect(result).toBeNull();
  });

  it('returns null when getIpAddressAsync returns an empty string', async () => {
    mockGetIpAddress.mockResolvedValueOnce('');
    const result = await getLocalIp();
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 8. probeHost — defense-in-depth guard (non-private and loopback)
// ---------------------------------------------------------------------------

describe('probeHost — rejects non-private IPs without fetching', () => {
  it('returns null for a loopback address without issuing a fetch', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    const ctrl = new AbortController();
    const result = await probeHost('127.0.0.1', ctrl.signal);
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('returns null for a public IP without issuing a fetch', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    const ctrl = new AbortController();
    const result = await probeHost('8.8.8.8', ctrl.signal);
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// 9. mDNS spoofed public-IP — end-to-end guard integration test
//
// The mDNS browser path (task #51) is intended to call probeHost before
// adding any discovered server to results.  These tests confirm that even
// when a spoofed mDNS packet advertises a public IP, routing it through
// probeHost (as any correct integration must) prevents a fetch from being
// issued and keeps the server out of the results list.
//
// This is a defence-in-depth check: an mDNS integration that constructs a
// DiscoveredServer directly — bypassing probeHost — would silently skip the
// guard.  These tests document the expected contract so that future
// integrations stay correct.
// ---------------------------------------------------------------------------

describe('mDNS spoofed public IP — probeHost guard holds end-to-end', () => {
  // Simulates the mDNS callback receiving a record with a public IP and
  // routing it through probeHost (the required integration pattern).
  it.each([
    ['1.2.3.4',          'generic public IP'],
    ['8.8.8.8',          'Google DNS — well-known public IP'],
    ['1.1.1.1',          'Cloudflare DNS — well-known public IP'],
    ['203.0.113.1',      'TEST-NET-3 (RFC 5737) — documentation public range'],
    ['198.51.100.1',     'TEST-NET-2 (RFC 5737) — documentation public range'],
    ['172.32.0.1',       'just above 172.16–31 private range'],
    ['172.15.255.255',   'just below 172.16 private range'],
    ['11.0.0.1',         'just above 10.x private range'],
  ])(
    'does not fetch and returns null when mDNS reports public IP %s (%s)',
    async (spoofedIp) => {
      const fetchSpy = vi.spyOn(global, 'fetch');
      const ctrl = new AbortController();

      // Simulate the mDNS callback routing the advertised IP through probeHost.
      const result = await probeHost(spoofedIp, ctrl.signal);

      // Guard must block the request before any network I/O.
      expect(fetchSpy).not.toHaveBeenCalled();
      // Server must not be surfaced to the caller.
      expect(result).toBeNull();

      fetchSpy.mockRestore();
    },
  );

  it('does not add a spoofed-public-IP mDNS record to the discovered list', async () => {
    // Simulate what a correct mDNS integration would do:
    // collect results via probeHost rather than constructing DiscoveredServer directly.
    const fetchSpy = vi.spyOn(global, 'fetch');
    const ctrl = new AbortController();

    const publicIps = ['1.2.3.4', '8.8.8.8', '203.0.113.5'];
    const discovered: Awaited<ReturnType<typeof probeHost>>[] = [];

    for (const ip of publicIps) {
      const server = await probeHost(ip, ctrl.signal);
      if (server !== null) discovered.push(server);
    }

    // No fetch should have been attempted for any public IP.
    expect(fetchSpy).not.toHaveBeenCalled();
    // Results list must remain empty — public IPs must never be enrolled.
    expect(discovered).toHaveLength(0);

    fetchSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// 10. scanSubnet — own-IP exclusion and target-count across all RFC 1918 classes
//
// scanSubnet skips the device's own IP when building the probe target list,
// so the list must always have exactly 253 entries (254 host addresses in a
// /24 minus the device itself) regardless of which RFC 1918 class the device
// is on.
//
// Strategy:
//  - Mock getIpAddressAsync (expo-network) so getLocalIp() returns a known IP.
//  - Mock global.fetch to reject immediately (so probeHost returns null without
//    real network I/O) and capture every URL it is called with.
//  - Extract the host IP from each captured URL and assert:
//      • the device's own IP is never in the list
//      • the list has exactly 253 entries
//
// This approach intercepts at the fetch boundary, which is the only call
// probeHost makes, so it works correctly even though scanSubnet calls
// probeHost as a module-internal function (not via the exported binding).
// ---------------------------------------------------------------------------

/** Extract the host IP from a URL like http://192.168.1.2:7778/healthz */
function ipFromUrl(url: string): string {
  return new URL(url).hostname;
}

describe('scanSubnet — own-IP exclusion and target count', () => {
  const mockGetIpAddress = ExpoNetwork.getIpAddressAsync as ReturnType<typeof vi.fn>;
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let fetchedIps: string[];

  beforeEach(() => {
    fetchedIps = [];
    // Abort-signal errors propagate as exceptions so probeHost catches and
    // returns null — identical to a real timeout.  Capture the URL first.
    fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(
      async (input: RequestInfo | URL) => {
        fetchedIps.push(ipFromUrl(String(input)));
        throw new DOMException('Aborted', 'AbortError');
      },
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it.each([
    ['10.0.0.50',      '10.x (class A) — middle of subnet'],
    ['10.255.255.1',   '10.x (class A) — high second and third octet'],
    ['172.16.0.100',   '172.16.x (class B start) — typical address'],
    ['172.31.5.200',   '172.31.x (class B end) — typical address'],
    ['192.168.0.1',    '192.168.x (class C) — first host address'],
    ['192.168.1.254',  '192.168.x (class C) — last host address'],
    ['192.168.100.42', '192.168.x (class C) — mid-range address'],
  ])(
    'excludes own IP %s (%s) and probes exactly 253 targets',
    async (deviceIp) => {
      mockGetIpAddress.mockResolvedValue(deviceIp);

      const cancelRef = { cancelled: false };
      await scanSubnet(() => {}, () => {}, cancelRef);

      // The device's own IP must never appear in the probed list.
      expect(fetchedIps).not.toContain(deviceIp);

      // Exactly 253 targets: .1–.254 (254 addresses) minus the device itself.
      expect(fetchedIps).toHaveLength(253);
    },
  );

  it('probes .1–.254 with the device IP removed (spot-check boundary addresses)', async () => {
    // Use 192.168.1.1 as the device IP so .1 is absent but .2–.254 are present.
    mockGetIpAddress.mockResolvedValue('192.168.1.1');

    const cancelRef = { cancelled: false };
    await scanSubnet(() => {}, () => {}, cancelRef);

    // Own IP absent.
    expect(fetchedIps).not.toContain('192.168.1.1');

    // Boundary addresses that must be present.
    expect(fetchedIps).toContain('192.168.1.2');
    expect(fetchedIps).toContain('192.168.1.254');

    // Total must still be 253.
    expect(fetchedIps).toHaveLength(253);
  });

  it('returns an empty array and issues no fetches when getLocalIp returns null', async () => {
    mockGetIpAddress.mockResolvedValue(null);

    const cancelRef = { cancelled: false };
    const result = await scanSubnet(() => {}, () => {}, cancelRef);

    expect(result).toHaveLength(0);
    expect(fetchedIps).toHaveLength(0);
  });
});
