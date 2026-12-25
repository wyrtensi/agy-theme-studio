#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

const targets = [
  {
    name: "server",
    entry: resolve(projectRoot, "src/server/index.ts"),
    outfile: resolve(projectRoot, "dist/server.mjs"),
  },
  {
    name: "hook",
    entry: resolve(projectRoot, "src/hook/index.ts"),
    outfile: resolve(projectRoot, "dist/hook.mjs"),
  },
];

let builtCount = 0;

for (const target of targets) {
  if (!existsSync(target.entry)) {
    console.log(`build: skipping ${target.name} (${target.entry} does not exist yet)`);
    continue;
  }

  await build({
    entryPoints: [target.entry],
    outfile: target.outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    // `node:sqlite` ships with Node >= 22.5 and is loaded lazily with a
    // graceful fallback on older Node versions, so keep it external.
    external: ["node:sqlite"],
    sourcemap: false,
    legalComments: "none",
    logLevel: "info",
    banner: {
      js: "import { createRequire as __tsCreateRequire } from 'node:module'; const require = __tsCreateRequire(import.meta.url);",
    },
  });
  builtCount += 1;
}

if (builtCount === 0) {
  console.log("build: no entrypoints found yet");
}
