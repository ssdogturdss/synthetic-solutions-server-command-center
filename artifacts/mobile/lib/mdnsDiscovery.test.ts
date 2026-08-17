/**
 * Unit tests for mDNS event handler logic.
 *
 * Tests target `_buildMdnsHandlers`, the pure function that wires the
 * `resolved` / `remove` Zeroconf events to the caller's callbacks.
 *
 * react-native-zeroconf@0.14.x event contract (verified from library source):
 *   'resolved' → full service object  { name, addresses, txt, ... }
 *   'remove'   → plain service-name string  (from RNZeroconfRemove native event)
 *
 * Testing at this layer avoids any native-module mocking: no
 * react-native-zeroconf stub is needed, and the tests run identically in
 * Node/vitest and on CI.
 *
 * Covers:
 *  1.  onFound fires when `resolved` carries a valid address
 *  2.  onFound is NOT called when `resolved` carries no address
 *  3.  onFound receives management metadata from TXT records
 *  4.  onFound receives the displayName from the service name field
 *  5.  onLost fires when `remove` names a previously-resolved service
 *  6.  onLost does NOT fire when the service name was never resolved
 *  7.  onLost does NOT fire when the name is an empty string
 *  8.  onLost is optional — omitting it must not throw on `remove`
 *  9.  onLost fires with the correct IP when multiple services are tracked
 *  10. onLost fires for each service when both depart in sequence
 *  11. onLost fires only once per departure (name cleared from internal map)
 *  12. Re-resolving after departure re-registers, enabling a second `onLost`
 */

import { describe, it, expect, vi } from 'vitest';

// mdnsDiscovery.ts imports Platform from react-native at the module level.
// Stub it so the module can be loaded in the Node/vitest environment.
// _buildMdnsHandlers itself has no runtime dependency on Platform.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

// mdnsDiscovery.ts now imports isPrivateIpv4 from networkScan.ts, which
// transitively imports expo-network.  Stub expo-network so it can be loaded
// in the Node/vitest environment without the native Expo module runtime.
vi.mock('expo-network', () => ({
  getNetworkStateAsync: vi.fn(),
  getIpAddressAsync: vi.fn(),
  NetworkStateType: { WIFI: 'WIFI' },
}));

import { _buildMdnsHandlers } from './mdnsDiscovery';
import type { MdnsFoundCallback, MdnsLostCallback } from './mdnsDiscovery';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// Full service objects as emitted by the Zeroconf 'resolved' event.
const SERVICE_A = {
  name: 'Synthetic Agent on host-a',
  addresses: ['192.168.1.10'],
  txt: { mgmt_host: 'host-a.example.com', mgmt_port: '443', mgmt_scheme: 'https' },
};

const SERVICE_B = {
  name: 'Synthetic Agent on host-b',
  addresses: ['192.168.1.20'],
  txt: { mgmt_host: 'host-b.example.com', mgmt_port: '8443', mgmt_scheme: 'https' },
};

const SERVICE_NO_MGMT = {
  name: 'Agent no-mgmt',
  addresses: ['192.168.1.30'],
  txt: {},
};

// ---------------------------------------------------------------------------
// 1–4. onResolved — onFound callback
// ---------------------------------------------------------------------------

describe('onResolved — onFound callback', () => {
  it('calls onFound with the first address from the service', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved(SERVICE_A);

    expect(onFound).toHaveBeenCalledOnce();
    expect(onFound.mock.calls[0][0].ip).toBe('192.168.1.10');
  });

  // ── 2. No address ─────────────────────────────────────────────────────────

  it('does NOT call onFound when addresses is empty', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved({ name: 'Bad', addresses: [] });

    expect(onFound).not.toHaveBeenCalled();
  });

  it('does NOT call onFound when addresses is absent', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved({ name: 'Bad' });

    expect(onFound).not.toHaveBeenCalled();
  });

  // ── 3. Management metadata from TXT records ───────────────────────────────

  it('includes management host, port, and scheme from TXT when present', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved(SERVICE_A);

    const server = onFound.mock.calls[0][0];
    expect(server.management?.host).toBe('host-a.example.com');
    expect(server.management?.port).toBe(443);
    expect(server.management?.scheme).toBe('https');
  });

  it('omits management when mgmt_host TXT record is absent', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved(SERVICE_NO_MGMT);

    expect(onFound.mock.calls[0][0].management).toBeUndefined();
  });

  it('defaults to port 443 and scheme https when TXT mgmt_port/mgmt_scheme are missing', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved({
      name: 'X',
      addresses: ['10.0.0.1'],
      txt: { mgmt_host: 'x.example.com' },
    });

    const mgmt = onFound.mock.calls[0][0].management!;
    expect(mgmt.port).toBe(443);
    expect(mgmt.scheme).toBe('https');
  });

  // ── 4. displayName ────────────────────────────────────────────────────────

  it('sets displayName from the service name field', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved(SERVICE_A);

    expect(onFound.mock.calls[0][0].displayName).toBe('Synthetic Agent on host-a');
  });

  it('omits displayName when the service has no name', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved({ addresses: ['10.0.0.1'], txt: {} });

    expect(onFound.mock.calls[0][0].displayName).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 5. onRemoved fires when the `remove` event names a previously-resolved service.
//    react-native-zeroconf@0.14.x emits 'remove' with a plain string (the
//    service name) — the same value that was in service.name during 'resolved'.
// ---------------------------------------------------------------------------

describe('onRemoved — service was previously resolved', () => {
  it('calls onLost with the correct IP when `remove` names a known service', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onRemoved(SERVICE_A.name); // plain string — matches Zeroconf 'remove' payload

    expect(onLost).toHaveBeenCalledOnce();
    expect(onLost.mock.calls[0][0]).toBe('192.168.1.10');
  });
});

// ---------------------------------------------------------------------------
// 6–7. onRemoved — no-op cases
// ---------------------------------------------------------------------------

describe('onRemoved — no-op cases', () => {
  it('does NOT call onLost when the service name was never resolved', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onRemoved('Unknown Service');

    expect(onLost).not.toHaveBeenCalled();
  });

  it('does NOT call onLost when the name string is empty', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onRemoved(''); // empty string — no-op

    expect(onLost).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 8. onLost is optional — omitting it must not throw
// ---------------------------------------------------------------------------

describe('onLost optional', () => {
  it('does not throw when `remove` fires and no onLost was provided', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound); // no onLost

    onResolved(SERVICE_A);

    expect(() => {
      onRemoved(SERVICE_A.name);
    }).not.toThrow();

    // onFound must still have been called — the resolved path is unaffected.
    expect(onFound).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// 9–10. Correct IP when multiple services are tracked simultaneously
// ---------------------------------------------------------------------------

describe('onRemoved — multiple services tracked simultaneously', () => {
  it('fires onLost with the correct IP for the specific departing service', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onResolved(SERVICE_B);

    // Only service B departs — onLost must receive B's IP, not A's.
    onRemoved(SERVICE_B.name);

    expect(onLost).toHaveBeenCalledOnce();
    expect(onLost.mock.calls[0][0]).toBe('192.168.1.20');
  });

  // ── 10. Both services depart ──────────────────────────────────────────────

  it('fires onLost for each service when both depart in sequence', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onResolved(SERVICE_B);

    onRemoved(SERVICE_A.name);
    onRemoved(SERVICE_B.name);

    expect(onLost).toHaveBeenCalledTimes(2);
    const ips = onLost.mock.calls.map((c) => c[0]);
    expect(ips).toContain('192.168.1.10');
    expect(ips).toContain('192.168.1.20');
  });
});

// ---------------------------------------------------------------------------
// 11. onLost fires only once per departure (name cleared from internal map)
// ---------------------------------------------------------------------------

describe('onRemoved — idempotent departure', () => {
  it('fires onLost only once even when `remove` fires twice for the same service', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onRemoved(SERVICE_A.name);
    onRemoved(SERVICE_A.name); // duplicate removal event

    expect(onLost).toHaveBeenCalledOnce(); // only once
  });
});

// ---------------------------------------------------------------------------
// 12. Re-resolving after departure re-registers the name
// ---------------------------------------------------------------------------

describe('onRemoved — re-resolve after departure', () => {
  it('fires onLost again after the service re-advertises and departs a second time', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    // First lifecycle: appear → depart.
    onResolved(SERVICE_A);
    onRemoved(SERVICE_A.name);
    expect(onLost).toHaveBeenCalledTimes(1);

    // Second lifecycle: re-appear → depart again.
    onResolved(SERVICE_A);
    onRemoved(SERVICE_A.name);
    expect(onLost).toHaveBeenCalledTimes(2);

    // Both departures must report the same IP.
    expect(onLost.mock.calls[0][0]).toBe('192.168.1.10');
    expect(onLost.mock.calls[1][0]).toBe('192.168.1.10');
  });

  it('onFound is called again after re-resolve, before the second departure', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    onResolved(SERVICE_A);
    onRemoved(SERVICE_A.name);
    onResolved(SERVICE_A); // re-advertisement

    expect(onFound).toHaveBeenCalledTimes(2); // both appearances reported
    expect(onLost).toHaveBeenCalledTimes(1);  // only one departure so far
  });
});

// ---------------------------------------------------------------------------
// 13. Private-network guard — public, loopback, and malformed IPs rejected
//
// A spoofed or misconfigured mDNS packet could advertise a non-private IP.
// The guard in onResolved must silently drop such records before calling
// onFound or recording the name→IP mapping.  If the guard were absent, an
// attacker on the LAN could inject a public endpoint into the discovery list.
// ---------------------------------------------------------------------------

describe('onResolved — private-network guard rejects non-private IPs', () => {
  it.each([
    // Public addresses
    ['1.2.3.4',          'generic public IP'],
    ['8.8.8.8',          'Google DNS'],
    ['1.1.1.1',          'Cloudflare DNS'],
    ['203.0.113.1',      'TEST-NET-3 (RFC 5737)'],
    ['198.51.100.1',     'TEST-NET-2 (RFC 5737)'],
    ['11.0.0.1',         'just above 10.x private range'],
    ['172.32.0.1',       'just above 172.16–31 range'],
    ['172.15.255.255',   'just below 172.16 range'],
    // Loopback
    ['127.0.0.1',        'canonical loopback'],
    ['127.1.2.3',        'non-canonical loopback'],
    ['127.255.255.255',  'broadcast of loopback range'],
    // Malformed / non-canonical
    ['010.0.0.1',        'leading-zero octet (octal bypass)'],
    ['0x0a.0.0.1',       'hex first octet'],
    ['',                 'empty string'],
    ['not-an-ip',        'hostname string'],
    ['::1',              'IPv6 loopback'],
  ])(
    'does NOT call onFound for spoofed address %s (%s)',
    (_ip, _label) => {
      const ip = _ip; // avoid lint warning on unused parameter
      const onFound = vi.fn<MdnsFoundCallback>();
      const { onResolved } = _buildMdnsHandlers(onFound);

      onResolved({ name: 'Spoofed', addresses: [ip], txt: {} });

      expect(onFound).not.toHaveBeenCalled();
    },
  );

  it('does NOT record name→IP mapping for a public IP (onLost cannot fire for it)', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const onLost = vi.fn<MdnsLostCallback>();
    const { onResolved, onRemoved } = _buildMdnsHandlers(onFound, onLost);

    // Spoofed public-IP record arrives then "departs".
    onResolved({ name: 'Spoofed', addresses: ['8.8.8.8'], txt: {} });
    onRemoved('Spoofed');

    // Guard must have prevented the name from being recorded — onLost must not fire.
    expect(onFound).not.toHaveBeenCalled();
    expect(onLost).not.toHaveBeenCalled();
  });

  it('accepts a valid private IP immediately before and after rejecting a public one', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    // Public IP — rejected.
    onResolved({ name: 'Bad',  addresses: ['8.8.8.8'],      txt: {} });
    // Private IP — accepted.
    onResolved({ name: 'Good', addresses: ['192.168.1.10'], txt: {} });
    // Another public IP — rejected.
    onResolved({ name: 'Bad2', addresses: ['1.1.1.1'],      txt: {} });

    expect(onFound).toHaveBeenCalledOnce();
    expect(onFound.mock.calls[0][0].ip).toBe('192.168.1.10');
  });

  it('accepts all three RFC 1918 ranges', () => {
    const onFound = vi.fn<MdnsFoundCallback>();
    const { onResolved } = _buildMdnsHandlers(onFound);

    onResolved({ name: 'A', addresses: ['10.0.0.5'],      txt: {} });
    onResolved({ name: 'B', addresses: ['172.16.50.1'],   txt: {} });
    onResolved({ name: 'C', addresses: ['192.168.1.100'], txt: {} });

    expect(onFound).toHaveBeenCalledTimes(3);
  });
});
