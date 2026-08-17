---
name: Metro Vite blockList
description: Two regex entries in metro.config.js that must never be removed — their absence causes a hard Metro web bundling crash.
---

# Metro Vite blockList — must not be removed

## The rule
`artifacts/mobile/metro.config.js` must always include ALL of these blockList entries:

```js
// Vite internals — dynamic import(filepath) Metro cannot transform
/node_modules\/\.pnpm\/vite@.*\/node_modules\/vite\/dist\/node\/.*/,
/node_modules\/vite\/dist\/node\/.*/,
// vitest — Node.js-only test runner pulled in by test files in app/
/node_modules\/\.pnpm\/vitest.*/,
/node_modules\/vitest\/.*/,
// Test files in app/ — Expo Router require.context picks them up and
// bundles them, pulling in vitest → vite/module-runner → crash
/artifacts\/mobile\/app\/.*\.test\.(ts|tsx|js|jsx)$/,
```

**Why (Vite):** Vite's internal `dist/node/module-runner.js` contains a bare `import(filepath)` dynamic import. Metro cannot transform this and crashes:
```
Error: .../vite/dist/node/module-runner.js:Invalid call at line 916: import(filepath)
```

**Why (vitest + test files):** Expo Router's `require.context` scans the entire `app/` directory and picks up `*.test.ts` files placed there by task agents. These files `import 'vitest'`, which in turn imports `vite/module-runner`, triggering the same crash. Blocking vitest and the test files themselves cuts the import chain.

The crash shows up as a white screen in the Expo web preview (the bundle silently fails).

**How to apply:** Any time `metro.config.js` is touched by a task agent merge or refactor, verify all five patterns above are still present in `config.resolver.blockList`. If any are missing, re-add them and restart the `artifacts/mobile: expo` workflow.

**History:** Dropped multiple times by task agent merges. Easy to overlook because entries sit alongside unrelated temp-dir patterns. The long-term fix is to move `app/*.test.ts` files to `lib/` or a `__tests__/` directory outside `app/`.
