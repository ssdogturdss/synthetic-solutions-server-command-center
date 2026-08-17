---
name: Metro Vite blockList
description: Two regex entries in metro.config.js that must never be removed — their absence causes a hard Metro web bundling crash.
---

# Metro Vite blockList — must not be removed

## The rule
`artifacts/mobile/metro.config.js` must always include these two blockList entries:

```js
/node_modules\/\.pnpm\/vite@.*\/node_modules\/vite\/dist\/node\/.*/,
/node_modules\/vite\/dist\/node\/.*/,
```

**Why:** Vite's internal `dist/node/module-runner.js` contains a bare `import(filepath)` dynamic import. Metro cannot transform this syntax and crashes with:
```
Error: .../vite/dist/node/module-runner.js:Invalid call at line 916: import(filepath)
```
The crash affects Expo web bundling (`expo start --web` / `--localhost`). Native (Expo Go) is unaffected.

**How to apply:** Any time `metro.config.js` is touched by a task agent merge or refactor, verify these two patterns are still present in `config.resolver.blockList`. If missing, re-add them and restart the `artifacts/mobile: expo` workflow.

**History:** This has been dropped twice by task agent merges (#67–#78 era). It is easy to overlook because the entries appear alongside unrelated temp-dir blockList patterns.
