/**
 * Unit tests for the host/port/scheme pre-fill behaviour in the enroll screen.
 *
 * Covers the contract of `resolvePrefilledEndpoint`, which backs the
 * `handleSelectServer` callback in enroll.tsx for the host, port, and scheme
 * fields:
 *
 *  1. Empty field → pre-fills with the advertised value (same as name guard)
 *  2. Non-empty field → ALWAYS overwrites (unlike the name guard — this is
 *     intentional: management metadata is authoritative for the routable
 *     endpoint; see enrollHelpers.ts for the full design rationale)
 *  3. Switching cards (tap A then B) → endpoint updates to card B's values
 *  4. Rescan → re-tap flow → overwrites with the re-advertised value
 *     (idempotent when the agent advertises the same value after rescan)
 *
 * The tests here exist to:
 *  a) Confirm the current unconditional-overwrite behaviour is intentional, and
 *  b) Catch any future accidental change to a guard that would break card-switching.
 */

import { describe, it, expect } from 'vitest';
import { resolvePrefilledEndpoint } from '../lib/enrollHelpers';

// ---------------------------------------------------------------------------
// 1. Empty field — fills with the advertised value
// ---------------------------------------------------------------------------

describe('resolvePrefilledEndpoint — empty field', () => {
  it('fills an empty host field with the advertised host', () => {
    expect(resolvePrefilledEndpoint('', 'server.example.com')).toBe('server.example.com');
  });

  it('fills an empty port field with the advertised port', () => {
    expect(resolvePrefilledEndpoint('', '7777')).toBe('7777');
  });

  it('fills an empty scheme field with the advertised scheme', () => {
    expect(resolvePrefilledEndpoint('', 'https')).toBe('https');
  });
});

// ---------------------------------------------------------------------------
// 2. Non-empty field — ALWAYS overwrites (key difference from name guard)
//
// The name guard keeps existing values; the endpoint helper does not.
// Management metadata is authoritative: the agent advertises the exact
// host/port/scheme the cloud API must use.
// ---------------------------------------------------------------------------

describe('resolvePrefilledEndpoint — non-empty field is overwritten', () => {
  it('overwrites a user-edited host with the advertised host', () => {
    // User typed 'my-custom.host' before tapping the card — endpoint wins.
    expect(resolvePrefilledEndpoint('my-custom.host', 'server.example.com')).toBe(
      'server.example.com',
    );
  });

  it('overwrites a user-edited port with the advertised port', () => {
    expect(resolvePrefilledEndpoint('9999', '7777')).toBe('7777');
  });

  it('overwrites a user-edited scheme with the advertised scheme', () => {
    expect(resolvePrefilledEndpoint('http', 'https')).toBe('https');
  });

  it('overwrites even when the current value matches the advertised value (idempotent re-tap)', () => {
    // Re-tapping the same card must not change anything, but must not skip the
    // overwrite path either — the result must equal the advertised value.
    expect(resolvePrefilledEndpoint('server.example.com', 'server.example.com')).toBe(
      'server.example.com',
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Switching cards — tapping card B after card A updates the endpoint
//
// This is the primary reason the endpoint helper does NOT guard.  A name guard
// equivalent would leave card A's host in place when card B is tapped, which
// would silently enroll the wrong server.
// ---------------------------------------------------------------------------

describe('resolvePrefilledEndpoint — card switching updates the endpoint', () => {
  it('updates host when the user switches from card A to card B', () => {
    // After tapping card A the host holds 'server-a.example.com'.
    const hostAfterCardA = resolvePrefilledEndpoint('', 'server-a.example.com');
    expect(hostAfterCardA).toBe('server-a.example.com');

    // User taps card B — host must update to card B's advertised host.
    const hostAfterCardB = resolvePrefilledEndpoint(hostAfterCardA, 'server-b.example.com');
    expect(hostAfterCardB).toBe('server-b.example.com');
  });

  it('updates port when the user switches cards', () => {
    const portAfterCardA = resolvePrefilledEndpoint('', '7777');
    const portAfterCardB = resolvePrefilledEndpoint(portAfterCardA, '8888');
    expect(portAfterCardB).toBe('8888');
  });

  it('updates scheme when the user switches cards', () => {
    const schemeAfterCardA = resolvePrefilledEndpoint('', 'https');
    const schemeAfterCardB = resolvePrefilledEndpoint(schemeAfterCardA, 'http');
    expect(schemeAfterCardB).toBe('http');
  });
});

// ---------------------------------------------------------------------------
// 4. Rescan → re-tap flow
//
// Simulates the sequence:
//   a) Tap card A → endpoint fills
//   b) User taps "Rescan" — mdnsDiscovered resets, mDNS browser restarts
//   c) Same server re-advertises with the same values → idempotent
//   d) Agent endpoint changed (e.g. port reconfigured) → new value wins
// ---------------------------------------------------------------------------

describe('resolvePrefilledEndpoint — rescan re-tap flow', () => {
  it('fills an empty field on the first card tap (initial discovery)', () => {
    expect(resolvePrefilledEndpoint('', 'server.example.com')).toBe('server.example.com');
  });

  it('is idempotent when the server re-advertises the same host after rescan', () => {
    const hostAfterFirstTap = resolvePrefilledEndpoint('', 'server.example.com');
    // Rescan fires — same server re-discovered with identical metadata.
    const hostAfterRescanTap = resolvePrefilledEndpoint(hostAfterFirstTap, 'server.example.com');
    expect(hostAfterRescanTap).toBe('server.example.com');
  });

  it('overwrites with the new host when the agent re-advertises a different host', () => {
    // Rare but possible: agent was reconfigured between scans.
    const hostAfterFirstTap = resolvePrefilledEndpoint('', 'old.example.com');
    const hostAfterRescanTap = resolvePrefilledEndpoint(hostAfterFirstTap, 'new.example.com');
    expect(hostAfterRescanTap).toBe('new.example.com');
  });

  it('overwrites with the new port when the agent re-advertises a different port', () => {
    const portAfterFirstTap = resolvePrefilledEndpoint('', '7777');
    const portAfterRescanTap = resolvePrefilledEndpoint(portAfterFirstTap, '9090');
    expect(portAfterRescanTap).toBe('9090');
  });

  it('overwrites even when the user has manually edited the host between taps', () => {
    // First tap pre-fills.
    const hostAfterFirstTap = resolvePrefilledEndpoint('', 'server.example.com');
    // User edits the host field.
    const userEditedHost = 'my-override.example.com';
    // Rescan fires — user taps the same card again.
    const hostAfterRescanTap = resolvePrefilledEndpoint(userEditedHost, 'server.example.com');
    // Management metadata wins — user's edit is overwritten.
    expect(hostAfterRescanTap).toBe('server.example.com');
  });
});

// ---------------------------------------------------------------------------
// 5. Contrast with name-guard behaviour (cross-reference)
//
// These tests exist purely as documentation: they confirm that the endpoint
// helper and the name helper make DIFFERENT choices on the same input.
// A reader who wonders "why doesn't host behave like name?" can see the
// contrast explicitly here.
// ---------------------------------------------------------------------------

describe('resolvePrefilledEndpoint vs resolvePrefilledName — intentional divergence', () => {
  it('endpoint overwrites a non-empty field; name guard keeps it', async () => {
    const { resolvePrefilledName } = await import('../lib/enrollHelpers');

    const userValue = 'existing-value';
    const advertisedValue = 'advertised-value';

    // Name guard: keeps the user's value.
    expect(resolvePrefilledName(userValue, advertisedValue)).toBe(userValue);

    // Endpoint helper: always returns the advertised value.
    expect(resolvePrefilledEndpoint(userValue, advertisedValue)).toBe(advertisedValue);
  });
});
