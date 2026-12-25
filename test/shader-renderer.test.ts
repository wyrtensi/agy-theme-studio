import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  shaderDualLoopParams,
  shaderTimeForLoop,
} from "../src/engine/shader-renderer.ts";
import { SHADER_KINDS } from "../src/shared/types.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

const PERIODIC_KINDS = new Set([
  "oklchAurora",
  "fluidCaustics",
  "rainWindow",
  "starlightHorizon",
  "sunlitCanopy",
  "oceanHorizon",
]);

describe("shaderDualLoopParams forward-only seamless looping", () => {
  it("supports all 15 SHADER_KINDS with 6 natively periodic kinds and 9 dual-phase forward kinds", () => {
    assert.equal(SHADER_KINDS.length, 15);
    let periodicCount = 0;
    for (const kind of SHADER_KINDS) {
      const p0 = shaderDualLoopParams(kind, 0, 0.8);
      assert.equal(p0.periodic, PERIODIC_KINDS.has(kind));
      if (p0.periodic) periodicCount += 1;
    }
    assert.equal(periodicCount, 6);
  });

  it("advances monotonically forward across [0, 1) with ZERO ping-pong reversal", () => {
    for (const kind of SHADER_KINDS) {
      const samples = [0, 0.1, 0.25, 0.4, 0.5, 0.65, 0.8, 0.95];
      let prev = -1;
      for (const phase of samples) {
        const t = shaderTimeForLoop(kind, phase, 0.7);
        assert.ok(t > prev, `${kind} time must increase monotonically (${t} > ${prev} at phase=${phase})`);
        prev = t;
      }
    }
  });

  it("closes dual-phase crossfade seamlessly at loop boundaries (blendB(0)=1, blendB(0.5)=0, phase=0 == phase=1)", () => {
    for (const kind of SHADER_KINDS) {
      const p0 = shaderDualLoopParams(kind, 0, 0.6);
      const pHalf = shaderDualLoopParams(kind, 0.5, 0.6);
      const p1 = shaderDualLoopParams(kind, 1, 0.6);
      assert.equal(p0.timeA, p1.timeA, `${kind} phase=0 and phase=1 must match`);
      assert.equal(p0.timeB, p1.timeB, `${kind} phase=0 and phase=1 timeB must match`);
      assert.ok(Math.abs(p0.blendB - p1.blendB) < 1e-9, `${kind} phase=0 and phase=1 blendB must match`);

      if (p0.periodic) {
        assert.equal(p0.blendB, 0);
        assert.equal(pHalf.blendB, 0);
      } else {
        assert.ok(Math.abs(p0.blendB - 1) < 1e-9, `${kind} blendB(0) must be 1, got ${p0.blendB}`);
        assert.ok(Math.abs(pHalf.blendB) < 1e-9, `${kind} blendB(0.5) must be 0, got ${pHalf.blendB}`);
        assert.ok(Math.abs(p0.timeB - pHalf.timeA) < 1e-9, `${kind} timeB(0) must equal timeA(0.5)`);
      }
    }
  });

  it("replaces legacy procedural scene shader bodies with a compact valid GLSL ES 3.00 fallback", () => {
    const src = readFileSync(
      path.join(PROJECT_ROOT, "src", "engine", "shader-renderer.ts"),
      "utf8",
    );
    for (const removed of [
      "RAIN_WINDOW_FRAGMENT_SHADER",
      "STARLIGHT_HORIZON_FRAGMENT_SHADER",
      "SUNLIT_CANOPY_FRAGMENT_SHADER",
      "OCEAN_HORIZON_FRAGMENT_SHADER",
    ]) {
      assert.equal(src.includes(removed), false, `Legacy shader ${removed} should be removed`);
    }
    const match = /SCENIC_ATMOSPHERE_FALLBACK_SHADER\s*=\s*`([\s\S]*?)`;/.exec(src);
    assert.ok(match, "Missing SCENIC_ATMOSPHERE_FALLBACK_SHADER");
    const glsl = match[1];
    assert.ok(glsl.startsWith("#version 300 es\n") || glsl.startsWith("#version 300 es\r\n"));
    let braces = 0;
    let parens = 0;
    for (const ch of glsl) {
      if (ch === "{") braces += 1;
      if (ch === "}") braces -= 1;
      if (ch === "(") parens += 1;
      if (ch === ")") parens -= 1;
      assert.ok(braces >= 0 && parens >= 0, "Unbalanced GLSL delimiters");
    }
    assert.equal(braces, 0, "Unclosed GLSL braces");
    assert.equal(parens, 0, "Unclosed GLSL parentheses");
  });
});
