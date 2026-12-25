import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const outDir = resolve(projectRoot, "dist/ui");

function cleanSingleFileOutput() {
  return {
    name: "agy-theme-studio:clean-singlefile",
    buildStart() {
      rmSync(resolve(outDir, "index.html"), { force: true });
    },
    closeBundle() {
      if (!existsSync(resolve(outDir, "index.html"))) {
        throw new Error("agy-theme-studio: vite did not emit dist/ui/index.html");
      }
      for (const name of ["assets", "chunks"]) {
        const leftover = resolve(outDir, name);
        if (existsSync(leftover)) {
          rmSync(leftover, { recursive: true, force: true });
        }
      }
    },
  };
}

function minifyGlslChunk(chunk: string): string {
  return chunk
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/[^\n]*$/, "").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function minifyGlslTemplates() {
  return {
    name: "agy-theme-studio:minify-glsl",
    transform(code: string, id: string) {
      const cleanId = id.split("?")[0];
      if (!code.includes("#version 300 es") || !/\.(?:ts|js|mjs)$/.test(cleanId)) {
        return null;
      }
      const next = code.replace(/`(\s*#version 300 es[\s\S]*?)`/g, (_full, body: string) => {
        const parts = body.split(/(\$\{[^}]*\})/);
        let out = "";
        for (let i = 0; i < parts.length; i += 1) {
          const part = parts[i];
          if (i % 2 === 1) {
            out += part;
            continue;
          }
          const hadLeadingNl = /^\s*\r?\n/.test(part);
          const hadTrailingNl = /\r?\n\s*$/.test(part);
          const min = minifyGlslChunk(part);
          if (!min) {
            if (hadLeadingNl || hadTrailingNl) out += "\n";
          } else {
            out += `${hadLeadingNl && out.length > 0 && !out.endsWith("\n") ? "\n" : ""}${min}${hadTrailingNl ? "\n" : ""}`;
          }
        }
        return `\`${out.endsWith("\n") ? out : `${out}\n`}\``;
      });
      return next === code ? null : { code: next, map: null };
    },
  };
}

export default defineConfig({
  root: resolve(projectRoot, "src/ui"),
  plugins: [minifyGlslTemplates(), viteSingleFile(), cleanSingleFileOutput()],
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    modulePreload: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: resolve(projectRoot, "src/ui/index.html"),
    },
  },
});
