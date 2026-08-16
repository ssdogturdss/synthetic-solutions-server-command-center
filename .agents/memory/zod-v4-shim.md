---
name: Zod v4 codegen shim
description: orval 8.x generates zod v4 API syntax but the catalog uses zod@3.25.x whose default export is v3.
---

## The rule
After every `pnpm --filter @workspace/api-spec run codegen`, the script `lib/api-spec/patch-zod-import.mjs` rewrites `import * as zod from 'zod'` → `import * as zod from 'zod/v4'` in the generated `lib/api-zod/src/generated/api.ts`. The `codegen` npm script already chains this automatically.

**Why:** orval 8.23.0 generates `zod.int()`, `zod.email()`, `zod.looseObject()` (Zod v4 API). The workspace catalog has `zod@3.25.76` (bridge release) whose default export is still the v3 API. Zod stable v4 only exists as beta versions; upgrading the catalog to v4 is blocked until stable.

**How to apply:** Do NOT change the `codegen` script in `lib/api-spec/package.json` without also ensuring the import patch runs. Also, `lib/api-zod/tsconfig.json` has `paths` aliasing `zod` → `zod/v4` for TypeScript type-checking. Both must stay in sync.
