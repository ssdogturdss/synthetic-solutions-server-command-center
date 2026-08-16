import * as esbuild from "esbuild";

await esbuild.build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  outfile: "dist/index.mjs",
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: true,
  external: [
    "dockerode",
    "systeminformation",
    "@mapbox/node-pre-gyp",
    "node-gyp",
    "bufferutil",
    "utf-8-validate",
  ],
});

await esbuild.build({
  entryPoints: ["src/cli/enroll.ts"],
  bundle: true,
  outfile: "dist/enroll.mjs",
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: true,
});
