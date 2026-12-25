#!/usr/bin/env node
/**
 * Package clean distributable AGY Theme Studio plugin files into
 * `release/agy-theme-studio-v<version>.zip` so GitHub releases unpack directly
 * into `~/.gemini/config/plugins/` -> `~/.gemini/config/plugins/agy-theme-studio/`.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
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
  let noBuild = false;
  let outPath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-build" || arg === "--skip-build") {
      noBuild = true;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length).trim();
    } else if (arg === "--out" && i + 1 < argv.length) {
      outPath = argv[i + 1].trim();
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/package-zip.mjs [--out=<zip-path>] [--no-build]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { noBuild, outPath };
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

function copyFilteredDir(srcDir, destDir) {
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

function escapePsSingleQuoted(value) {
  return value.replace(/'/g, "''");
}

function createZipArchive(stagingRoot, folderName, outputZipPath) {
  mkdirSync(path.dirname(outputZipPath), { recursive: true });
  if (existsSync(outputZipPath)) {
    rmSync(outputZipPath, { force: true });
  }

  if (process.platform === "win32") {
    const sourcePath = path.join(stagingRoot, folderName);
    // Use .NET ZipArchive via PowerShell so entry paths always use ZIP-spec
    // forward slashes (compatible with Windows, macOS, and Linux unzip tools).
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.IO.Compression",
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      `$src = '${escapePsSingleQuoted(sourcePath)}'`,
      `$dest = '${escapePsSingleQuoted(outputZipPath)}'`,
      `$prefix = '${escapePsSingleQuoted(folderName)}'`,
      "$zip = [System.IO.Compression.ZipFile]::Open($dest, [System.IO.Compression.ZipArchiveMode]::Create)",
      "try {",
      "  Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object {",
      "    $rel = $_.FullName.Substring($src.Length + 1).Replace('\\', '/')",
      "    $entryName = \"$prefix/$rel\"",
      "    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null",
      "  }",
      "} finally {",
      "  $zip.Dispose()",
      "}",
    ].join("; ");
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { cwd: stagingRoot, stdio: "inherit" },
    );
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(
        `PowerShell zip packaging failed with exit code ${result.status ?? 1}`,
      );
    }
    return;
  }

  const result = spawnSync("zip", ["-r", "-q", outputZipPath, folderName], {
    cwd: stagingRoot,
    stdio: "inherit",
  });
  if (result.error) {
    throw new Error(
      `Failed to run zip utility: ${result.error.message}. Ensure 'zip' is installed.`,
    );
  }
  if (result.status !== 0) {
    throw new Error(`zip failed with exit code ${result.status ?? 1}`);
  }
}

function main() {
  const { noBuild, outPath } = parseArgs(process.argv.slice(2));

  if (!noBuild) {
    console.log("package-zip: running npm run build...");
    runNpmBuild();
  }

  const pluginJson = JSON.parse(
    readFileSync(path.join(projectRoot, "plugin.json"), "utf8"),
  );
  const pluginName = pluginJson.name || "agy-theme-studio";
  const version = pluginJson.version;
  if (!version || typeof version !== "string") {
    throw new Error("plugin.json is missing a valid version field");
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
    if (!existsSync(path.join(projectRoot, rel))) {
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

  const outputZip = outPath
    ? path.resolve(outPath)
    : path.join(projectRoot, "release", `${pluginName}-v${version}.zip`);

  const stagingRoot = mkdtempSync(path.join(os.tmpdir(), "agy-theme-studio-pkg-"));
  const pluginStageDir = path.join(stagingRoot, pluginName);

  try {
    mkdirSync(pluginStageDir, { recursive: true });

    for (const rel of requiredFiles) {
      const src = path.join(projectRoot, rel);
      const dest = path.join(pluginStageDir, rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      cpSync(src, dest, { force: true });
    }

    for (const rel of optionalFiles) {
      const src = path.join(projectRoot, rel);
      if (existsSync(src)) {
        const dest = path.join(pluginStageDir, rel);
        mkdirSync(path.dirname(dest), { recursive: true });
        cpSync(src, dest, { force: true });
      }
    }

    copyFilteredDir(distDir, path.join(pluginStageDir, "dist"));
    copyFilteredDir(skillsDir, path.join(pluginStageDir, "skills"));

    const bundledAssetsDir = path.join(projectRoot, "assets", "bundled");
    if (
      existsSync(bundledAssetsDir) &&
      statSync(bundledAssetsDir).isDirectory()
    ) {
      copyFilteredDir(
        bundledAssetsDir,
        path.join(pluginStageDir, "assets", "bundled"),
      );
    }

    const themesDir = path.join(projectRoot, "themes");
    if (existsSync(themesDir) && statSync(themesDir).isDirectory()) {
      const entries = readdirSync(themesDir).filter(
        (name) => !IGNORED_NAMES.has(name),
      );
      if (entries.length > 0) {
        copyFilteredDir(themesDir, path.join(pluginStageDir, "themes"));
      }
    }

    createZipArchive(stagingRoot, pluginName, outputZip);
    const sizeKiB = (statSync(outputZip).size / 1024).toFixed(1);
    console.log(`package-zip: created ${outputZip} (${sizeKiB} KiB)`);
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}

main();
