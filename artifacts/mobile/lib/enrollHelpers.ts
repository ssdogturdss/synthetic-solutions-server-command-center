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
