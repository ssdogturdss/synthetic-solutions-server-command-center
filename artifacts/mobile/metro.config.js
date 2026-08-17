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
  // Block any _tmp_ directories that openai or similar packages create
  /node_modules\/openai_tmp_\d+\/.*/,
  /node_modules\/\.cache\/.*/,
];

module.exports = config;
