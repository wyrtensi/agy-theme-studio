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

export default defineConfig({
  root: resolve(projectRoot, "src/ui"),
  plugins: [viteSingleFile(), cleanSingleFileOutput()],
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
