#!/usr/bin/env node
/**
 * check-no-tests-in-app.js
 *
 * Errors if any *.test.ts / *.test.tsx / *.test.js / *.test.jsx file exists
 * inside artifacts/mobile/app/.
 *
 * Why this matters:
 *   Expo Router's require.context bundles EVERY file found in app/.
 *   Test files import vitest → vite/module-runner, a Node.js-only module that
 *   Metro cannot transform. The result is a silent web-bundle crash and a
 *   white screen. Metro's blockList is a safety net, not a licence to put
 *   tests there — the file simply won't run at all.
 *
 * Where tests belong:
 *   artifacts/mobile/__tests__/**  ✅
 *   artifacts/mobile/lib/**        ✅
 *   artifacts/mobile/app/**        ❌  (never)
 */

const fs = require('fs');
const path = require('path');

const TEST_PATTERN = /\.test\.(ts|tsx|js|jsx)$/;
const APP_DIR = path.resolve(__dirname, '..', 'app');

/** Recursively collect files matching the test pattern. */
function findTestFiles(dir, found = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found; // directory doesn't exist — nothing to check
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findTestFiles(fullPath, found);
    } else if (entry.isFile() && TEST_PATTERN.test(entry.name)) {
      found.push(fullPath);
    }
  }
  return found;
}

const violations = findTestFiles(APP_DIR);

if (violations.length === 0) {
  console.log('✅  No test files found in app/ — all good.');
  process.exit(0);
} else {
  console.error('');
  console.error('❌  Test files must NOT be placed inside artifacts/mobile/app/');
  console.error('');
  console.error('    Expo Router\'s require.context bundles every file in app/.');
  console.error('    Test files import vitest → vite/module-runner (Node.js-only),');
  console.error('    which crashes the Metro web bundler and produces a white screen.');
  console.error('');
  console.error('    Move these files to one of the safe locations:');
  console.error('      • artifacts/mobile/__tests__/   (pattern: __tests__/**/*.test.ts)');
  console.error('      • artifacts/mobile/lib/         (pattern: lib/**/*.test.ts)');
  console.error('');
  console.error('    Offending file(s):');
  for (const f of violations) {
    const rel = path.relative(path.resolve(__dirname, '..', '..', '..'), f);
    console.error(`      - ${rel}`);
  }
  console.error('');
  process.exit(1);
}
