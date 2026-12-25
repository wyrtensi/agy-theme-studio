import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MAX_SVG_BYTES, validateSvgXml } from "../src/engine/sanitizer.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

function parseSimpleFrontmatter(markdown: string): Record<string, string> | null {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return null;
  }
  const fields: Record<string, string> = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      return null;
    }
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, "");
    fields[key] = value;
  }
  return fields;
}

describe("Branding logo and bundled skill", () => {
  it("assets/logo.svg passes validateSvgXml, stays within 512 KiB, and has 256x256 viewBox", () => {
    const logoPath = path.join(projectRoot, "assets", "logo.svg");
    assert.equal(existsSync(logoPath), true, "assets/logo.svg must exist");

    const svg = readFileSync(logoPath, "utf8");
    const validation = validateSvgXml(svg);

    assert.equal(
      validation.ok,
      true,
      `assets/logo.svg failed validateSvgXml: ${validation.errors.join("; ")}`,
    );
    assert.ok(
      validation.byteLength > 0 && validation.byteLength <= MAX_SVG_BYTES,
      `assets/logo.svg byteLength ${validation.byteLength} out of bounds`,
    );
    assert.match(
      svg,
      /<svg\b[^>]*\bviewBox="0 0 256 256"/,
      'assets/logo.svg must declare viewBox="0 0 256 256"',
    );
    assert.match(
      svg,
      /<svg\b[^>]*\bwidth="256"/,
      'assets/logo.svg must declare width="256"',
    );
    assert.match(
      svg,
      /<svg\b[^>]*\bheight="256"/,
      'assets/logo.svg must declare height="256"',
    );
  });

  it("skills/agy-theme-studio/SKILL.md has valid YAML frontmatter and covers public MCP tools", () => {
    const skillPath = path.join(projectRoot, "skills", "agy-theme-studio", "SKILL.md");
    assert.equal(existsSync(skillPath), true, "skills/agy-theme-studio/SKILL.md must exist");

    const content = readFileSync(skillPath, "utf8");
    const frontmatter = parseSimpleFrontmatter(content);

    assert.ok(frontmatter, "SKILL.md must start with valid YAML frontmatter");
    assert.equal(frontmatter.name, "agy-theme-studio");
    assert.ok(
      frontmatter.description && frontmatter.description.length > 20,
      "SKILL.md frontmatter must include a descriptive summary",
    );

    const requiredTools = [
      "open_studio",
      "list_themes",
      "get_theme",
      "save_theme",
      "delete_theme",
      "apply_theme",
      "pin_theme",
      "unpin_theme",
      "trigger_effect",
      "export_theme",
      "import_theme",
      "import_local_plugins",
    ];
    for (const tool of requiredTools) {
      assert.ok(
        content.includes(tool),
        `SKILL.md should document public MCP tool "${tool}"`,
      );
    }

    assert.ok(
      content.includes("waterRippleUp"),
      "SKILL.md should document organic liquid waterRippleUp effect",
    );
    assert.ok(
      content.includes("seedsChanged"),
      "SKILL.md should remind agents about Apply when seedsChanged is true",
    );
  });

  it("distributable packaging scripts, CI workflow, and bilingual docs exist", () => {
    const requiredArtifacts = [
      "scripts/install-local.mjs",
      "scripts/package-zip.mjs",
      ".github/workflows/ci.yml",
      "README.md",
      "README.ru.md",
    ];
    for (const rel of requiredArtifacts) {
      assert.equal(
        existsSync(path.join(projectRoot, rel)),
        true,
        `${rel} must exist`,
      );
    }
  });
});
