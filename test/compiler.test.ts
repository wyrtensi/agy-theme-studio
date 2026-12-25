import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderLayer } from "../src/engine/layers.ts";
import { renderStatusEffect } from "../src/engine/effects.ts";
import {
  compileEffectOverlaySvg,
  compileSurfaceSvg,
} from "../src/engine/compiler.ts";
import { validateSvgXml } from "../src/engine/sanitizer.ts";
import { getBuiltInPreset } from "../src/engine/presets.ts";
import {
  ANIMATION_KINDS,
  LAYER_TYPES,
  type EffectPulse,
  type LayerSpec,
  type ThemeRecipe,
} from "../src/shared/types.ts";

function makeSampleLayer(type: LayerSpec["type"]): LayerSpec {
  const base = {
    id: `sample-${type}`,
    name: `Sample ${type}`,
    enabled: true,
    opacity: 0.72,
    x: 52,
    y: 48,
    scale: 1.05,
    rotation: 6,
    colors: ["#6c8cff", "#38bdf8", "#a78bfa"],
    speed: 1.2,
    zIndex: 2,
    blendMode: "screen" as const,
    responsive: {
      hideBelowWidth: 420,
      hideBelowHeight: 360,
      reduceOpacityBelowWidth: 720,
      compactOpacity: 0.35,
      scaleBelowWidth: 640,
      compactScale: 0.85,
      disableOnReducedMotion: false,
      hideOnHighContrast: true,
    },
  };

  switch (type) {
    case "auroraMesh":
      return {
        ...base,
        type: "auroraMesh",
        softness: 0.75,
        pastelMode: false,
        blobs: [
          {
            id: "b1",
            cx: 20,
            cy: 25,
            rx: 38,
            ry: 28,
            color: "#6c8cff",
            opacity: 0.24,
            driftX: 6,
            driftY: 4,
            durationSec: 22,
            phaseSec: 3,
          },
          {
            id: "b2",
            cx: 82,
            cy: 75,
            rx: 34,
            ry: 26,
            color: "#a78bfa",
            opacity: 0.18,
            driftX: -5,
            driftY: 5,
            durationSec: 28,
            phaseSec: 7,
          },
        ],
      };
    case "dotGrid":
      return {
        ...base,
        type: "dotGrid",
        spacingPx: 26,
        dotRadius: 1.35,
        mask: "focus",
        waveEnabled: true,
        waveColor: "#93c5fd",
        waveDurationSec: 11,
        waveDirection: "diagonal",
        waveBandWidth: 24,
      };
    case "orbitalAstrolabe":
      return {
        ...base,
        type: "orbitalAstrolabe",
        orbits: [
          {
            id: "orb1",
            radius: 180,
            strokeWidth: 1.2,
            dashArray: "6 8",
            color: "#6c8cff",
            opacity: 0.4,
            tiltDeg: 14,
          },
          {
            id: "orb2",
            radius: 290,
            strokeWidth: 0.9,
            color: "#38bdf8",
            opacity: 0.28,
          },
        ],
        satellites: [
          {
            id: "sat1",
            orbitIndex: 0,
            radius: 4.5,
            angleDeg: 35,
            color: "#e0e7ff",
            durationSec: 36,
            reverse: false,
          },
          {
            id: "sat2",
            orbitIndex: 1,
            radius: 3.2,
            angleDeg: 210,
            color: "#7dd3fc",
            durationSec: 54,
            reverse: true,
          },
        ],
        constellationPoints: 18,
        showTicks: true,
        centerMarker: true,
      };
    case "celestialBody":
      return {
        ...base,
        type: "celestialBody",
        kind: "planet",
        radius: 120,
        atmosphereColor: "#60a5fa",
        atmosphereSpread: 55,
        shadowAngleDeg: 38,
        hasRing: true,
        ringColor: "#a5b4fc",
        ringTiltDeg: -22,
        floatAmplitude: 10,
        floatDurationSec: 20,
      };
    case "scenicLandscape":
      return {
        ...base,
        type: "scenicLandscape",
        sceneKind: "mountains",
        horizonY: 68,
        silhouettes: [
          {
            id: "far-ridge",
            kind: "ridge",
            yOffset: 0,
            height: 24,
            color: "#1b2438",
            opacity: 0.85,
            seed: 17,
            density: 8,
            driftSpeed: 0.2,
          },
          {
            id: "peaks",
            kind: "peaks",
            yOffset: 4,
            height: 19,
            color: "#121827",
            opacity: 0.92,
            seed: 42,
            density: 10,
          },
          {
            id: "trees",
            kind: "trees",
            yOffset: 10,
            height: 9,
            color: "#0b101b",
            opacity: 0.95,
            seed: 9,
            density: 28,
          },
        ],
        water: {
          enabled: true,
          y: 72,
          color: "#16263f",
          reflectionOpacity: 0.42,
          shimmerSpeed: 1.4,
          rippleCount: 12,
        },
        clouds: [
          {
            id: "c1",
            x: 18,
            y: 26,
            width: 28,
            height: 7,
            color: "#94a3b8",
            opacity: 0.2,
            driftDurationSec: 85,
          },
        ],
        lights: [
          {
            id: "l1",
            x: 64,
            y: 70,
            size: 3.5,
            color: "#fbbf24",
            flicker: true,
          },
        ],
      };
    case "pixelArtScene":
      return {
        ...base,
        type: "pixelArtScene",
        gridWidth: 64,
        gridHeight: 36,
        pixelSize: 2,
        palette: ["#101020", "#1e1b38", "#3b2f63", "#fbbf24", "#e2e8f0"],
        skyGradient: ["#0d0c18", "#16142c", "#241d42"],
        blocks: [
          { id: "m1", kind: "moon", x: 48, y: 5, width: 5, height: 5, color: "#fef08a" },
          { id: "cl1", kind: "cloud", x: 10, y: 8, width: 10, height: 3, color: "#4c3f78", driftX: 4 },
          { id: "mt1", kind: "mountain", x: 2, y: 20, width: 18, height: 10, color: "#1c1836" },
          { id: "b1", kind: "building", x: 20, y: 16, width: 8, height: 14, color: "#16132b" },
          { id: "w1", kind: "window", x: 22, y: 19, width: 2, height: 2, color: "#fbbf24", blink: true },
          { id: "t1", kind: "tree", x: 34, y: 24, width: 5, height: 6, color: "#14262c" },
          { id: "s1", kind: "star", x: 16, y: 4, width: 1, height: 1, color: "#e2e8f0", blink: true },
          { id: "wa1", kind: "water", x: 0, y: 30, width: 64, height: 6, color: "#182442" },
          { id: "r1", kind: "rect", x: 40, y: 27, width: 4, height: 3, color: "#2d244d" },
        ],
        twinkleStars: true,
      };
    case "silkRibbons":
      return {
        ...base,
        type: "silkRibbons",
        ribbons: [
          {
            id: "r1",
            yStart: 30,
            yEnd: 24,
            amplitude: 12,
            frequency: 2.5,
            strokeWidth: 2.2,
            color: "#38bdf8",
            opacity: 0.45,
            durationSec: 18,
            phaseOffset: 0.5,
          },
          {
            id: "r2",
            yStart: 70,
            yEnd: 78,
            amplitude: 10,
            frequency: 2,
            strokeWidth: 1.8,
            color: "#a78bfa",
            opacity: 0.38,
            durationSec: 22,
            phaseOffset: 1.7,
          },
        ],
        photonsEnabled: true,
        photonColor: "#e0f2fe",
        photonDurationSec: 9,
        region: "full",
      };
    case "topographicContours":
      return {
        ...base,
        type: "topographicContours",
        ringCount: 9,
        strokeWidth: 1.1,
        amplitude: 18,
        seed: 73,
        breatheDurationSec: 24,
        region: "full",
      };
    case "starfield":
      return {
        ...base,
        type: "starfield",
        density: 28,
        zone: "top",
        minRadius: 0.6,
        maxRadius: 2.1,
        seed: 101,
        twinkleDurationSec: 7,
        stars: [
          { id: "st1", x: 12, y: 14, radius: 1.6, color: "#e0e7ff", phaseSec: 1.2 },
        ],
      };
    case "floatingBokeh":
      return {
        ...base,
        type: "floatingBokeh",
        zone: "edges",
        softBlur: 4,
        particles: [
          {
            id: "p1",
            x: 12,
            y: 78,
            radius: 18,
            color: "#34d399",
            opacity: 0.25,
            driftX: 8,
            driftY: -12,
            durationSec: 16,
          },
          {
            id: "p2",
            x: 88,
            y: 28,
            radius: 14,
            color: "#60a5fa",
            opacity: 0.22,
            driftX: -6,
            driftY: 10,
            durationSec: 20,
          },
        ],
      };
    case "glidingStreaks":
      return {
        ...base,
        type: "glidingStreaks",
        zone: "top",
        streaks: [
          {
            id: "gs1",
            xStart: 15,
            yStart: 18,
            angleDeg: 28,
            length: 160,
            strokeWidth: 1.6,
            color: "#e0e7ff",
            durationSec: 12,
            delaySec: 2,
          },
        ],
      };
    case "readingVeil":
      return {
        ...base,
        type: "readingVeil",
        centerWidthPct: 62,
        veilColor: "#0c0e16",
        featherPct: 14,
        edgeThreads: true,
        edgeThreadColor: "#6c8cff",
        edgeThreadOpacity: 0.24,
      };
    case "svgFragment":
      return {
        ...base,
        type: "svgFragment",
        fragment: `<g opacity="0.5"><path d="M 10 90 C 40 20 60 20 90 90" fill="none" stroke="#6c8cff" stroke-width="2"/></g>`,
        viewBox: "0 0 100 100",
        preserveAspectRatio: "xMidYMid meet",
      };
    case "weatherAtmosphere":
      return {
        ...base,
        type: "weatherAtmosphere",
        kind: "rain",
        density: 36,
        windAngleDeg: -12,
        zone: "full",
        seed: 42,
        glassDroplets: true,
        glowIntensity: 0.3,
      };
    case "architecturalScene":
      return {
        ...base,
        type: "architecturalScene",
        sceneKind: "rainyWindow",
        horizonY: 68,
        ambientLightColor: "#4c6ef5",
        accentLightColor: "#fbbf24",
        structureColor: "#141826",
        secondaryStructureColor: "#0c0e16",
        reflectionColor: "#6c8cff",
        showLightBeam: true,
        detailLevel: "standard",
        elements: [
          {
            id: "el1",
            kind: "windowGlow",
            x: 50,
            y: 45,
            scale: 1,
            color: "#fbbf24",
            opacity: 0.7,
            animated: true,
          },
        ],
      };
    case "waterSurface":
      return {
        ...base,
        type: "waterSurface",
        horizonY: 72,
        deepColor: "#090f1e",
        shallowColor: "#182848",
        reflectionColor: "#7dd3fc",
        lightColumnX: 55,
        causticIntensity: 0.4,
        waveScale: 1.2,
      };
  }
}

function makeBaseRecipe(): ThemeRecipe {
  const preset = getBuiltInPreset("deep-indigo");
  assert.ok(preset, "deep-indigo built-in preset must exist");
  return structuredClone(preset);
}

describe("16-layer SVG renderer", () => {
  it("renders every one of the 16 LayerSpec types into valid root-viewBox-less SVG with reduced-motion and responsive CSS", () => {
    assert.equal(LAYER_TYPES.length, 16);

    for (const type of LAYER_TYPES) {
      const layer = makeSampleLayer(type);
      const recipe = makeBaseRecipe();
      recipe.surfaces.home = {
        enabled: true,
        opacity: 1,
        rendering: type === "pixelArtScene" ? "pixelated" : "auto",
        mode: "layered",
        layers: [layer],
      };

      const compiled = compileSurfaceSvg(recipe, "home");
      const check = validateSvgXml(compiled.svg);
      assert.equal(check.ok, true, `${type} failed XML validation: ${check.errors.join("; ")}`);
      assert.equal(compiled.byteLength, check.byteLength);

      // Root <svg> must NOT declare viewBox, width, or height
      const rootTagMatch = compiled.svg.match(/<svg\b[^>]*>/);
      assert.ok(rootTagMatch, `${type}: missing root <svg>`);
      assert.doesNotMatch(rootTagMatch[0], /\bviewBox=/, `${type}: root <svg> must not have viewBox`);
      assert.doesNotMatch(rootTagMatch[0], /\bwidth=/, `${type}: root <svg> must not have width`);
      assert.doesNotMatch(rootTagMatch[0], /\bheight=/, `${type}: root <svg> must not have height`);

      // Must include prefers-reduced-motion and responsive rules
      assert.match(compiled.svg, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
      assert.match(compiled.svg, /@media\s*\(max-width:\s*420px\)/);
      assert.match(compiled.svg, /@media\s*\(max-height:\s*360px\)/);
      assert.match(compiled.svg, /@media\s*\(prefers-contrast:\s*more\)/);
    }
  });

  it("uses SMIL <animate> on moving <mask> bands for dotGrid and pathLength='1000' for silkRibbons photons", () => {
    const dotParts = renderLayer(makeSampleLayer("dotGrid"), "dark", "home", "d0");
    assert.match(dotParts.defs, /<mask\b/);
    assert.match(dotParts.defs, /<animate\b/);
    assert.match(dotParts.defs, /patternUnits="userSpaceOnUse"/);

    const silkParts = renderLayer(makeSampleLayer("silkRibbons"), "dark", "home", "s0");
    assert.match(silkParts.body, /pathLength="1000"/);
    assert.match(silkParts.body, /<path\b[^>]*d="M[^"]*C/);
  });

  it("produces crisp pixelated markup for pixelArtScene and reflects property edits across layers", () => {
    const pxA = makeSampleLayer("pixelArtScene");
    const pxB = structuredClone(pxA);
    assert.equal(pxB.type, "pixelArtScene");
    pxB.gridWidth = 80;
    pxB.blocks[0].x = 60;
    pxB.opacity = 0.5;

    const outA = renderLayer(pxA, "dark", "home", "p0");
    const outB = renderLayer(pxB, "dark", "home", "p0");
    assert.match(outA.body, /shape-rendering="crispEdges"/);
    assert.notEqual(outA.body, outB.body);
    assert.notEqual(outA.css, outB.css);

    // Changing scenicLandscape water/clouds/horizonY/lights changes output
    const scA = makeSampleLayer("scenicLandscape");
    const scB = structuredClone(scA);
    assert.equal(scB.type, "scenicLandscape");
    scB.horizonY = 58;
    if (scB.water) scB.water.enabled = false;
    const scOutA = renderLayer(scA, "dark", "home", "sc0");
    const scOutB = renderLayer(scB, "dark", "home", "sc0");
    assert.notEqual(scOutA.body, scOutB.body);
  });

  it("skips disabled layers and rejects unsafe svgFragment layers", () => {
    const disabled = makeSampleLayer("auroraMesh");
    disabled.enabled = false;
    const parts = renderLayer(disabled, "dark", "home", "dis");
    assert.equal(parts.defs, "");
    assert.equal(parts.css, "");
    assert.equal(parts.body, "");

    const badFrag = makeSampleLayer("svgFragment");
    assert.equal(badFrag.type, "svgFragment");
    badFrag.fragment = `<g onclick="evil()"><rect width="10" height="10"/></g>`;
    assert.throws(() => renderLayer(badFrag, "dark", "home", "bad"));
  });
});

describe("Status effects and organic waterRippleUp", () => {
  it("renders organic undulating cubic-Bezier liquid wave crests for waterRippleUp with ZERO circle/ellipse radar rings", () => {
    const recipe = makeBaseRecipe();
    const pulse: EffectPulse = {
      nonce: "n-water-1",
      trigger: "messageSent",
      color: "#6c8cff",
      animation: "waterRippleUp",
      intensity: 0.45,
      durationMs: 2600,
      createdAt: 1000,
      expiresAt: 3600,
    };

    const effect = renderStatusEffect({
      baseStatus: "idle",
      pulse,
      recipe,
      surface: "chat",
    });

    assert.match(effect.body, /<path\b[^>]*d="M[^"]*C\s/);
    assert.doesNotMatch(effect.defs, /<feTurbulence\b/i, "waterRippleUp must avoid pixelated feTurbulence filters");
    assert.doesNotMatch(effect.defs, /<feDisplacementMap\b/i, "waterRippleUp must avoid pixelated feDisplacementMap filters");
    assert.match(effect.defs, /<linearGradient\b/);
    assert.doesNotMatch(effect.body, /<circle\b/i, "waterRippleUp must never render circular radar rings");
    assert.doesNotMatch(effect.body, /<ellipse\b/i, "waterRippleUp must never render elliptical radar rings");
    assert.doesNotMatch(effect.defs, /<circle\b/i);
    assert.doesNotMatch(effect.defs, /<ellipse\b/i);

    const compiled = compileSurfaceSvg(recipe, "chat", {
      baseStatus: "working",
      pulse,
    });
    const validation = validateSvgXml(compiled.svg);
    assert.equal(validation.ok, true, validation.errors.join("; "));
  });

  it("supports all 24 AnimationKind variants cleanly in both surface and transparent overlay SVGs", () => {
    assert.equal(ANIMATION_KINDS.length, 24);
    const recipe = makeBaseRecipe();

    for (const kind of ANIMATION_KINDS) {
      const pulse: EffectPulse = {
        nonce: `n-${kind}`,
        trigger: "agentCustom",
        color: "#38bdf8",
        animation: kind,
        intensity: 0.4,
        durationMs: 2400,
        createdAt: 1000,
        expiresAt: 3400,
        customSvgFragment:
          kind === "customSvgEffect"
            ? `<g opacity="0.5"><path d="M 0 500 C 300 420 700 580 1000 500" fill="none" stroke="#38bdf8" stroke-width="3"/></g>`
            : undefined,
      };

      const overlay = compileEffectOverlaySvg(recipe, {
        baseStatus: "idle",
        pulse,
      });

      const validation = validateSvgXml(overlay);
      assert.equal(validation.ok, true, `${kind} overlay invalid: ${validation.errors.join("; ")}`);

      const rootTag = overlay.match(/<svg\b[^>]*>/)?.[0] ?? "";
      assert.doesNotMatch(rootTag, /\bviewBox=/);
      assert.match(overlay, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

      // Transparent overlay must not paint an opaque solid theme background
      assert.doesNotMatch(
        overlay,
        new RegExp(`<rect[^>]*fill="${recipe.seeds.background}"`, "i"),
        `${kind} overlay must remain transparent for raster stacking`,
      );
    }
  });

  it("sorts layers by zIndex, supports all celestial/dotGrid/silhouette variants, and rejects malicious customSvg", () => {
    const recipe = makeBaseRecipe();
    const layerHigh = makeSampleLayer("starfield");
    layerHigh.id = "top-stars";
    layerHigh.zIndex = 20;
    const layerLow = makeSampleLayer("auroraMesh");
    layerLow.id = "bottom-aurora";
    layerLow.zIndex = 1;

    recipe.surfaces.home = {
      enabled: true,
      opacity: 0.9,
      rendering: "auto",
      mode: "layered",
      layers: [layerHigh, layerLow],
    };

    const compiled = compileSurfaceSvg(recipe, "home");
    const auroraIdx = compiled.svg.indexOf("bottom-aurora");
    const starsIdx = compiled.svg.indexOf("top-stars");
    assert.ok(auroraIdx > 0 && starsIdx > 0 && auroraIdx < starsIdx, "lower zIndex layer must render before higher zIndex layer");

    // All 5 celestialBody kinds
    for (const kind of ["planet", "moon", "sun", "eclipse", "horizonGlow"] as const) {
      const cel = makeSampleLayer("celestialBody");
      assert.equal(cel.type, "celestialBody");
      cel.kind = kind;
      recipe.surfaces.home.layers = [cel];
      assert.equal(validateSvgXml(compileSurfaceSvg(recipe, "home").svg).ok, true);
    }

    // All dotGrid masks & wave directions
    for (const mask of ["focus", "margins", "full", "radialTop", "corners"] as const) {
      for (const dir of ["horizontal", "vertical", "diagonal", "radial"] as const) {
        const dg = makeSampleLayer("dotGrid");
        assert.equal(dg.type, "dotGrid");
        dg.mask = mask;
        dg.waveDirection = dir;
        recipe.surfaces.home.layers = [dg];
        const out = compileSurfaceSvg(recipe, "home");
        assert.equal(validateSvgXml(out.svg).ok, true);
      }
    }

    // All scenicLandscape silhouette kinds & sceneKinds
    const sc = makeSampleLayer("scenicLandscape");
    assert.equal(sc.type, "scenicLandscape");
    sc.sceneKind = "cityscape";
    sc.silhouettes.push(
      { id: "city", kind: "buildings", yOffset: 2, height: 22, color: "#151a2d", opacity: 0.9, seed: 5, density: 14 },
      { id: "hill", kind: "hills", yOffset: 5, height: 12, color: "#1a2235", opacity: 0.85, seed: 8, density: 10 },
    );
    recipe.surfaces.home.layers = [sc];
    assert.equal(validateSvgXml(compileSurfaceSvg(recipe, "home").svg).ok, true);

    // Malicious customSvg must throw
    recipe.surfaces.home = {
      enabled: true,
      opacity: 1,
      rendering: "auto",
      mode: "customSvg",
      layers: [],
      customSvg: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
    };
    assert.throws(() => compileSurfaceSvg(recipe, "home"));

    // Orthogonal baseStatus + pulse combine cleanly with no duplicate IDs
    const combinedOverlay = compileEffectOverlaySvg(makeBaseRecipe(), {
      baseStatus: "working",
      pulse: {
        nonce: "n-combo",
        trigger: "messageSent",
        animation: "waterRippleUp",
        durationMs: 2500,
        createdAt: 10,
        expiresAt: 2510,
      },
    });
    assert.equal(validateSvgXml(combinedOverlay).ok, true);
    assert.match(combinedOverlay, /data-effect-animation="breathe"/);
    assert.match(combinedOverlay, /data-effect-animation="waterRippleUp"/);
  });

  it("renders all 6 weatherAtmosphere kinds with 3 optical depth planes, zone masking, and property sensitivity", () => {
    const recipe = makeBaseRecipe();
    const kinds = [
      "rain",
      "snow",
      "petals",
      "embers",
      "dustMotes",
      "fogDrifts",
    ] as const;

    for (const kind of kinds) {
      const layer = makeSampleLayer("weatherAtmosphere");
      assert.equal(layer.type, "weatherAtmosphere");
      layer.kind = kind;
      layer.glassDroplets = kind === "rain";
      layer.zone = "edges";
      recipe.surfaces.home = {
        enabled: true,
        opacity: 1,
        rendering: "auto",
        mode: "layered",
        layers: [layer],
      };

      const compiled = compileSurfaceSvg(recipe, "home");
      const check = validateSvgXml(compiled.svg);
      assert.equal(check.ok, true, `weatherAtmosphere(${kind}) invalid: ${check.errors.join("; ")}`);
      assert.match(compiled.svg, /data-depth-plane="far"/);
      assert.match(compiled.svg, /data-depth-plane="mid"/);
      assert.match(compiled.svg, /data-depth-plane="near"/);
      assert.match(compiled.svg, new RegExp(`data-weather-kind="${kind}"`));
      if (kind === "rain") {
        assert.match(compiled.svg, /data-weather-droplets="true"/);
      }
      if (kind === "fogDrifts") {
        assert.match(compiled.svg, /<feTurbulence\b/);
        assert.match(compiled.svg, /<feDisplacementMap\b/);
      }
    }

    // Mutating windAngleDeg, density, glassDroplets, glowIntensity, zone, and seed changes output
    const baseRain = makeSampleLayer("weatherAtmosphere");
    assert.equal(baseRain.type, "weatherAtmosphere");
    const baseOut = renderLayer(baseRain, "dark", "home", "w0");

    const windChanged = structuredClone(baseRain);
    windChanged.windAngleDeg = 22;
    assert.notEqual(renderLayer(windChanged, "dark", "home", "w0").body, baseOut.body);

    const dropOff = structuredClone(baseRain);
    dropOff.glassDroplets = false;
    assert.notEqual(renderLayer(dropOff, "dark", "home", "w0").body, baseOut.body);

    const glowChanged = structuredClone(baseRain);
    glowChanged.glowIntensity = 0.85;
    assert.notEqual(renderLayer(glowChanged, "dark", "home", "w0").defs, baseOut.defs);
  });

  it("renders all 6 architecturalScene kinds across detail levels and custom elements mutation", () => {
    const recipe = makeBaseRecipe();
    const sceneKinds = [
      "rainyWindow",
      "japaneseShrine",
      "lighthouseCoast",
      "greenhouseGlass",
      "cyberAlley",
      "desertObservatory",
    ] as const;

    for (const sceneKind of sceneKinds) {
      for (const detailLevel of ["minimal", "standard", "rich"] as const) {
        const layer = makeSampleLayer("architecturalScene");
        assert.equal(layer.type, "architecturalScene");
        layer.sceneKind = sceneKind;
        layer.detailLevel = detailLevel;
        recipe.surfaces.home = {
          enabled: true,
          opacity: 1,
          rendering: "auto",
          mode: "layered",
          layers: [layer],
        };
        const compiled = compileSurfaceSvg(recipe, "home");
        const check = validateSvgXml(compiled.svg);
        assert.equal(
          check.ok,
          true,
          `architecturalScene(${sceneKind}/${detailLevel}) invalid: ${check.errors.join("; ")}`,
        );
        assert.match(compiled.svg, new RegExp(`data-architectural-scene="${sceneKind}"`));
      }
    }

    // Verify all 10 custom element kinds render and mutations change rendered output
    const allElementKinds = [
      "lantern",
      "windowGlow",
      "beam",
      "torii",
      "pagoda",
      "lighthouse",
      "arch",
      "foliage",
      "sign",
      "boat",
    ] as const;

    const sceneA = makeSampleLayer("architecturalScene");
    assert.equal(sceneA.type, "architecturalScene");
    sceneA.sceneKind = "lighthouseCoast";
    sceneA.elements = allElementKinds.map((kind, i) => ({
      id: `el-${kind}`,
      kind,
      x: 10 + i * 8,
      y: 40 + (i % 3) * 15,
      scale: 0.9,
      color: "#ebb866",
      opacity: 0.8,
      animated: true,
    }));

    const outA = renderLayer(sceneA, "dark", "home", "arch0");
    for (const kind of allElementKinds) {
      assert.match(outA.body, new RegExp(`data-scene-element="${kind}"`));
    }

    const sceneB = structuredClone(sceneA);
    assert.equal(sceneB.type, "architecturalScene");
    sceneB.elements![0].x = 77;
    sceneB.elements![0].scale = 1.6;
    sceneB.elements![0].color = "#e3725b";
    sceneB.showLightBeam = false;
    const outB = renderLayer(sceneB, "dark", "home", "arch0");
    assert.notEqual(outA.body, outB.body);
    assert.notEqual(outA.defs, outB.defs);

    // Architectural scenes must align horizonY identically with waterSurface (no xMidYMid slice vertical crop)
    assert.doesNotMatch(outA.body, /preserveAspectRatio="xMidYMid slice"/);
    // Circular weather particles (embers/snow/petals/dustMotes) must not stretch via preserveAspectRatio="none"
    const embersLayer = makeSampleLayer("weatherAtmosphere");
    assert.equal(embersLayer.type, "weatherAtmosphere");
    embersLayer.kind = "embers";
    const embersOut = renderLayer(embersLayer, "dark", "home", "em0");
    assert.doesNotMatch(embersOut.body, /preserveAspectRatio="none"/);
    // Solar eclipse diamond-ring flare uses radialGradient (zero clipped filter square)
    const eclipseLayer = makeSampleLayer("celestialBody");
    assert.equal(eclipseLayer.type, "celestialBody");
    eclipseLayer.kind = "eclipse";
    const eclipseOut = renderLayer(eclipseLayer, "dark", "home", "ec0");
    assert.match(eclipseOut.defs, /id="[^"]*-eflare"/);
  });

  it("renders waterSurface with Perlin refraction and responds to every property mutation", () => {
    const base = makeSampleLayer("waterSurface");
    assert.equal(base.type, "waterSurface");
    const outBase = renderLayer(base, "dark", "home", "ws0");
    assert.match(outBase.defs, /<feTurbulence\b/);
    assert.match(outBase.defs, /<feDisplacementMap\b/);
    assert.match(outBase.body, /data-water-part="caustics"/);
    assert.match(outBase.body, /data-water-part="light-column"/);

    const changedHorizon = structuredClone(base);
    changedHorizon.horizonY = 60;
    assert.notEqual(renderLayer(changedHorizon, "dark", "home", "ws0").body, outBase.body);

    const changedCol = structuredClone(base);
    changedCol.lightColumnX = 25;
    assert.notEqual(renderLayer(changedCol, "dark", "home", "ws0").body, outBase.body);

    const changedCaustic = structuredClone(base);
    changedCaustic.causticIntensity = 0.85;
    assert.notEqual(renderLayer(changedCaustic, "dark", "home", "ws0").defs, outBase.defs);

    const changedWave = structuredClone(base);
    changedWave.waveScale = 2.8;
    assert.notEqual(renderLayer(changedWave, "dark", "home", "ws0").defs, outBase.defs);
  });

  it("renders non-empty shader-grade markup for all 5 new v2 optical animations", () => {
    const recipe = makeBaseRecipe();
    const newAnimations = [
      "prismRefraction",
      "emberRise",
      "auroraCurtain",
      "sonarPing",
      "petalDrift",
    ] as const;

    for (const animation of newAnimations) {
      const effect = renderStatusEffect({
        baseStatus: "idle",
        pulse: {
          nonce: `v2-${animation}`,
          trigger: "agentCustom",
          color: "#6ed6e6",
          animation,
          intensity: 0.42,
          durationMs: 2400,
          createdAt: 100,
          expiresAt: 2500,
        },
        recipe,
        surface: "chat",
      });

      assert.ok(effect.defs.length > 0, `${animation} must emit SVG defs`);
      assert.ok(effect.css.length > 0, `${animation} must emit CSS keyframes`);
      assert.match(
        effect.body,
        new RegExp(`data-effect-animation="${animation}"`),
        `${animation} missing animation marker`,
      );

      if (animation === "prismRefraction" || animation === "emberRise" || animation === "auroraCurtain") {
        assert.doesNotMatch(effect.defs, /<feTurbulence\b/i, `${animation} must avoid pixelated feTurbulence filters`);
        assert.doesNotMatch(effect.defs, /<feDisplacementMap\b/i, `${animation} must avoid pixelated feDisplacementMap filters`);
        assert.match(effect.defs, /<linearGradient\b/, `${animation} should use crisp layered gradients`);
      }
      if (animation === "emberRise") {
        assert.match(effect.body, /data-ember-particles="14"/);
      }
      if (animation === "petalDrift") {
        assert.match(effect.body, /data-petal-count="9"/);
      }
      if (animation === "sonarPing") {
        assert.doesNotMatch(effect.body, /<circle\b/i, "sonarPing must use feathered radial wave rather than a solid cartoon circle");
      }
    }
  });

  it("paints seeds.background canvas backdrop on layered home and chat surfaces while keeping chatColumn transparent", () => {
    const recipe = makeBaseRecipe();
    const homeSvg = compileSurfaceSvg(recipe, "home").svg;
    const chatSvg = compileSurfaceSvg(recipe, "chat").svg;
    const colSvg = compileSurfaceSvg(recipe, "chatColumn").svg;

    const backdropPattern = new RegExp(
      `<rect class="ts-surface-backdrop" width="100%" height="100%" fill="${recipe.seeds.background}"/>`,
    );
    assert.match(homeSvg, backdropPattern);
    assert.match(chatSvg, backdropPattern);
    assert.doesNotMatch(colSvg, /ts-surface-backdrop/);
  });
});
