# ⚠️ No test files in this directory

Expo Router's `require.context` scans **every file** in `app/` and bundles
them into the web build. Test files import `vitest`, which pulls in
`vite/module-runner` — a Node.js-only module that Metro cannot transform.
The result is a **silent web bundle crash and a white screen**.

## Where to put tests

| Location | Pattern |
|---|---|
| `artifacts/mobile/__tests__/` | `__tests__/**/*.test.ts` ✅ |
| `artifacts/mobile/lib/` | `lib/**/*.test.ts` ✅ |
| `artifacts/mobile/app/` | **never** ❌ |

Both `__tests__/` and `lib/` are included in `vitest.config.ts` and are
**not** scanned by Expo Router, so they are safe for test files.

The `metro.config.js` blockList contains a safety-net regex that prevents
`app/*.test.ts` files from crashing the bundler, but it does not fix the
broken test coverage — the file simply won't run at all. Always place tests
outside `app/`.
