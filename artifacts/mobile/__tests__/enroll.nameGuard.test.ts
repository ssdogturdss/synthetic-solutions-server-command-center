/**
 * Unit tests for the name pre-fill guard in the enroll screen.
 *
 * Covers the contract of `resolvePrefilledName`, which backs the
 * `handleSelectServer` callback in enroll.tsx:
 *
 *  1. Empty field  → pre-fills with the card's displayName
 *  2. Non-empty field (user typed something) → keeps the user's value
 *  3. Whitespace-only field → treated as empty, pre-fills with displayName
 *  4. No displayName on card → field is left unchanged regardless of content
 *  5. Rescan / re-discovery / re-tap flow:
 *     - First tap pre-fills the name
 *     - Rescan clears mDNS results (mdnsDiscovered → []) and restarts discovery
 *     - When the same server re-fires onFound, upsertMdnsServer updates state
 *     - If the user has since typed a custom name, tapping the re-discovered
 *       card again must NOT overwrite the custom name
 */

import { describe, it, expect } from 'vitest';
import { resolvePrefilledName } from '../lib/enrollHelpers';

// ---------------------------------------------------------------------------
// 1. Empty field — should be pre-filled with the card's displayName
// ---------------------------------------------------------------------------

describe('resolvePrefilledName — empty name field', () => {
  it('fills an empty field with the card displayName', () => {
    expect(resolvePrefilledName('', 'Production Server')).toBe('Production Server');
  });

  it('fills an empty field when displayName contains spaces', () => {
    expect(resolvePrefilledName('', 'My Dev Box')).toBe('My Dev Box');
  });
});

// ---------------------------------------------------------------------------
// 2. Non-empty field (user typed something) — must not be overwritten
// ---------------------------------------------------------------------------

describe('resolvePrefilledName — non-empty name field', () => {
  it('keeps the existing value when the user has typed a custom name', () => {
    expect(resolvePrefilledName('My Custom Name', 'Production Server')).toBe('My Custom Name');
  });

  it('keeps the existing value even when it matches the card displayName', () => {
    // This is a no-op case but must remain stable.
    expect(resolvePrefilledName('Production Server', 'Production Server')).toBe('Production Server');
  });

  it('keeps the existing value when it differs from the new card displayName', () => {
    // User tapped card A (filled "Server A"), then taps card B — name must stay.
    expect(resolvePrefilledName('Server A', 'Server B')).toBe('Server A');
  });
});

// ---------------------------------------------------------------------------
// 3. Whitespace-only field — treated as empty, should be pre-filled
// ---------------------------------------------------------------------------

describe('resolvePrefilledName — whitespace-only field', () => {
  it('treats a spaces-only field as empty and fills it', () => {
    expect(resolvePrefilledName('   ', 'Production Server')).toBe('Production Server');
  });

  it('treats a tab-only field as empty and fills it', () => {
    expect(resolvePrefilledName('\t', 'Production Server')).toBe('Production Server');
  });

  it('treats a newline-only field as empty and fills it', () => {
    expect(resolvePrefilledName('\n', 'Production Server')).toBe('Production Server');
  });
});

// ---------------------------------------------------------------------------
// 4. No displayName on card — field must remain unchanged
// ---------------------------------------------------------------------------

describe('resolvePrefilledName — card has no displayName', () => {
  it('leaves an empty field unchanged when card has no displayName', () => {
    expect(resolvePrefilledName('', undefined)).toBe('');
  });

  it('leaves a non-empty field unchanged when card has no displayName', () => {
    expect(resolvePrefilledName('My Server', undefined)).toBe('My Server');
  });

  it('leaves a whitespace-only field unchanged when card has no displayName', () => {
    expect(resolvePrefilledName('   ', undefined)).toBe('   ');
  });
});

// ---------------------------------------------------------------------------
// 5. Rescan → re-discovery → re-tap flow
//
// Simulates the sequence:
//   a) User opens enroll screen — first mDNS 'resolved' fires → tap pre-fills
//   b) User taps "Rescan" — mdnsDiscovered resets, mDNS browser restarts
//   c) Same server re-advertises → onFound fires again
//   d) User has typed a custom name in the interim — re-tapping must not overwrite
// ---------------------------------------------------------------------------

describe('resolvePrefilledName — rescan re-tap flow', () => {
  it('pre-fills an empty field on the first card tap (initial discovery)', () => {
    const nameAfterFirstTap = resolvePrefilledName('', 'Production Server');
    expect(nameAfterFirstTap).toBe('Production Server');
  });

  it('keeps the pre-filled value unchanged on a second tap (no user edit)', () => {
    // After first tap the field holds 'Production Server'.
    // A rescan fires the same card again — if the user has not edited the name,
    // a second tap should be idempotent.
    const nameAfterFirstTap = resolvePrefilledName('', 'Production Server');
    const nameAfterSecondTap = resolvePrefilledName(nameAfterFirstTap, 'Production Server');
    expect(nameAfterSecondTap).toBe('Production Server');
  });

  it('does NOT overwrite a custom name typed after the first tap', () => {
    // Sequence:
    //   1. First tap → field was empty → resolves to 'Production Server'
    //   2. User edits field to 'My Custom Label'
    //   3. Rescan fires, same server re-discovered
    //   4. User taps the card again (or re-tap triggered programmatically)
    //   → name must stay 'My Custom Label'
    const nameAfterFirstTap = resolvePrefilledName('', 'Production Server');
    expect(nameAfterFirstTap).toBe('Production Server'); // sanity check

    const userEditedName = 'My Custom Label';
    const nameAfterRescanTap = resolvePrefilledName(userEditedName, 'Production Server');
    expect(nameAfterRescanTap).toBe('My Custom Label');
  });

  it('does NOT overwrite a custom name when a different card is re-discovered after rescan', () => {
    // User tapped card A → 'Server A' filled.
    // User edited name to 'My Rename'.
    // Rescan discovers a different server (card B) and user taps it.
    const userEditedName = 'My Rename';
    const nameAfterCardBTap = resolvePrefilledName(userEditedName, 'Server B');
    expect(nameAfterCardBTap).toBe('My Rename');
  });

  it('pre-fills from a re-discovered card if the user cleared the field after the first tap', () => {
    // User tapped card → pre-filled → then manually cleared the field → rescan fires.
    // Tapping the card again should re-fill since the field is now empty.
    const nameAfterClear = ''; // user cleared
    const nameAfterRescanTap = resolvePrefilledName(nameAfterClear, 'Production Server');
    expect(nameAfterRescanTap).toBe('Production Server');
  });
});
