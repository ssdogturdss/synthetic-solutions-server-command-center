/**
 * Pure helper functions extracted from the enroll screen so they can be
 * unit-tested without pulling in React Native or any native modules.
 */

/**
 * Decide what the name field should show after a discovery-card tap.
 *
 * Rules:
 *  - If the field already has non-whitespace content (the user typed
 *    something), keep it — never clobber a custom name.
 *  - If the card advertises a displayName AND the field is blank/whitespace,
 *    use the displayName.
 *  - Otherwise leave the field value unchanged.
 *
 * This mirrors the functional updater used in handleSelectServer:
 *   setName((prev) => resolvePrefilledName(prev, server.displayName))
 */
export function resolvePrefilledName(
  current: string,
  displayName: string | undefined,
): string {
  if (displayName && current.trim() === '') {
    return displayName;
  }
  return current;
}

// ---------------------------------------------------------------------------
// Rescan state model
// ---------------------------------------------------------------------------

/**
 * The slice of enroll-screen state that is reset at the start of every scan
 * (whether the initial auto-scan on mount or a user-triggered rescan).
 *
 * Form fields (name / host / port / scheme) are deliberately absent — they
 * are NEVER reset by a rescan so that values the user selected from a
 * discovery card, or typed manually, survive the scan cycle.
 *
 * `startScan` in enroll.tsx implements this contract with individual useState
 * setters.  This object is the canonical specification; the tests in
 * enroll.rescan.test.ts verify it.
 */
export const SCAN_RESET_STATE = {
  discovered: [] as unknown[],
  mdnsDiscovered: [] as unknown[],
  scanProgress: { checked: 0, total: 254 } as { checked: number; total: number },
  scanState: 'scanning' as 'idle' | 'scanning' | 'done',
} as const;

/** Form fields tracked by the enroll screen. */
export interface EnrollFormState {
  name: string;
  host: string;
  port: string;
  scheme: 'http' | 'https';
}

/** Discovery fields tracked by the enroll screen. */
export interface EnrollDiscoveryState {
  discovered: unknown[];
  mdnsDiscovered: unknown[];
  scanProgress: { checked: number; total: number };
  scanState: 'idle' | 'scanning' | 'done';
}

/**
 * Pure model of the rescan state transition.
 *
 * A rescan:
 *  - Resets all discovery fields to their initial values (empty arrays, zero
 *    progress, state = 'scanning').
 *  - Preserves the form state untouched — host, port, scheme, and name must
 *    survive regardless of whether they were auto-filled by a card tap or typed
 *    manually by the user.
 *
 * This function is the specification that `startScan` in enroll.tsx implements.
 * Tests in enroll.rescan.test.ts exercise it to guard against accidental
 * regressions that would reset user-entered connection details on rescan.
 */
export function applyRescan(
  form: EnrollFormState,
  _discovery: EnrollDiscoveryState,
): { form: EnrollFormState; discovery: EnrollDiscoveryState } {
  return {
    form, // preserved exactly — rescan must not touch form fields
    discovery: {
      discovered: [],
      mdnsDiscovered: [],
      scanProgress: { checked: 0, total: 254 },
      scanState: 'scanning',
    },
  };
}

// ---------------------------------------------------------------------------
// Card-tap endpoint pre-fill
// ---------------------------------------------------------------------------

/**
 * Decide what a connection field (host, port, or scheme) should show after a
 * discovery-card tap where management metadata is present.
 *
 * This is intentionally DIFFERENT from resolvePrefilledName.  Management
 * metadata is always authoritative for the routable endpoint: the agent
 * advertises the exact host/port/scheme that the cloud API server must use to
 * reach it through NGINX/TLS.  We therefore ALWAYS overwrite the current field
 * value with the advertised one — even if the user previously edited it.
 *
 * Design rationale:
 *  - Switching cards (tap A, then tap B) correctly updates all endpoint fields
 *    to card B's values; a guard would lock in card A's values, which is wrong.
 *  - If the user wants to customise the endpoint they can do so AFTER tapping
 *    the card — they're not locked out, just prompted with sane defaults.
 *  - Re-scanning and re-tapping (rescan → same server re-fires) replays the
 *    same advertised value, which is idempotent when nothing changed on the
 *    agent side.
 *
 * The `_current` parameter is accepted (and ignored) so that call sites look
 * structurally identical to resolvePrefilledName and the deliberate overwrite
 * decision is explicit and visible at the call site rather than hidden behind
 * a plain assignment.
 *
 * @param _current   The current field value — intentionally unused.
 * @param advertised The value from the server's management metadata.
 */
export function resolvePrefilledEndpoint(
  _current: string,
  advertised: string,
): string {
  return advertised;
}
