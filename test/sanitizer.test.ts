import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  checkReadabilityGuard,
  validateRasterAsset,
  validateSvgFragment,
  validateSvgXml,
} from "../src/engine/sanitizer.ts";
import type { ThemeRecipe } from "../src/shared/types.ts";

function makeMinimalRecipe(): ThemeRecipe {
  return {
    schemaVersion: 1,
    id: "guard-test",
    name: "Guard Test",
    mode: "dark",
    description: "Test readability guard",
    tags: [],
    builtIn: false,
    revision: 1,
    createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    seeds: {
      background: "#0c0e16",
      foreground: "#eaedf7",
      primary: "#6c8cff",
      primaryForeground: "#090c14",
      codeForeground: "#dde6ff",
      sidebar: "#090b12",
      card: "#141826",
      homeGlow: "#4c6ef528",
      border: "#2a314888",
      cardBorder: "#323b56aa",
      link: "#7da2ff",
      success: "#4ade80",
      warning: "#fbbf24",
      error: "#f87171",
    },
    syntax: {
      comment: "#8b95b5",
      punctuation: "#a0abc8",
      property: "#7dd3fc",
      deleted: "#f87171",
      inserted: "#4ade80",
      tag: "#f472b6",
      constant: "#c084fc",
      number: "#fbbf24",
      string: "#86efac",
      attrName: "#93c5fd",
      builtin: "#67e8f9",
      operator: "#cbd5e1",
      variable: "#e2e8f0",
      attrValue: "#fde047",
      keyword: "#a78bfa",
      function: "#60a5fa",
      className: "#f9a8d4",
      regex: "#fda4af",
    },
    surfaces: {
      home: { enabled: true, opacity: 1, rendering: "auto", mode: "layered", layers: [] },
      chat: { enabled: true, opacity: 1, rendering: "auto", mode: "layered", layers: [] },
      chatColumn: { enabled: false, opacity: 1, rendering: "auto", mode: "layered", layers: [] },
    },
    triggers: {},
  };
}

describe("SVG XML & security sanitizer", () => {
  it("accepts valid root-viewBox-less SVG with SMIL animate, @media, and internal url(#id)", () => {
    const validSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="g1" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#6c8cff" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#6c8cff" stop-opacity="0"/>
    </radialGradient>
    <mask id="waveMask">
      <rect width="100%" height="100%" fill="#000"/>
      <rect x="-20%" width="20%" height="100%" fill="#fff">
        <animate attributeName="x" from="-20%" to="120%" dur="12s" repeatCount="indefinite"/>
      </rect>
    </mask>
  </defs>
  <style>
    .glow { fill: url(#g1); }
    @media (prefers-reduced-motion: reduce) {
      .wave { display: none; }
    }
    @media (max-width: 640px) {
      .side { opacity: 0.4; }
    }
  </style>
  <!-- XML comment with & is fine -->
  <rect class="glow" width="100%" height="100%"/>
  <rect class="wave" width="100%" height="100%" mask="url(#waveMask)"/>
</svg>`;

    const res = validateSvgXml(validSvg);
    assert.equal(res.ok, true, res.errors.join("; "));
    assert.equal(res.errors.length, 0);
    assert.ok(res.byteLength > 0);
  });

  it("rejects DOCTYPE, ENTITY, script, event handlers, foreignObject, and external URLs", () => {
    const cases: Array<[string, string]> = [
      [
        "DOCTYPE",
        `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>`,
      ],
      [
        "script",
        `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
      ],
      [
        "onload handler",
        `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>`,
      ],
      [
        "foreignObject",
        `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><div/></foreignObject></svg>`,
      ],
      [
        "external https href",
        `<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/x.png" width="10" height="10"/></svg>`,
      ],
      [
        "external file xlink:href",
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="file:///etc/passwd" width="10" height="10"/></svg>`,
      ],
      [
        "external CSS url()",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { background: url(https://evil.test/bg.png); }</style></svg>`,
      ],
      [
        "javascript href",
        `<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>`,
      ],
      [
        "external CSS url() inside CDATA",
        `<svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[.a { fill: url(https://evil.test/a.svg); }]]></style></svg>`,
      ],
      [
        "CSS @import",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://evil.test/a.css");</style></svg>`,
      ],
    ];

    for (const [label, svg] of cases) {
      const res = validateSvgXml(svg);
      assert.equal(res.ok, false, `expected ${label} to be rejected`);
      assert.ok(res.errors.length > 0);
    }
  });

  it("rejects raw unescaped ampersands in <style> or text, unbalanced tags, wrong root, and >512 KiB", () => {
    const rawAmpInStyle = `<svg xmlns="http://www.w3.org/2000/svg"><style>/* rock & roll */ .a { opacity: 1; }</style></svg>`;
    assert.equal(validateSvgXml(rawAmpInStyle).ok, false);

    const rawAmpInText = `<svg xmlns="http://www.w3.org/2000/svg"><title>A & B</title></svg>`;
    assert.equal(validateSvgXml(rawAmpInText).ok, false);

    const escapedAmp = `<svg xmlns="http://www.w3.org/2000/svg"><title>A &amp; B</title></svg>`;
    assert.equal(validateSvgXml(escapedAmp).ok, true);

    const unbalanced = `<svg xmlns="http://www.w3.org/2000/svg"><g><rect width="10" height="10"/></svg>`;
    assert.equal(validateSvgXml(unbalanced).ok, false);

    const wrongRoot = `<div xmlns="http://www.w3.org/2000/svg"/>`;
    assert.equal(validateSvgXml(wrongRoot).ok, false);

    const missingXmlns = `<svg><rect width="10" height="10"/></svg>`;
    assert.equal(validateSvgXml(missingXmlns).ok, false);

    const oversized = `<svg xmlns="http://www.w3.org/2000/svg"><!-- ${"x".repeat(512 * 1024 + 100)} --></svg>`;
    assert.equal(validateSvgXml(oversized).ok, false);
  });

  it("validates SVG fragments safely", () => {
    const okFrag = validateSvgFragment(`<g opacity="0.6"><path d="M0 0 L10 10" stroke="#6c8cff"/></g>`);
    assert.equal(okFrag.ok, true, okFrag.errors.join("; "));

    const badFrag = validateSvgFragment(`<g onclick="evil()"><rect width="5" height="5"/></g>`);
    assert.equal(badFrag.ok, false);
  });

  it("blocks <?xml-stylesheet?>, XML entity & CSS escape obfuscation, and SMIL href/javascript bypasses", () => {
    const bypassCases: Array<[string, string]> = [
      [
        "xml-stylesheet PI",
        `<?xml-stylesheet type="text/xsl" href="https://evil.example/a.xsl"?><svg xmlns="http://www.w3.org/2000/svg"/>`,
      ],
      [
        "entity-encoded @import in <style>",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>&#x40;import "https://evil.example/a.css";</style></svg>`,
      ],
      [
        "CSS comment obfuscated url()",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: u/**/rl(https://evil.example/a.svg#x); }</style></svg>`,
      ],
      [
        "CSS backslash escape @import",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>@\\69 mport "https://evil.example/a.css";</style></svg>`,
      ],
      [
        "CSS backslash escape url()",
        `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: \\75 rl(https://evil.example/a.svg#x); }</style></svg>`,
      ],
      [
        "entity-encoded url() in fill attribute",
        `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&#x75;rl(https://evil.example/a.svg#x)" width="10" height="10"/></svg>`,
      ],
      [
        "SMIL <set> targeting href with external URL",
        `<svg xmlns="http://www.w3.org/2000/svg"><image><set attributeName="href" to="https://evil.example/spy.png"/></image></svg>`,
      ],
      [
        "SMIL <set> targeting href with entity-encoded javascript:",
        `<svg xmlns="http://www.w3.org/2000/svg"><a><set attributeName="href" to="&#x6a;avascript:alert(1)"/></a></svg>`,
      ],
      [
        "SMIL <animate> targeting xlink:href",
        `<svg xmlns="http://www.w3.org/2000/svg"><image><animate attributeName="xlink:href" values="https://evil.example/1.png;https://evil.example/2.png"/></image></svg>`,
      ],
      [
        "SMIL <set> targeting onload event handler",
        `<svg xmlns="http://www.w3.org/2000/svg"><rect><set attributeName="onload" to="alert(1)"/></rect></svg>`,
      ],
    ];

    for (const [label, svg] of bypassCases) {
      const res = validateSvgXml(svg);
      assert.equal(res.ok, false, `expected bypass "${label}" to be rejected`);
      assert.ok(res.errors.length > 0);
    }

    // Legitimate SMIL animation on non-sensitive attributes and plain <?xml?> declaration still pass
    const legitSmil = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg"><rect x="0" width="10" height="10"><animate attributeName="x" from="0" to="100" dur="5s"/></rect></svg>`;
    const okRes = validateSvgXml(legitSmil);
    assert.equal(okRes.ok, true, okRes.errors.join("; "));
  });
});

describe("Raster asset validator", () => {
  it("accepts valid PNG, WebP, and JPEG magic bytes within 4 MiB", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const resPng = validateRasterAsset(png, ".png");
    assert.equal(resPng.ok, true);
    assert.equal(resPng.mime, "image/png");

    const webp = Buffer.from("RIFF\x24\x00\x00\x00WEBP", "binary");
    const resWebp = validateRasterAsset(webp, "webp");
    assert.equal(resWebp.ok, true);
    assert.equal(resWebp.mime, "image/webp");

    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const resJpg = validateRasterAsset(jpg, "jpg");
    assert.equal(resJpg.ok, true);
    assert.equal(resJpg.mime, "image/jpeg");
  });

  it("rejects GIF, spoofed headers, empty files, and >4 MiB rasters", () => {
    const gif = Buffer.from("GIF89a\x01\x00\x01\x00", "binary");
    assert.equal(validateRasterAsset(gif, "gif").ok, false);

    // Spoofed PNG header with .jpg extension
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(validateRasterAsset(png, "jpg").ok, false);

    // Plain HTML pretending to be PNG
    const fakePng = Buffer.from("<html><script>alert(1)</script></html>", "utf8");
    assert.equal(validateRasterAsset(fakePng, "png").ok, false);

    // Oversized > 4 MiB
    const hugePng = Buffer.alloc(4 * 1024 * 1024 + 16);
    png.copy(hugePng, 0);
    assert.equal(validateRasterAsset(hugePng, "png").ok, false);
  });
});

describe("Chat readability guard", () => {
  it("flags centered dotGrid/silkRibbons/orbitalAstrolabe/topographicContours in chat unless overridden", () => {
    const recipe = makeMinimalRecipe();
    recipe.surfaces.chat.layers = [
      {
        id: "center-dots",
        type: "dotGrid",
        name: "Center Dots",
        enabled: true,
        opacity: 0.4,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        spacingPx: 28,
        dotRadius: 1.2,
        mask: "full",
        waveEnabled: false,
      },
    ];

    const res = checkReadabilityGuard(recipe);
    assert.equal(res.hasCenterChatLayers, true);
    assert.ok(res.warnings.length >= 1);

    // Explicit override silences warnings while still reporting presence
    recipe.surfaces.chat.allowCenterChatLayers = true;
    const overridden = checkReadabilityGuard(recipe);
    assert.equal(overridden.hasCenterChatLayers, true);
    assert.equal(overridden.warnings.length, 0);

    // Also flags full-region silkRibbons, centered orbitalAstrolabe, and full topographicContours
    recipe.surfaces.chat.allowCenterChatLayers = false;
    recipe.surfaces.chat.layers = [
      {
        id: "r1",
        type: "silkRibbons",
        name: "Full Silk",
        enabled: true,
        opacity: 0.4,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        ribbons: [],
        region: "full",
      },
      {
        id: "o1",
        type: "orbitalAstrolabe",
        name: "Center Orbit",
        enabled: true,
        opacity: 0.4,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        orbits: [],
        satellites: [],
      },
      {
        id: "t1",
        type: "topographicContours",
        name: "Full Contours",
        enabled: true,
        opacity: 0.4,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        ringCount: 5,
        strokeWidth: 1,
        amplitude: 10,
        seed: 1,
        region: "full",
      },
    ];
    const multi = checkReadabilityGuard(recipe);
    assert.equal(multi.hasCenterChatLayers, true);
    assert.equal(multi.warnings.length, 3);
  });

  it("stays silent on margin-masked dotGrid and glow-only chat", () => {
    const recipe = makeMinimalRecipe();
    recipe.surfaces.chat.layers = [
      {
        id: "edge-dots",
        type: "dotGrid",
        name: "Margin Dots",
        enabled: true,
        opacity: 0.3,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        spacingPx: 28,
        dotRadius: 1.2,
        mask: "margins",
        waveEnabled: false,
      },
      {
        id: "corner-glow",
        type: "auroraMesh",
        name: "Corner Glow",
        enabled: true,
        opacity: 0.5,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#4c6ef5"],
        speed: 0.5,
        blobs: [
          { id: "b1", cx: 90, cy: 10, rx: 35, ry: 25, color: "#4c6ef5", opacity: 0.15 },
        ],
      },
    ];

    const res = checkReadabilityGuard(recipe);
    assert.equal(res.hasCenterChatLayers, false);
    assert.equal(res.warnings.length, 0);
  });

  it("flags architecturalScene, waterSurface, and dense full weatherAtmosphere in chat unless overridden", () => {
    const recipe = makeMinimalRecipe();
    recipe.surfaces.chat.layers = [
      {
        id: "arch-1",
        type: "architecturalScene",
        name: "Rainy Window",
        enabled: true,
        opacity: 0.6,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#6c8cff"],
        speed: 1,
        sceneKind: "rainyWindow",
        horizonY: 68,
        ambientLightColor: "#4c6ef5",
        accentLightColor: "#fbbf24",
        structureColor: "#141826",
        secondaryStructureColor: "#0c0e16",
      },
      {
        id: "water-1",
        type: "waterSurface",
        name: "Night Harbor",
        enabled: true,
        opacity: 0.5,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#7dd3fc"],
        speed: 1,
        horizonY: 72,
        deepColor: "#090f1e",
        shallowColor: "#182848",
        reflectionColor: "#7dd3fc",
        lightColumnX: 50,
        causticIntensity: 0.35,
        waveScale: 1,
      },
      {
        id: "weather-dense",
        type: "weatherAtmosphere",
        name: "Heavy Rain",
        enabled: true,
        opacity: 0.5,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#93c5fd"],
        speed: 1,
        kind: "rain",
        density: 60,
        windAngleDeg: -10,
        seed: 42,
      },
    ];

    const flagged = checkReadabilityGuard(recipe);
    assert.equal(flagged.hasCenterChatLayers, true);
    assert.equal(flagged.warnings.length, 3);

    recipe.surfaces.chat.allowCenterChatLayers = true;
    const overridden = checkReadabilityGuard(recipe);
    assert.equal(overridden.hasCenterChatLayers, true);
    assert.equal(overridden.warnings.length, 0);

    // Subtle or edge-zoned weatherAtmosphere stays silent
    recipe.surfaces.chat.allowCenterChatLayers = false;
    recipe.surfaces.chat.layers = [
      {
        id: "weather-edge",
        type: "weatherAtmosphere",
        name: "Edge Snow",
        enabled: true,
        opacity: 0.6,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#e2e8f0"],
        speed: 1,
        kind: "snow",
        density: 80,
        windAngleDeg: 8,
        zone: "edges",
        seed: 7,
      },
      {
        id: "weather-light",
        type: "weatherAtmosphere",
        name: "Light Dust",
        enabled: true,
        opacity: 0.3,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#fde68a"],
        speed: 1,
        kind: "dustMotes",
        density: 80,
        windAngleDeg: 0,
        zone: "full",
        seed: 9,
      },
      {
        id: "weather-sparse",
        type: "weatherAtmosphere",
        name: "Sparse Petals",
        enabled: true,
        opacity: 0.5,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#f9a8d4"],
        speed: 1,
        kind: "petals",
        density: 30,
        windAngleDeg: 15,
        zone: "full",
        seed: 11,
      },
    ];

    const clean = checkReadabilityGuard(recipe);
    assert.equal(clean.hasCenterChatLayers, false);
    assert.equal(clean.warnings.length, 0);

    // Full-zone fogDrifts with opacity > 0.25 is flagged even when density <= 45
    recipe.surfaces.chat.layers = [
      {
        id: "weather-fog",
        type: "weatherAtmosphere",
        name: "Full Mist",
        enabled: true,
        opacity: 0.3,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#94a3b8"],
        speed: 1,
        kind: "fogDrifts",
        density: 12,
        windAngleDeg: 0,
        zone: "full",
        seed: 19,
      },
    ];
    const fogFlagged = checkReadabilityGuard(recipe);
    assert.equal(fogFlagged.hasCenterChatLayers, true);
    assert.equal(fogFlagged.warnings.length, 1);

    // Subtle full-zone fogDrifts (opacity <= 0.25) or edge-zoned fogDrifts stays silent
    recipe.surfaces.chat.layers = [
      {
        id: "weather-fog-subtle",
        type: "weatherAtmosphere",
        name: "Subtle Mist",
        enabled: true,
        opacity: 0.25,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#94a3b8"],
        speed: 1,
        kind: "fogDrifts",
        density: 12,
        windAngleDeg: 0,
        zone: "full",
        seed: 19,
      },
      {
        id: "weather-fog-edge",
        type: "weatherAtmosphere",
        name: "Edge Mist",
        enabled: true,
        opacity: 0.5,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#94a3b8"],
        speed: 1,
        kind: "fogDrifts",
        density: 20,
        windAngleDeg: 0,
        zone: "edges",
        seed: 21,
      },
    ];
    const fogClean = checkReadabilityGuard(recipe);
    assert.equal(fogClean.hasCenterChatLayers, false);
    assert.equal(fogClean.warnings.length, 0);
  });
});
