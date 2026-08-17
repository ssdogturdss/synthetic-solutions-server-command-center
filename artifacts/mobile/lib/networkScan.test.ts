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

import { describe, it, expect, vi } from 'vitest';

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

import { isPrivateIpv4 } from './networkScan';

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
