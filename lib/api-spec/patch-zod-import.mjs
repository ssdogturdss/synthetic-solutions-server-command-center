/**
 * Post-codegen patch: Replace `import * as zod from 'zod'`
 * with `import * as zod from 'zod/v4'` in the generated api-zod file.
 *
 * This is necessary because orval 8.x generates Zod v4 API syntax
 * (zod.int(), zod.email(), zod.looseObject()) but targets the default
 * 'zod' import which resolves to the v3 API in zod@3.25.x.
 */
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const apiFile = resolve(__dirname, "../api-zod/src/generated/api.ts");

if (!existsSync(apiFile)) {
  console.warn("patch-zod-import: generated api.ts not found, skipping");
  process.exit(0);
}

let src = readFileSync(apiFile, "utf8");
const before = `import * as zod from 'zod';`;
const after = `import * as zod from 'zod/v4';`;

if (src.includes(before)) {
  src = src.replace(before, after);
  writeFileSync(apiFile, src, "utf8");
  console.log("patch-zod-import: replaced 'zod' import with 'zod/v4'");
} else if (src.includes(after)) {
  console.log("patch-zod-import: already using 'zod/v4', no change needed");
} else {
  console.warn("patch-zod-import: could not find zod import to patch");
}
