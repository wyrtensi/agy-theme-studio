import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  compileEffectOverlaySvg,
  compileSurfaceSvg,
} from "../src/engine/compiler.ts";
import { getBuiltInPreset } from "../src/engine/presets.ts";
import { validateSvgXml } from "../src/engine/sanitizer.ts";
import {
  formatMetricValue,
  formatSubtitle,
  renderWidgetsOverlay,
  resolveMetricAccent,
  resolveWidgetCoordinates,
} from "../src/engine/widgets.ts";
import {
  WIDGET_PIN_TARGETS,
  WIDGET_PLACEMENTS,
  WIDGET_STYLES,
  type EffectPulse,
  type WidgetConfig,
  type WidgetPlacement,
  type WidgetRuntimeDatum,
} from "../src/shared/types.ts";

function makeSampleWidget(overrides: Partial<WidgetConfig> = {}): WidgetConfig {
  return {
    id: "sys-hud",
    name: "Cluster Telemetry",
    enabled: true,
    style: "glassPill",
    placement: "topRight",
    surfaces: "chatColumn",
    opacity: 0.92,
    scale: 1,
    compactBelowPx: 560,
    minimalBelowPx: 380,
    reactToAnimations: true,
    hideOnReducedMotion: false,
    metrics: [
      {
        id: "m-budget",
        label: "Budget",
        sourceId: "src-1",
        valueKey: "remaining",
        subtitleKey: "resetMin",
        subtitleFormat: "durationMin",
        unit: "%",
        min: 0,
        max: 100,
        direction: "higherIsBetter",
        warnThreshold: 35,
        critThreshold: 15,
        showSparkline: true,
      },
      {
        id: "m-throughput",
        label: "Throughput",
        sourceId: "src-1",
        valueKey: "rps",
        subtitleKey: "requests",
        subtitleFormat: "compactNum",
        unit: "req/s",
        min: 0,
        max: 200,
        showSparkline: true,
      },
    ],
    ...overrides,
  };
}

const sampleSnapshots: Record<string, WidgetRuntimeDatum> = {
  "src-1": {
    sourceId: "src-1",
    updatedAt: 1766650000000,
    status: "ok",
    values: {
      remaining: 82,
      resetMin: 287,
      rps: 145,
      requests: 1400,
    },
    history: {
      remaining: [95, 92, 90, 88, 86, 85, 84, 83, 82, 82, 82, 82],
      rps: [110, 120, 130, 140, 145],
    },
  },
};

describe("Adaptive live SVG widgets engine", () => {
  it("is strictly browser-safe with zero Node built-in imports", () => {
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const widgetsSrc = readFileSync(
      path.join(projectRoot, "src", "engine", "widgets.ts"),
      "utf8",
    );
    assert.equal(/from\s+["']node:/.test(widgetsSrc), false);
    assert.equal(/\bBuffer\b/.test(widgetsSrc), false);
    assert.equal(/\bprocess\./.test(widgetsSrc), false);
  });

  it("formats metric values and subtitles (durationMin, percent, compactNum, raw)", () => {
    assert.equal(formatMetricValue(98, "%"), "98%");
    assert.equal(formatMetricValue(42.5, "ms"), "42.5 ms");
    assert.equal(formatMetricValue(null, "%"), "--");

    assert.equal(formatSubtitle(287, "durationMin"), "4h 47m");
    assert.equal(formatSubtitle(22, "durationMin"), "22m");
    assert.equal(formatSubtitle(120, "durationMin"), "2h");
    assert.equal(formatSubtitle(-5, "durationMin"), "");

    assert.equal(formatSubtitle(98, "percent"), "98%");
    assert.equal(formatSubtitle(98.4, "percent"), "98.4%");

    assert.equal(formatSubtitle(1400, "compactNum"), "1.4k");
    assert.equal(formatSubtitle(2_500_000, "compactNum"), "2.5M");
    assert.equal(formatSubtitle("healthy", "raw"), "healthy");
  });

  it("resolves semantic threshold colors for higherIsBetter and lowerIsBetter", () => {
    const recipe = getBuiltInPreset("deep-indigo")!;
    const higherMetric = makeSampleWidget().metrics[0];

    assert.equal(resolveMetricAccent(higherMetric, 80, recipe).level, "normal");
    assert.equal(resolveMetricAccent(higherMetric, 30, recipe).level, "warn");
    assert.equal(resolveMetricAccent(higherMetric, 10, recipe).level, "crit");
    assert.equal(
      resolveMetricAccent(higherMetric, 10, recipe).color.toLowerCase(),
      recipe.seeds.error.slice(0, 7).toLowerCase(),
    );

    const lowerMetric = {
      ...higherMetric,
      direction: "lowerIsBetter" as const,
      warnThreshold: 70,
      critThreshold: 90,
    };
    assert.equal(resolveMetricAccent(lowerMetric, 40, recipe).level, "normal");
    assert.equal(resolveMetricAccent(lowerMetric, 75, recipe).level, "warn");
    assert.equal(resolveMetricAccent(lowerMetric, 95, recipe).level, "crit");
  });

  it("renders all 14 styles and all 12 placements as valid root-viewBox-less aspect-safe SVG on dark & light themes", () => {
    const darkRecipe = getBuiltInPreset("deep-indigo")!;
    const lightRecipe = getBuiltInPreset("alabaster-daylight")!;
    assert.equal(WIDGET_STYLES.length, 14);
    assert.equal(WIDGET_PLACEMENTS.length, 12);

    for (const style of WIDGET_STYLES) {
      for (const placement of WIDGET_PLACEMENTS) {
        const widget = makeSampleWidget({
          id: `w-${style}-${placement}`,
          style,
          placement,
          ...(placement === "custom"
            ? {
                position: {
                  xPct: 33.5,
                  yPct: 72,
                  anchorX: "center",
                  anchorY: "center",
                  offsetX: 12,
                  offsetY: -18,
                },
              }
            : {}),
        });
        for (const recipe of [darkRecipe, lightRecipe]) {
          const overlay = renderWidgetsOverlay({
            recipe,
            surface: "chatColumn",
            widgets: [widget],
            snapshots: sampleSnapshots,
          });

          assert.ok(overlay.body.includes('class="ts-widgets-layer"'));
          assert.ok(overlay.body.includes(`data-widget-style="${style}"`));
          assert.ok(overlay.body.includes(`data-widget-placement="${placement}"`));
          assert.ok(overlay.body.includes('overflow="visible"'));
          assert.ok(overlay.css.includes(".ts-widgets-layer text { font-family:"));
          assert.equal(overlay.body.includes("font-family="), false);
          assert.equal(overlay.body.includes("feGaussianBlur"), false);

          const compiled = compileSurfaceSvg(
            recipe,
            "chatColumn",
            undefined,
            overlay,
          );
          const valid = validateSvgXml(compiled.svg);
          assert.equal(
            valid.ok,
            true,
            `SVG failed for ${style}/${placement}/${recipe.mode}: ${valid.errors.join("; ")}`,
          );
          assert.equal(compiled.svg.includes("viewBox="), false);
        }
      }
    }

    // Verify metricCard and sparkStrip render sparkline bars
    for (const style of ["metricCard", "sparkStrip"] as const) {
      const overlay = renderWidgetsOverlay({
        recipe: darkRecipe,
        surface: "chatColumn",
        widgets: [makeSampleWidget({ style })],
        snapshots: sampleSnapshots,
      });
      assert.ok(overlay.body.includes('class="ts-widget-sparkline"'));
    }

    // Verify sparkStrip falls back cleanly when history is empty
    const emptyHistOverlay = renderWidgetsOverlay({
      recipe: darkRecipe,
      surface: "chatColumn",
      widgets: [makeSampleWidget({ style: "sparkStrip" })],
      snapshots: {
        "src-1": {
          sourceId: "src-1",
          updatedAt: 1000,
          status: "ok",
          values: { remaining: 64, rps: 120 },
          history: {},
        },
      },
    });
    assert.equal(emptyHistOverlay.body.includes('class="ts-widget-sparkline"'), false);
    assert.equal(
      validateSvgXml(compileSurfaceSvg(darkRecipe, "chatColumn", undefined, emptyHistOverlay).svg).ok,
      true,
    );

    // Verify strict XML escaping on EVERY one of the 14 styles
    const evilSnaps: Record<string, WidgetRuntimeDatum> = {
      "src-evil": {
        sourceId: "src-evil",
        updatedAt: 1000,
        status: "ok",
        values: {
          val: `<script>evil()</script> & "42"`,
          sub: `]]> <foreignObject>bad</foreignObject>`,
        },
        history: { val: [10, 20, 30] },
      },
    };
    for (const style of WIDGET_STYLES) {
      const evilWidget = makeSampleWidget({
        style,
        name: `<script>alert("xss")</script> & "HUD"`,
        metrics: [
          {
            id: "xss-m",
            label: `<img src=x onerror=alert(1)> & 'a'`,
            sourceId: "src-evil",
            valueKey: "val",
            subtitleKey: "sub",
            unit: "<svg>",
            showSparkline: true,
          },
        ],
      });
      const overlay = renderWidgetsOverlay({
        recipe: darkRecipe,
        surface: "chatColumn",
        widgets: [evilWidget],
        snapshots: evilSnaps,
      });
      const compiled = compileSurfaceSvg(darkRecipe, "chatColumn", undefined, overlay);
      assert.equal(validateSvgXml(compiled.svg).ok, true, `XSS XML failed for ${style}`);
      assert.equal(compiled.svg.includes("<script>"), false);
      assert.equal(compiled.svg.includes("<foreignObject>"), false);
    }
  });

  it("resolveWidgetCoordinates maps all 9 anchor grid presets, pinTo targets, custom free coordinates, and NaN/out-of-range clamping", () => {
    const expectedGrid: Record<
      Exclude<WidgetPlacement, "topEdgeBar" | "bottomRail" | "custom">,
      ReturnType<typeof resolveWidgetCoordinates>
    > = {
      topLeft: { xPct: 0, yPct: 0, anchorX: "left", anchorY: "top", offsetX: 14, offsetY: 12 },
      topCenter: { xPct: 50, yPct: 0, anchorX: "center", anchorY: "top", offsetX: 0, offsetY: 12 },
      topRight: { xPct: 100, yPct: 0, anchorX: "right", anchorY: "top", offsetX: -14, offsetY: 12 },
      middleLeft: { xPct: 0, yPct: 50, anchorX: "left", anchorY: "center", offsetX: 14, offsetY: 0 },
      center: { xPct: 50, yPct: 50, anchorX: "center", anchorY: "center", offsetX: 0, offsetY: 0 },
      middleRight: { xPct: 100, yPct: 50, anchorX: "right", anchorY: "center", offsetX: -14, offsetY: 0 },
      bottomLeft: { xPct: 0, yPct: 100, anchorX: "left", anchorY: "bottom", offsetX: 14, offsetY: -14 },
      bottomCenter: { xPct: 50, yPct: 100, anchorX: "center", anchorY: "bottom", offsetX: 0, offsetY: -14 },
      bottomRight: { xPct: 100, yPct: 100, anchorX: "right", anchorY: "bottom", offsetX: -14, offsetY: -14 },
    };

    for (const [placement, expected] of Object.entries(expectedGrid)) {
      assert.deepEqual(
        resolveWidgetCoordinates({ placement: placement as WidgetPlacement }),
        expected,
        `Mismatch for placement="${placement}"`,
      );
    }

    // All 4 pinTo targets
    assert.equal(WIDGET_PIN_TARGETS.length, 4);
    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "bottomRight",
        position: {
          xPct: 100,
          yPct: 100,
          anchorX: "right",
          anchorY: "bottom",
          offsetX: 0,
          offsetY: 0,
          pinTo: "headerBelow",
        },
      }),
      { xPct: 100, yPct: 0, anchorX: "right", anchorY: "top", offsetX: -14, offsetY: 14 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "topCenter",
        position: {
          xPct: 50,
          yPct: 0,
          anchorX: "center",
          anchorY: "top",
          offsetX: 0,
          offsetY: 0,
          pinTo: "composerTop",
        },
      }),
      { xPct: 50, yPct: 100, anchorX: "center", anchorY: "bottom", offsetX: 0, offsetY: -88 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "middleLeft",
        position: {
          xPct: 0,
          yPct: 50,
          anchorX: "left",
          anchorY: "center",
          offsetX: 0,
          offsetY: 0,
          pinTo: "outerMargin",
        },
      }),
      { xPct: 0, yPct: 50, anchorX: "left", anchorY: "center", offsetX: -24, offsetY: 0 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "middleRight",
        position: {
          xPct: 100,
          yPct: 50,
          anchorX: "right",
          anchorY: "center",
          offsetX: 0,
          offsetY: 0,
          pinTo: "outerMargin",
        },
      }),
      { xPct: 100, yPct: 50, anchorX: "right", anchorY: "center", offsetX: 24, offsetY: 0 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "topLeft",
        position: {
          xPct: 0,
          yPct: 0,
          anchorX: "left",
          anchorY: "top",
          offsetX: 0,
          offsetY: 0,
          pinTo: "columnEdge",
        },
      }),
      { xPct: 0, yPct: 0, anchorX: "left", anchorY: "top", offsetX: 14, offsetY: 12 },
    );

    // Custom placement preserves explicit coordinates and clamps out-of-range / NaN values safely
    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "custom",
        position: {
          xPct: 27.5,
          yPct: 84,
          anchorX: "left",
          anchorY: "bottom",
          offsetX: 18,
          offsetY: -36,
        },
      }),
      { xPct: 27.5, yPct: 84, anchorX: "left", anchorY: "bottom", offsetX: 18, offsetY: -36 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "custom",
        position: {
          xPct: 250,
          yPct: -40,
          anchorX: "right",
          anchorY: "center",
          offsetX: 999,
          offsetY: -999,
        },
      }),
      { xPct: 100, yPct: 0, anchorX: "right", anchorY: "center", offsetX: 400, offsetY: -400 },
    );

    assert.deepEqual(
      resolveWidgetCoordinates({
        placement: "custom",
        position: {
          xPct: Number.NaN,
          yPct: Number.POSITIVE_INFINITY,
          anchorX: "center",
          anchorY: "top",
          offsetX: Number.NaN,
          offsetY: Number.NEGATIVE_INFINITY,
        },
      }),
      { xPct: 50, yPct: 0, anchorX: "center", anchorY: "top", offsetX: 0, offsetY: 0 },
    );
  });

  it("anchors full-width topEdgeBar/bottomRail hairlineBar with offsetY and pinTo composerTop, and renders multi-widget overlays with unique w0/w1 prefixes above status effects", () => {
    const recipe = getBuiltInPreset("deep-indigo")!;

    // bottomRail hairlineBar pinned to composerTop anchors at y="100%" with -88px composer clearance
    const composerRail = makeSampleWidget({
      id: "rail-composer",
      style: "hairlineBar",
      placement: "bottomRail",
      position: {
        xPct: 50,
        yPct: 100,
        anchorX: "center",
        anchorY: "bottom",
        offsetX: 0,
        offsetY: 0,
        pinTo: "composerTop",
      },
    });
    const composerOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [composerRail],
      snapshots: sampleSnapshots,
    });
    assert.ok(composerOverlay.body.includes('y="100%"'));
    assert.ok(composerOverlay.body.includes("translate(0 -91)"));
    assert.ok(composerOverlay.body.includes('data-widget-pin="composerTop"'));
    assert.equal(
      validateSvgXml(compileSurfaceSvg(recipe, "chatColumn", undefined, composerOverlay).svg).ok,
      true,
    );

    // topEdgeBar hairlineBar honoring explicit offsetY
    const offsetTopRail = makeSampleWidget({
      id: "rail-top-offset",
      style: "hairlineBar",
      placement: "topEdgeBar",
      position: {
        xPct: 50,
        yPct: 0,
        anchorX: "center",
        anchorY: "top",
        offsetX: 0,
        offsetY: 22,
      },
    });
    const offsetTopOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [offsetTopRail],
      snapshots: sampleSnapshots,
    });
    assert.ok(offsetTopOverlay.body.includes('y="0%"'));
    assert.ok(offsetTopOverlay.body.includes("translate(0 22)"));

    // Multi-widget rendering at distinct positions with unique w0, w1, w2 prefixes + mixed reactToAnimations
    const w0 = makeSampleWidget({
      id: "hud-pill",
      style: "glassPill",
      placement: "topRight",
      reactToAnimations: true,
    });
    const w1 = makeSampleWidget({
      id: "hud-ring",
      style: "ringGauge",
      placement: "bottomLeft",
      reactToAnimations: false,
    });
    const w2 = makeSampleWidget({
      id: "hud-custom",
      style: "metricCard",
      placement: "custom",
      position: {
        xPct: 68,
        yPct: 42,
        anchorX: "center",
        anchorY: "center",
        offsetX: 8,
        offsetY: -12,
      },
      reactToAnimations: true,
    });

    const sweepPulse: EffectPulse = {
      nonce: "p-sweep-1",
      trigger: "turnDone",
      animation: "sweep",
      color: "#7dd3fc",
      intensity: 0.45,
      durationMs: 2200,
      createdAt: 1000,
      expiresAt: 3200,
    };

    const multiOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [w0, w1, w2],
      snapshots: sampleSnapshots,
      runtime: { baseStatus: "done", pulse: sweepPulse },
    });

    assert.ok(multiOverlay.body.includes('data-widgets-count="3"'));
    assert.ok(multiOverlay.body.includes('data-widget-prefix="w0"'));
    assert.ok(multiOverlay.body.includes('data-widget-prefix="w1"'));
    assert.ok(multiOverlay.body.includes('data-widget-prefix="w2"'));
    assert.ok(multiOverlay.defs.includes('id="w0-gp"'));
    assert.ok(multiOverlay.defs.includes('id="w1-rg-halo"'));
    assert.ok(multiOverlay.body.includes('x="68%" y="42%" overflow="visible"'));

    // w0 and w2 react to animations; w1 opts out (reactToAnimations: false)
    assert.ok(multiOverlay.css.includes("@keyframes w0-shimmer"));
    assert.equal(multiOverlay.css.includes("@keyframes w1-shimmer"), false);
    assert.ok(multiOverlay.css.includes("@keyframes w2-shimmer"));

    const compiledMulti = compileEffectOverlaySvg(
      recipe,
      { baseStatus: "done", pulse: sweepPulse },
      multiOverlay,
    );
    assert.equal(validateSvgXml(compiledMulti).ok, true);
    const sweepIdx = compiledMulti.indexOf('data-effect-animation="sweep"');
    const widgetsIdx = compiledMulti.indexOf('class="ts-widgets-layer"');
    assert.ok(sweepIdx > 0, "Expected sweep effect in compiled SVG");
    assert.ok(widgetsIdx > sweepIdx, "Multi-widget layer must render above status effects");
  });

  it("strictly XML-escapes dynamic labels, widget names, and untrusted XSS payloads", () => {
    const recipe = getBuiltInPreset("deep-indigo")!;
    const evilWidget = makeSampleWidget({
      name: '<script>alert("xss")</script> & "HUD"',
      metrics: [
        {
          id: "xss-m",
          label: `<img src=x onerror=alert(1)> & 'a'`,
          sourceId: "src-evil",
          valueKey: "val",
          subtitleKey: "sub",
          unit: "<svg>",
        },
      ],
    });
    const evilSnaps: Record<string, WidgetRuntimeDatum> = {
      "src-evil": {
        sourceId: "src-evil",
        updatedAt: 1000,
        status: "ok",
        values: {
          val: `<script>evil()</script> & "42"`,
          sub: `]]> <foreignObject>bad</foreignObject>`,
        },
        history: {},
      },
    };

    const overlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [evilWidget],
      snapshots: evilSnaps,
    });
    const compiled = compileSurfaceSvg(recipe, "chatColumn", undefined, overlay);
    const valid = validateSvgXml(compiled.svg);
    assert.equal(valid.ok, true, `Escaped SVG failed validation: ${valid.errors.join("; ")}`);
    assert.equal(compiled.svg.includes("<script>"), false);
    assert.equal(compiled.svg.includes("<foreignObject>"), false);
    assert.ok(compiled.svg.includes("&lt;script&gt;"));
  });

  it("emits responsive @media breakpoints, reduced-motion pause/hide, pulse harmony, and renders AFTER status effects", () => {
    const recipe = getBuiltInPreset("deep-indigo")!;
    const pulse: EffectPulse = {
      nonce: "p-harmony-1",
      trigger: "messageSent",
      animation: "waterRippleUp",
      color: "#52e5c7",
      intensity: 0.42,
      durationMs: 2800,
      createdAt: 1000,
      expiresAt: 3800,
    };

    const widget = makeSampleWidget({
      compactBelowPx: 540,
      minimalBelowPx: 360,
      reactToAnimations: true,
      hideOnReducedMotion: true,
    });

    const overlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [widget],
      snapshots: sampleSnapshots,
      runtime: { baseStatus: "working", pulse },
    });

    // Responsive CSS & reduced motion
    assert.ok(overlay.css.includes("@media (max-width: 540px)"));
    assert.ok(overlay.css.includes("@media (max-width: 360px)"));
    assert.ok(overlay.css.includes("prefers-reduced-motion: reduce"));
    assert.ok(overlay.css.includes("display: none;"));
    assert.ok(overlay.css.includes("240ms cubic-bezier(0.22, 1, 0.36, 1)"));

    // Pulse harmony attributes
    assert.ok(overlay.body.includes('data-widget-harmony="true"'));
    assert.ok(overlay.body.includes('data-widget-harmony-color="#52e5c7"'));
    assert.ok(overlay.body.includes('data-widget-pulse="waterRippleUp"'));

    // Z-order: widgets layer MUST appear AFTER status effect layer in compiled SVG
    const effectSvg = compileEffectOverlaySvg(
      recipe,
      { baseStatus: "working", pulse },
      overlay,
    );
    assert.equal(validateSvgXml(effectSvg).ok, true);
    const effectIdx = effectSvg.indexOf('data-effect-animation="waterRippleUp"');
    const widgetsIdx = effectSvg.indexOf('class="ts-widgets-layer"');
    assert.ok(effectIdx > 0, "Expected status effect in overlay SVG");
    assert.ok(widgetsIdx > effectIdx, "Widgets layer must render AFTER status effects");

    // Chat surface must remain completely clean of widgets
    const chatOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chat",
      widgets: [makeSampleWidget({ surfaces: "both" })],
      snapshots: sampleSnapshots,
    });
    assert.equal(chatOverlay.body, "");
  });

  it("handles min>=100 without max, prototype-key sourceId safely, hairlineBar explicit separator, and clean truncation without space before ellipsis", () => {
    const recipe = getBuiltInPreset("deep-indigo")!;

    // min >= 100 with omitted max uses min + 100 (ratio = 0.5 for value 150)
    const highMinMetric = {
      id: "m-high-min",
      label: "Offset",
      sourceId: "src-1",
      valueKey: "offset",
      min: 100,
    };
    const accent = resolveMetricAccent(highMinMetric, 150, recipe);
    assert.equal(accent.ratio, 0.5);

    // Prototype-key sourceId in snapshots lookup must never crash
    const protoWidget = makeSampleWidget({
      metrics: [
        {
          id: "m-proto",
          label: "API 5h",
          sourceId: "constructor",
          valueKey: "v",
          showSparkline: true,
        },
      ],
    });
    const protoOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [protoWidget],
      snapshots: {},
    });
    assert.equal(
      validateSvgXml(compileSurfaceSvg(recipe, "chatColumn", undefined, protoOverlay).svg).ok,
      true,
    );
    // Compact label truncation trims trailing space before ellipsis ("API…", never "API …")
    assert.ok(protoOverlay.body.includes("API…"));
    assert.equal(protoOverlay.body.includes("API …"), false);

    // hairlineBar topEdgeBar uses explicit <tspan> pipe separator instead of collapsing spaces
    const edgeOverlay = renderWidgetsOverlay({
      recipe,
      surface: "chatColumn",
      widgets: [makeSampleWidget({ style: "hairlineBar", placement: "topEdgeBar" })],
      snapshots: sampleSnapshots,
    });
    assert.ok(edgeOverlay.body.includes("<tspan"));
    assert.ok(edgeOverlay.body.includes("|"));
    assert.equal(
      validateSvgXml(compileSurfaceSvg(recipe, "chatColumn", undefined, edgeOverlay).svg).ok,
      true,
    );
  });
});
