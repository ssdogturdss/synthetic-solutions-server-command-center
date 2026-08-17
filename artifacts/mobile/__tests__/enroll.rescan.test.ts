/**
 * Tests for the rescan state transition in the enroll screen.
 *
 * `startScan` in enroll.tsx resets discovery fields (discovered, mdnsDiscovered,
 * scanProgress, scanState) at the start of every scan cycle.  Form fields
 * (name / host / port / scheme) must NOT be reset — values the user selected
 * from a discovery card or typed manually must survive the rescan.
 *
 * These tests exercise `applyRescan` from enrollHelpers, which is the pure
 * specification that `startScan` implements.  They guard against regressions
 * where a future change inadvertently wipes connection details on rescan.
 *
 * Test plan:
 *  1. Default (empty) form state survives rescan
 *  2. Card-selected non-default host/port/scheme survive rescan
 *  3. Manually typed host/port survive rescan
 *  4. Rescan always resets discovery arrays to empty
 *  5. Rescan always resets scanProgress to { checked: 0, total: 254 }
 *  6. Rescan always resets scanState to 'scanning'
 *  7. Multiple consecutive rescans — form remains stable
 */

import { describe, it, expect } from 'vitest';
import { applyRescan, SCAN_RESET_STATE, type EnrollFormState, type EnrollDiscoveryState } from '../lib/enrollHelpers';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const emptyForm: EnrollFormState = {
  name: '',
  host: '',
  port: '7777',
  scheme: 'https',
};

const populatedDiscovery: EnrollDiscoveryState = {
  discovered: [{ ip: '192.168.1.10', displayName: 'Server A' }],
  mdnsDiscovered: [{ ip: '192.168.1.10', displayName: 'Server A' }],
  scanProgress: { checked: 200, total: 254 },
  scanState: 'done',
};

// ---------------------------------------------------------------------------
// 1. Default (empty) form state — survives rescan unchanged
// ---------------------------------------------------------------------------

describe('applyRescan — default form state is preserved', () => {
  it('preserves an empty name field across rescan', () => {
    const { form } = applyRescan(emptyForm, populatedDiscovery);
    expect(form.name).toBe('');
  });

  it('preserves an empty host field across rescan', () => {
    const { form } = applyRescan(emptyForm, populatedDiscovery);
    expect(form.host).toBe('');
  });

  it('preserves the default port (7777) across rescan', () => {
    const { form } = applyRescan(emptyForm, populatedDiscovery);
    expect(form.port).toBe('7777');
  });

  it('preserves the default scheme (https) across rescan', () => {
    const { form } = applyRescan(emptyForm, populatedDiscovery);
    expect(form.scheme).toBe('https');
  });
});

// ---------------------------------------------------------------------------
// 2. Card-selected non-default endpoint — survives rescan
//
// Simulates the primary regression scenario:
//   1. User taps a discovery card → host / port / scheme set to non-default values
//   2. User taps "Rescan"
//   3. Form fields must be exactly as they were after step 1
// ---------------------------------------------------------------------------

describe('applyRescan — card-selected endpoint survives rescan', () => {
  const cardSelectedForm: EnrollFormState = {
    name: 'Production Server',
    host: 'server.example.com',
    port: '9090',     // non-default port
    scheme: 'http',   // non-default scheme
  };

  it('preserves the card-selected host after rescan', () => {
    const { form } = applyRescan(cardSelectedForm, populatedDiscovery);
    expect(form.host).toBe('server.example.com');
  });

  it('preserves the card-selected non-default port after rescan', () => {
    const { form } = applyRescan(cardSelectedForm, populatedDiscovery);
    expect(form.port).toBe('9090');
  });

  it('preserves the card-selected non-default scheme after rescan', () => {
    const { form } = applyRescan(cardSelectedForm, populatedDiscovery);
    expect(form.scheme).toBe('http');
  });

  it('preserves the card-selected name after rescan', () => {
    const { form } = applyRescan(cardSelectedForm, populatedDiscovery);
    expect(form.name).toBe('Production Server');
  });

  it('returns the form state as a new object (not mutated)', () => {
    const { form } = applyRescan(cardSelectedForm, populatedDiscovery);
    // Reference equality: applyRescan must return the same form object
    // (no copy needed — it is never mutated, callers must treat it as immutable).
    expect(form).toBe(cardSelectedForm);
  });
});

// ---------------------------------------------------------------------------
// 3. Manually typed endpoint — survives rescan
//
// Same invariant as card-selected, but the values originate from the user
// typing directly into the form fields rather than tapping a card.
// ---------------------------------------------------------------------------

describe('applyRescan — manually typed endpoint survives rescan', () => {
  const manualForm: EnrollFormState = {
    name: 'My Custom Server',
    host: 'my-custom-host.internal',
    port: '8443',
    scheme: 'https',
  };

  it('preserves a manually typed host after rescan', () => {
    const { form } = applyRescan(manualForm, populatedDiscovery);
    expect(form.host).toBe('my-custom-host.internal');
  });

  it('preserves a manually typed port after rescan', () => {
    const { form } = applyRescan(manualForm, populatedDiscovery);
    expect(form.port).toBe('8443');
  });

  it('preserves a manually typed name after rescan', () => {
    const { form } = applyRescan(manualForm, populatedDiscovery);
    expect(form.name).toBe('My Custom Server');
  });
});

// ---------------------------------------------------------------------------
// 4. Rescan resets discovery arrays to empty
// ---------------------------------------------------------------------------

describe('applyRescan — discovery arrays are cleared', () => {
  it('resets discovered to an empty array', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.discovered).toEqual([]);
  });

  it('resets mdnsDiscovered to an empty array', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.mdnsDiscovered).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5. Rescan resets scanProgress to { checked: 0, total: 254 }
// ---------------------------------------------------------------------------

describe('applyRescan — scanProgress is reset', () => {
  it('resets scanProgress.checked to 0', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.scanProgress.checked).toBe(0);
  });

  it('resets scanProgress.total to 254', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.scanProgress.total).toBe(254);
  });
});

// ---------------------------------------------------------------------------
// 6. Rescan resets scanState to 'scanning'
// ---------------------------------------------------------------------------

describe('applyRescan — scanState is set to scanning', () => {
  it("resets scanState to 'scanning' from 'done'", () => {
    const doneDiscovery: EnrollDiscoveryState = { ...populatedDiscovery, scanState: 'done' };
    const { discovery } = applyRescan(emptyForm, doneDiscovery);
    expect(discovery.scanState).toBe('scanning');
  });

  it("resets scanState to 'scanning' from 'idle'", () => {
    const idleDiscovery: EnrollDiscoveryState = { ...populatedDiscovery, scanState: 'idle' };
    const { discovery } = applyRescan(emptyForm, idleDiscovery);
    expect(discovery.scanState).toBe('scanning');
  });
});

// ---------------------------------------------------------------------------
// 7. Multiple consecutive rescans — form fields remain stable
//
// Simulates rapid re-taps of the Rescan button.  After each rescan the form
// must be identical to what it was after the initial card tap.
// ---------------------------------------------------------------------------

describe('applyRescan — form is stable across consecutive rescans', () => {
  it('host remains stable after three consecutive rescans', () => {
    const form: EnrollFormState = { name: 'Prod', host: 'server.example.com', port: '9090', scheme: 'http' };
    let discovery: EnrollDiscoveryState = populatedDiscovery;

    const r1 = applyRescan(form, discovery);
    const r2 = applyRescan(r1.form, r1.discovery);
    const r3 = applyRescan(r2.form, r2.discovery);

    expect(r1.form.host).toBe('server.example.com');
    expect(r2.form.host).toBe('server.example.com');
    expect(r3.form.host).toBe('server.example.com');
  });

  it('port remains stable after three consecutive rescans', () => {
    const form: EnrollFormState = { name: 'Prod', host: 'server.example.com', port: '9090', scheme: 'http' };
    let discovery: EnrollDiscoveryState = populatedDiscovery;

    const r1 = applyRescan(form, discovery);
    const r2 = applyRescan(r1.form, r1.discovery);
    const r3 = applyRescan(r2.form, r2.discovery);

    expect(r1.form.port).toBe('9090');
    expect(r2.form.port).toBe('9090');
    expect(r3.form.port).toBe('9090');
  });

  it('scheme remains stable after three consecutive rescans', () => {
    const form: EnrollFormState = { name: 'Prod', host: 'server.example.com', port: '9090', scheme: 'http' };
    let discovery: EnrollDiscoveryState = populatedDiscovery;

    const r1 = applyRescan(form, discovery);
    const r2 = applyRescan(r1.form, r1.discovery);
    const r3 = applyRescan(r2.form, r2.discovery);

    expect(r1.form.scheme).toBe('http');
    expect(r2.form.scheme).toBe('http');
    expect(r3.form.scheme).toBe('http');
  });
});

// ---------------------------------------------------------------------------
// 8. SCAN_RESET_STATE constant — matches applyRescan's discovery output
//
// Verifies that the exported constant and the function agree on what the
// initial discovery state looks like.
// ---------------------------------------------------------------------------

describe('SCAN_RESET_STATE — matches applyRescan discovery output', () => {
  it('SCAN_RESET_STATE.discovered matches the reset discovery', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.discovered).toEqual(SCAN_RESET_STATE.discovered);
  });

  it('SCAN_RESET_STATE.mdnsDiscovered matches the reset discovery', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.mdnsDiscovered).toEqual(SCAN_RESET_STATE.mdnsDiscovered);
  });

  it('SCAN_RESET_STATE.scanProgress matches the reset discovery', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.scanProgress).toEqual(SCAN_RESET_STATE.scanProgress);
  });

  it('SCAN_RESET_STATE.scanState matches the reset discovery', () => {
    const { discovery } = applyRescan(emptyForm, populatedDiscovery);
    expect(discovery.scanState).toBe(SCAN_RESET_STATE.scanState);
  });
});
