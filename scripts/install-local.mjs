#!/usr/bin/env node
/**
 * Build (unless --no-build) and install ONLY distributable AGY Theme Studio plugin
 * files into `~/.gemini/config/plugins/agy-theme-studio/` (or `--target=<dir>`).
 *
 * Never copies `node_modules`, `.git`, `src/`, `test/`, or `release/`,
 * and never reads, writes, or deletes `${PLUGIN_DATA}`.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

const IGNORED_NAMES = new Set([
  ".git",
  "node_modules",
  ".DS_Store",
  "Thumbs.db",
]);

function parseArgs(argv) {
  let targetDir = null;
  let noBuild = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-build" || arg === "--skip-build") {
      noBuild = true;
    } else if (arg.startsWith("--target=")) {
      targetDir = arg.slice("--target=".length).trim();
    } else if (arg === "--target" && i + 1 < argv.length) {
      targetDir = argv[i + 1].trim();
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/install-local.mjs [--target=<dir>] [--no-build]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const resolvedTarget = targetDir
    ? path.resolve(targetDir)
    : path.join(os.homedir(), ".gemini", "config", "plugins", "agy-theme-studio");

  return { targetDir: resolvedTarget, noBuild };
}

function runNpmBuild() {
  const isWin = process.platform === "win32";
  const result = isWin
    ? spawnSync(
        process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", "npm.cmd run build"],
        { cwd: projectRoot, stdio: "inherit" },
      )
    : spawnSync("npm", ["run", "build"], {
        cwd: projectRoot,
        stdio: "inherit",
      });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`npm run build failed with exit code ${result.status ?? 1}`);
  }
}

function copyFilteredDir(srcDir, destDir, { cleanDest = false } = {}) {
  if (cleanDest && existsSync(destDir)) {
    rmSync(destDir, { recursive: true, force: true });
  }
  mkdirSync(destDir, { recursive: true });
  cpSync(srcDir, destDir, {
    recursive: true,
    force: true,
    filter: (srcPath) => {
      const base = path.basename(srcPath);
      return !IGNORED_NAMES.has(base) && !base.endsWith(".tmp");
    },
  });
}

function main() {
  const { targetDir, noBuild } = parseArgs(process.argv.slice(2));

  if (!noBuild) {
    console.log("install-local: running npm run build...");
    runNpmBuild();
  }

  const requiredFiles = [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "LICENSE",
    "README.md",
    "assets/logo.svg",
  ];

  const optionalFiles = ["README.ru.md"];

  for (const rel of requiredFiles) {
    const abs = path.join(projectRoot, rel);
    if (!existsSync(abs)) {
      throw new Error(`Required distributable file is missing: ${rel}`);
    }
  }

  const distDir = path.join(projectRoot, "dist");
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new Error(
      "Build output directory dist/ is missing. Run `npm run build` first.",
    );
  }

  const skillsDir = path.join(projectRoot, "skills");
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) {
    throw new Error("Required distributable directory skills/ is missing.");
  }

  mkdirSync(targetDir, { recursive: true });

  const copied = [];

  for (const rel of requiredFiles) {
    const src = path.join(projectRoot, rel);
    const dest = path.join(targetDir, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(src, dest, { force: true });
    copied.push(rel);
  }

  for (const rel of optionalFiles) {
    const src = path.join(projectRoot, rel);
    if (existsSync(src)) {
      const dest = path.join(targetDir, rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      cpSync(src, dest, { force: true });
      copied.push(rel);
    }
  }

  copyFilteredDir(distDir, path.join(targetDir, "dist"), { cleanDest: true });
  copied.push("dist/");

  copyFilteredDir(skillsDir, path.join(targetDir, "skills"), {
    cleanDest: true,
  });
  copied.push("skills/");

  const bundledAssetsDir = path.join(projectRoot, "assets", "bundled");
  if (existsSync(bundledAssetsDir) && statSync(bundledAssetsDir).isDirectory()) {
    copyFilteredDir(
      bundledAssetsDir,
      path.join(targetDir, "assets", "bundled"),
      { cleanDest: true },
    );
    copied.push("assets/bundled/");
  }

  const themesDir = path.join(projectRoot, "themes");
  if (existsSync(themesDir) && statSync(themesDir).isDirectory()) {
    const entries = readdirSync(themesDir).filter(
      (name) => !IGNORED_NAMES.has(name),
    );
    if (entries.length > 0) {
      copyFilteredDir(themesDir, path.join(targetDir, "themes"), {
        cleanDest: false,
      });
      copied.push("themes/");
    }
  }

  console.log(`install-local: installed to ${targetDir}`);
  console.log(`install-local: synced ${copied.join(", ")}`);
}

main();
