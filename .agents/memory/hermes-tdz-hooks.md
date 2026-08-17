---
name: Hermes TDZ in React hooks
description: Referencing a const/let (e.g. from useCallback) in a useEffect dependency array placed BEFORE the declaration crashes with "Cannot access uninitialized variable" in Hermes.
---

# Hermes Temporal Dead Zone with React Hooks

## The Rule
React hook declarations (`useCallback`, `useMemo`, etc.) create `const` bindings that are subject to TDZ. If a `useEffect` placed **earlier** in the component body lists one of those consts in its dependency array, Hermes evaluates the array immediately and hits the TDZ → "Cannot access uninitialized variable" crash.

**Why:** Hermes enforces strict TDZ semantics. The React Compiler also intensifies this. The crash only happens in the mobile runtime, not in Jest or web (V8 is more lenient).

## How to Apply
- Any time you add a new `useEffect` that depends on a hook value, ensure the `useEffect` is placed **after** the hook that produces that value in the component's source order.
- If the value is produced by a `useCallback` on line N, the `useEffect([..., value])` must appear on line > N.
- If you need to wire up a side-effect to a callback defined later, add a *separate* `useEffect` placed after the `useCallback` — don't merge it into an earlier effect with an empty deps array.

## Example (the bug pattern)
```tsx
// ❌ CRASH in Hermes — refreshAccessToken not yet declared
useEffect(() => {
  setApiTokenRefresher(() => refreshAccessToken());
}, [refreshAccessToken]); // ← TDZ: refreshAccessToken read here

const refreshAccessToken = useCallback(async () => { ... }, []);
```

## Correct Fix
```tsx
// Original effect stays at line 65 with empty deps
useEffect(() => {
  setApiTokenGetter(() => tokenRef.current);
}, []);

// refreshAccessToken declared at line 82
const refreshAccessToken = useCallback(async () => { ... }, []);

// Separate effect AFTER the declaration — safe
useEffect(() => {
  setApiTokenRefresher(() => refreshAccessToken());
}, [refreshAccessToken]);
```

## Context
- Discovered in `artifacts/mobile/context/AuthContext.tsx` when wiring `setApiTokenRefresher`.
- The crash surfaced as "Something went wrong / Cannot access uninitialized variable" full-screen error in Expo Go.
