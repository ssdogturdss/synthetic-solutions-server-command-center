const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const workspaceRoot = path.resolve(__dirname, '../..');
const projectRoot = __dirname;

const config = getDefaultConfig(projectRoot);

// Watch monorepo root for workspace packages
config.watchFolders = [workspaceRoot];

// Make Metro aware of both the project and workspace node_modules
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Ensure Metro can resolve workspace packages
config.resolver.disableHierarchicalLookup = false;

// Block temp directories that OpenAI (and other packages) create during install.
// These are cleaned up post-install, causing Metro's file watcher to fail.
const originalBlockList = config.resolver.blockList ?? [];
const blockListEntries = Array.isArray(originalBlockList)
  ? originalBlockList
  : [originalBlockList];

config.resolver.blockList = [
  ...blockListEntries,
  // Block temp directories that packages (openai, pnpm) create then delete during install
  /node_modules\/openai_tmp_\d+\/.*/,
  /node_modules\/\.cache\/.*/,
  // pnpm install temp dirs (created and deleted during package operations)
  /\.local\/share\/pnpm\/_tmp_.*/,
  /node_modules\/\.pnpm\/_tmp_.*/,
  // Package-specific tmp dirs created during install (e.g. expo-application_tmp_NNN)
  /node_modules\/\.pnpm\/.*_tmp_\d+.*/,
  // Vite internals use dynamic import(filepath) which Metro cannot transform.
  // Blocking the entire dist/node/ subtree prevents the bundler crash on web.
  /node_modules\/\.pnpm\/vite@.*\/node_modules\/vite\/dist\/node\/.*/,
  /node_modules\/vite\/dist\/node\/.*/,
  // vitest is a Node.js-only test runner. Expo Router's require.context picks up
  // *.test.ts files from app/ and pulls in vitest → vite/module-runner, crashing
  // the web bundle. Block vitest and all test files inside app/ from bundling.
  //
  // ⚠️  WARNING: Do NOT place test files (*.test.ts / *.test.tsx) inside
  // artifacts/mobile/app/. Expo Router scans that directory and bundles every
  // file it finds. Test files import vitest which is Node.js-only and crashes
  // the Metro web bundler. Put all tests in artifacts/mobile/__tests__/ or
  // artifacts/mobile/lib/ instead. The blockList below is a safety net, not a
  // licence to put tests in app/.
  /node_modules\/\.pnpm\/vitest.*/,
  /node_modules\/vitest\/.*/,
  /artifacts\/mobile\/app\/.*\.test\.(ts|tsx|js|jsx)$/,
];

module.exports = config;
