import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  compileEffectOverlaySvg,
  compileSurfaceSvg,
} from "../src/engine/compiler.ts";
import {
  fallbackColorForTrigger,
  renderStatusEffect,
  shiftHexHue,
} from "../src/engine/effects.ts";
import { getBuiltInPreset } from "../src/engine/presets.ts";
import { validateSvgXml } from "../src/engine/sanitizer.ts";
import {
  ANIMATION_KINDS,
  EFFECT_PLACEMENTS,
  TRIGGER_KEYS,
  type EffectPulse,
} from "../src/shared/types.ts";

describe("effects engine: 24 pure-vector animations, 11 placement zones, 30 triggers", () => {
  it("renders all 24 animations as valid XML with ZERO feTurbulence or feDisplacementMap", () => {
    assert.equal(ANIMATION_KINDS.length, 24);
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);

    for (const kind of ANIMATION_KINDS) {
      const pulse: EffectPulse = {
        nonce: `fx-${kind}`,
        trigger: "agentCustom",
        color: "#6c8cff",
        animation: kind,
        intensity: 0.42,
        durationMs: 2400,
        createdAt: 1000,
        expiresAt: 3400,
        ...(kind === "customSvgEffect"
          ? {
              customSvgFragment: `<path d="M 0 500 L 1000 500" stroke="#6c8cff" stroke-width="2"/>`,
            }
          : {}),
      };

      const parts = renderStatusEffect({
        baseStatus: "idle",
        pulse,
        recipe,
        surface: "chatColumn",
      });

      assert.doesNotMatch(
        parts.defs,
        /<feTurbulence\b/i,
        `${kind} must NOT use feTurbulence`,
      );
      assert.doesNotMatch(
        parts.defs,
        /<feDisplacementMap\b/i,
        `${kind} must NOT use feDisplacementMap`,
      );

      if (kind !== "none") {
        assert.match(
          parts.body,
          new RegExp(`data-effect-animation="${kind}"`),
          `${kind} must tag data-effect-animation`,
        );
      }

      const overlay = compileEffectOverlaySvg(recipe, {
        baseStatus: "idle",
        pulse,
      });
      const check = validateSvgXml(overlay);
      assert.equal(
        check.ok,
        true,
        `${kind} overlay failed XML validation: ${check.errors.join("; ")}`,
      );
    }
  });

  it("renders all 5 new pure-vector animations with distinctive markup", () => {
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);
    const newAnims = [
      "cometTrace",
      "rippleRings",
      "silkVeil",
      "latticePulse",
      "prismSpark",
    ] as const;

    for (const anim of newAnims) {
      const pulse: EffectPulse = {
        nonce: `new-${anim}`,
        trigger: "agentCustom",
        color: "#38bdf8",
        animation: anim,
        intensity: 0.45,
        durationMs: 2400,
        createdAt: 1000,
        expiresAt: 3400,
      };
      const parts = renderStatusEffect({
        baseStatus: "idle",
        pulse,
        recipe,
        surface: "chat",
      });
      assert.ok(parts.defs.length > 0, `${anim} must define gradients`);
      assert.ok(parts.css.includes("@keyframes"), `${anim} must define keyframes`);
      assert.ok(
        parts.css.includes("prefers-reduced-motion"),
        `${anim} must respect prefers-reduced-motion`,
      );
      assert.ok(
        parts.body.includes(`data-effect-animation="${anim}"`),
        `${anim} must render tagged body`,
      );
    }
  });

  it("applies all 11 zone placements cleanly with feathered masks and directional transforms", () => {
    assert.equal(EFFECT_PLACEMENTS.length, 11);
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);

    for (const placement of EFFECT_PLACEMENTS) {
      const pulse: EffectPulse = {
        nonce: `pl-${placement}`,
        trigger: "messageSent",
        color: "#6c8cff",
        animation: "waterRippleUp",
        placement,
        intensity: 0.4,
        durationMs: 2400,
        createdAt: 1000,
        expiresAt: 3400,
      };

      const parts = renderStatusEffect({
        baseStatus: "idle",
        pulse,
        recipe,
        surface: "chatColumn",
      });

      if (placement === "auto") {
        assert.equal(parts.body.includes("data-effect-placement"), false);
      } else {
        assert.ok(
          parts.body.includes(`data-effect-placement="${placement}"`),
          `Expected data-effect-placement="${placement}"`,
        );
      }

      if (placement === "topEdge") {
        assert.ok(
          parts.body.includes('transform="translate(0 1000) scale(1 -1)"'),
          "topEdge must flip bottom-origin waterRippleUp vertically",
        );
      }
      if (placement === "leftRail") {
        assert.ok(
          parts.body.includes('transform="translate(1000 0) rotate(90)"'),
          "leftRail must rotate bottom-origin waterRippleUp to left rail",
        );
      }
      if (placement === "rightRail") {
        assert.ok(
          parts.body.includes('transform="translate(0 1000) rotate(-90)"'),
          "rightRail must rotate bottom-origin waterRippleUp to right rail",
        );
      }

      const compiled = compileSurfaceSvg(recipe, "chat", {
        baseStatus: "idle",
        pulse,
      });
      const check = validateSvgXml(compiled.svg);
      assert.equal(
        check.ok,
        true,
        `placement="${placement}" failed XML validation: ${check.errors.join("; ")}`,
      );
    }
  });

  it("maps all 30 triggers in fallbackColorForTrigger and shifts hex hue cleanly", () => {
    assert.equal(TRIGGER_KEYS.length, 30);
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);

    for (const trigger of TRIGGER_KEYS) {
      const color = fallbackColorForTrigger(trigger, recipe);
      assert.match(color, /^#[0-9a-fA-F]{3,8}$/, `Trigger ${trigger} must resolve hex color`);
    }

    assert.equal(fallbackColorForTrigger("testPassed", recipe), recipe.seeds.success);
    assert.equal(fallbackColorForTrigger("testFailed", recipe), recipe.seeds.error);
    assert.equal(fallbackColorForTrigger("planReady", recipe), recipe.seeds.link);
    assert.equal(
      fallbackColorForTrigger("checkpointCompacted", recipe),
      recipe.seeds.warning,
    );

    const shifted = shiftHexHue("#6c8cff", 25);
    assert.match(shifted, /^#[0-9a-f]{6}$/);
    assert.notEqual(shifted, "#6c8cff");
  });

  it("flips cometTrace cleanly into topEdge band and handles unknown runtime placements safely", () => {
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);
    const cometTop: EffectPulse = {
      nonce: "comet-top-1",
      trigger: "toolCall:git",
      color: "#6c8cff",
      animation: "cometTrace",
      placement: "topEdge",
      intensity: 0.42,
      durationMs: 2400,
      createdAt: 1000,
      expiresAt: 3400,
    };

    const parts = renderStatusEffect({
      baseStatus: "idle",
      pulse: cometTop,
      recipe,
      surface: "chatColumn",
    });
    assert.ok(parts.body.includes('data-effect-animation="cometTrace"'));
    assert.ok(parts.body.includes('data-effect-placement="topEdge"'));
    assert.ok(
      parts.body.includes('transform="translate(0 1000) scale(1 -1)"'),
      "topEdge must flip lower-half cometTrace vertically into the visible top band",
    );

    const compiled = compileEffectOverlaySvg(recipe, {
      baseStatus: "idle",
      pulse: cometTop,
    });
    assert.equal(validateSvgXml(compiled).ok, true);

    // Unvalidated runtime placement falls back cleanly without corrupt SVG
    const unknownPl = compileEffectOverlaySvg(recipe, {
      baseStatus: "idle",
      pulse: {
        ...cometTop,
        placement: "unknownZone" as unknown as EffectPulse["placement"],
      },
    });
    assert.equal(validateSvgXml(unknownPl).ok, true);
  });
});
