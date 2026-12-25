#!/usr/bin/env node
/**
 * Cross-platform test entry point.
 *
 * Explicitly enumerates `test/*.test.ts` so Windows cmd.exe / PowerShell
 * runners behave identically to POSIX shells.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const testDir = path.join(projectRoot, "test");

if (!existsSync(testDir)) {
  console.error("run-tests: test/ directory not found");
  process.exit(1);
}

const files = readdirSync(testDir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  .map((name) => path.join(testDir, name));

if (files.length === 0) {
  console.error("run-tests: no *.test.ts files found in test/");
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", ...files],
  { cwd: projectRoot, stdio: "inherit" },
);

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
