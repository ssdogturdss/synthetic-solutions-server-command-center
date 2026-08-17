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
  // Vite's internal Node.js module runner uses dynamic import(filepath) which
  // Metro cannot transform. Block vite/dist/node so it is never pulled into an
  // Expo web bundle. Vite is a build tool for the web-admin — not for Metro.
  /node_modules\/\.pnpm\/vite@[^/]+\/node_modules\/vite\/dist\/node\/.*/,
  /node_modules\/vite\/dist\/node\/.*/,
];

module.exports = config;
