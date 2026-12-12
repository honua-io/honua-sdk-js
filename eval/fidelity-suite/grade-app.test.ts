import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeAppSource,
  detectLeakedCodecChunks,
  evaluateAntiMockupGate,
  getScenarioById,
  loadScenarios,
  scoreFidelity,
} from "./grade-app.mjs";
import { computeAbSummary, generateReport } from "./report.mjs";

const SUITE_DIR = import.meta.dirname;
const EXPECTED_SCENARIO_IDS = [
  "g1-proximity-locator",
  "g2-zone-lookup",
  "g3-rate-choropleth",
  "g4-live-telemetry-ops",
  "g5-narrative-story",
  "g6-field-qa-editor",
  "g7-3d-building-massing",
  "g8-draw-measure-screen",
  "g9-dual-sync-compare",
  "g10-url-state-bi",
  "g11-cloud-native-atlas",
  "g12-react-workbench",
  "p1-dark-site-selection",
  "p2-collaborative-canvas",
  "p3-editorial-story-atlas",
  "p4-split-asset-explorer",
  "d1-stac-catalog-portal",
  "d2-isochrone-routing",
  "d3-animated-trajectories",
  "d4-weighted-suitability",
  "d5-data-drop-style-studio",
  "d6-indoor-floorplan",
  "d7-3d-globe-relief",
  "d8-hotspot-bivariate-atlas",
  "d9-mobile-field-reporter",
  "d10-gallery-portfolio-portal",
];

// Encoded third-party vendor/product trademark denylist so zero trademark literals appear in repo files.
const BLOCKED_TRADEMARK_B64 = [
  "ZXNyaQ==",
  "YXJjZ2lz",
  "YXJjbWFw",
  "c3RvcnltYXBz",
  "bWFwYm94",
  "Y2FydG8=",
  "ZmVsdA==",
  "a2VwbGVy",
  "cWdpcyE=",
  "cWdpcyA=",
  "bGVhZmxldA==",
  "Z29vZ2xlIG1hcHM=",
  "aGVyZSBtYXBz",
  "YmluZyBtYXBz",
  "dG9tdG9t",
  "c3RhZGlh",
  "bWFwdGlsZXI=",
  "ZGVjay5nbA==",
];

function decodeBlockedTrademarks(): string[] {
  return BLOCKED_TRADEMARK_B64.map((b64) => Buffer.from(b64, "base64").toString("utf8").trim());
}

function makePerfectEvidence(overrides: Record<string, unknown> = {}) {
  return {
    functional: {
      mapCanvasPresent: true,
      hasAppShell: true,
      hasRenderedData: true,
      kpiCount: 4,
      tableOrListRowCount: 12,
      interactiveControlCategoryCount: 3,
      hasExportOrDomainAction: true,
      ...(overrides.functional as Record<string, unknown> | undefined),
    },
    cartographic: {
      hasRealBasemap: true,
      mapInstanceExposed: true,
      styleLayerCount: 64,
      isBlankHonuaBgOnly: false,
      scaleBarVisible: true,
      canvasNonEmpty: true,
      canvasWidth: 1020,
      canvasHeight: 540,
      canvasUniqueColors: 140,
      basemapSwitcherPresent: true,
      basemapSwitcherInsideMap: true,
      basemapSwitcherWidthPx: 36,
      honuaPrimaryFillCount: 36,
      honuaPrimaryPointCount: 36,
      customGeoJsonFillCount: 36,
      customGeoJsonFeatureCount: 36,
      hasRenderedPolygons: true,
      hasRenderedFeatures: true,
      desktopOverflowPx: 0,
      mobileOverflowPx: 0,
      desktopMapRatio: 1.0,
      mobileMapRatio: 0.55,
      mobileCanvasWidth: 390,
      mobileCanvasHeight: 464,
      projectionType: "mercator",
      ...(overrides.cartographic as Record<string, unknown> | undefined),
    },
    reactivity: {
      panZoomWorked: true,
      panZoomUpdatedDom: true,
      controlInteractionExecuted: true,
      controlInteractionUpdatedDom: true,
      secondaryInteractionWorked: true,
      interactionErrorCount: 0,
      ...(overrides.reactivity as Record<string, unknown> | undefined),
    },
    runtime: {
      pageErrorCount: 0,
      consoleErrorCount: 0,
      httpErrorCount: 0,
      viteBuildPassed: true,
      viteBuildMs: 850,
      leakedCodecChunks: [],
      leakedCodecViolation: false,
      ...(overrides.runtime as Record<string, unknown> | undefined),
    },
    hygiene: {
      tscPassed: true,
      tscErrorCount: 0,
      asAnyCount: 0,
      rawMaplibreMapCount: 0,
      rawMoveendHackCount: 0,
      retiredWireTerms: [],
      retiredWireTermCount: 0,
      srcPeekCount: 0,
      appGlueLoc: 95,
      dataLoc: 180,
      totalLoc: 540,
      ...(overrides.hygiene as Record<string, unknown> | undefined),
    },
    telemetry: {
      ttfb_sec: 72,
      elapsed_sec: 210,
      src_peek_count: 0,
      ...(overrides.telemetry as Record<string, unknown> | undefined),
    },
  };
}

describe("scenarios.v1.json schema & vendor neutrality", () => {
  it("contains all 26 required archetypes with valid SLA and declarative checks", () => {
    const manifest = loadScenarios();
    expect(manifest.scenarios).toHaveLength(26);
    expect(manifest.scenarios.map((s: { id: string }) => s.id)).toEqual(EXPECTED_SCENARIO_IDS);

    const requiredCheckKeys = [
      "expectPolygons",
      "expectBasemapSwitcher",
      "expectScaleBar",
      "expectFollowExtent",
      "expectLegendCrossFilter",
      "expectCodecChunksAllowed",
    ];

    for (const s of manifest.scenarios) {
      expect(typeof s.title).toBe("string");
      expect(s.title.length).toBeGreaterThan(5);
      expect([1, 2, 3]).toContain(s.tier);
      expect(typeof s.prompt).toBe("string");
      expect(s.prompt.length).toBeGreaterThan(120);
      expect(s.sla.minFidelityScore).toBe(90);
      expect(typeof s.sla.maxTtfbSec).toBe("number");
      expect(s.sla.maxTtfbSec).toBeGreaterThanOrEqual(120);
      expect(s.sla.maxTtfbSec).toBeLessThanOrEqual(240);
      expect(typeof s.sla.maxGlueLoc).toBe("number");
      expect(s.sla.maxGlueLoc).toBeGreaterThan(50);

      for (const key of requiredCheckKeys) {
        expect(typeof s.checks[key]).toBe("boolean");
      }

      if (s.checks.minDesktopMapRatio !== undefined) {
        expect(typeof s.checks.minDesktopMapRatio).toBe("number");
        expect(s.checks.minDesktopMapRatio).toBeGreaterThan(0);
        expect(s.checks.minDesktopMapRatio).toBeLessThanOrEqual(1);
      }
      if (s.checks.minMobileMapRatio !== undefined) {
        expect(typeof s.checks.minMobileMapRatio).toBe("number");
        expect(s.checks.minMobileMapRatio).toBeGreaterThan(0);
        expect(s.checks.minMobileMapRatio).toBeLessThanOrEqual(1);
      }

      // Pure product-requirement prompt: zero Honua internal API hints
      expect(s.prompt).not.toMatch(/honua-|@honua\/|defineHonuaElements|registerHonuaSource|HonuaClient/i);
    }

    // Tier 1 archetypes are G1-G3; Tier 2 are G4-G12; Tier 3 are P1-P4 & D1-D10
    expect(manifest.scenarios.filter((s: { tier: number }) => s.tier === 1).map((s: { id: string }) => s.id)).toEqual([
      "g1-proximity-locator",
      "g2-zone-lookup",
      "g3-rate-choropleth",
    ]);
    expect(manifest.scenarios.filter((s: { tier: number }) => s.tier === 2)).toHaveLength(9);
    expect(manifest.scenarios.filter((s: { tier: number }) => s.tier === 3)).toHaveLength(14);

    expect(getScenarioById("g6-field-qa-editor").checks.expectPolygons).toBe(false);
    expect(getScenarioById("g11-cloud-native-atlas").checks.expectCodecChunksAllowed).toBe(true);
    expect(getScenarioById("g3-rate-choropleth").checks.expectPolygons).toBe(true);

    // P1-P4 visual diversity ratio thresholds
    for (const id of ["p1-dark-site-selection", "p2-collaborative-canvas", "p3-editorial-story-atlas"]) {
      const s = getScenarioById(id);
      expect(s.checks.minDesktopMapRatio).toBe(0.85);
      expect(s.checks.minMobileMapRatio).toBe(0.4);
    }
    const p4 = getScenarioById("p4-split-asset-explorer");
    expect(p4.checks.minDesktopMapRatio).toBe(0.65);
    expect(p4.checks.minMobileMapRatio).toBe(0.4);

    // D7 globe projection check
    const d7 = getScenarioById("d7-3d-globe-relief");
    expect(d7.checks.expectProjection).toBe("globe");
    expect(d7.checks.minDesktopMapRatio).toBe(0.85);
    expect(d7.checks.minMobileMapRatio).toBe(0.4);

    // D1 cloud-native catalog allows codec chunks and expects footprint polygons
    const d1 = getScenarioById("d1-stac-catalog-portal");
    expect(d1.checks.expectCodecChunksAllowed).toBe(true);
    expect(d1.checks.expectPolygons).toBe(true);
  });

  it("has zero third-party vendor or product trademark names across the entire fidelity-suite", () => {
    const blocked = decodeBlockedTrademarks();
    const filesToScan = [
      "scenarios.v1.json",
      "grade-app.mjs",
      "report.mjs",
      "grade-app.test.ts",
      "vitest.config.ts",
    ];
    for (const rel of filesToScan) {
      const content = readFileSync(resolve(SUITE_DIR, rel), "utf8");
      for (const term of blocked) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`\\b${escaped}\\b`, "i");
        expect(content, `Unexpected trademark token in ${rel}`).not.toMatch(re);
      }
    }
  });
});

describe("D2 Anti-Mockup Gate (hard fail 0/25)", () => {
  const g3 = getScenarioById("g3-rate-choropleth");

  it("hard-fails D2 to 0/25 on a blank honua-bg basemap", () => {
    const evidence = makePerfectEvidence({
      cartographic: {
        hasRealBasemap: false,
        styleLayerCount: 1,
        isBlankHonuaBgOnly: true,
      },
    });
    const res = scoreFidelity(evidence, g3, "skills");
    expect(res.antiMockup.passed).toBe(false);
    expect(res.dimensions.d2Cartographic.score).toBe(0);
    expect(res.total).toBe(75);
    expect(res.passSla).toBe(false);
  });

  it("hard-fails D2 to 0/25 on a 0-polygon choropleth even when point markers render", () => {
    const evidence = makePerfectEvidence({
      cartographic: {
        honuaPrimaryFillCount: 0,
        customGeoJsonFillCount: 0,
        hasRenderedPolygons: false,
        honuaPrimaryPointCount: 36,
        hasRenderedFeatures: true,
      },
    });
    const res = scoreFidelity(evidence, g3, "skills");
    expect(res.antiMockup.passed).toBe(false);
    expect(res.antiMockup.failures.some((f: string) => f.includes("0 rendered polygon"))).toBe(true);
    expect(res.dimensions.d2Cartographic.score).toBe(0);
    expect(res.passSla).toBe(false);
  });

  it("hard-fails D2 to 0/25 when in-map basemap switcher exceeds 56px or horizontal overflow > 0", () => {
    const wideSwitcher = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { basemapSwitcherWidthPx: 180 } }).cartographic,
      g3,
      "skills",
    );
    expect(wideSwitcher.passed).toBe(false);

    const mobileOverflow = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { mobileOverflowPx: 14 } }).cartographic,
      g3,
      "skills",
    );
    expect(mobileOverflow.passed).toBe(false);

    const missingScale = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { scaleBarVisible: false } }).cartographic,
      g3,
      "skills",
    );
    expect(missingScale.passed).toBe(false);
  });

  it("hard-fails D2 to 0/25 when mobile map collapses to 0% or drops below minMobileMapRatio / minDesktopMapRatio", () => {
    const p3 = getScenarioById("p3-editorial-story-atlas");
    const collapsedMobile = scoreFidelity(
      makePerfectEvidence({
        cartographic: {
          desktopMapRatio: 1.0,
          mobileMapRatio: 0,
          mobileCanvasWidth: 390,
          mobileCanvasHeight: 0,
        },
      }),
      p3,
      "skills",
    );
    expect(collapsedMobile.antiMockup.passed).toBe(false);
    expect(collapsedMobile.antiMockup.failures.some((f: string) => f.includes("mobile map collapsed (0%"))).toBe(true);
    expect(collapsedMobile.dimensions.d2Cartographic.score).toBe(0);
    expect(collapsedMobile.passSla).toBe(false);

    // Even scenarios without explicit minMobileMapRatio fail if mobile map collapses to 0%
    const g3Collapsed = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { mobileMapRatio: 0 } }).cartographic,
      g3,
      "skills",
    );
    expect(g3Collapsed.passed).toBe(false);
    expect(g3Collapsed.failures.some((f: string) => f.includes("mobile map collapsed"))).toBe(true);

    // Below threshold mobileMapRatio
    const crampedMobile = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { mobileMapRatio: 0.25 } }).cartographic,
      p3,
      "skills",
    );
    expect(crampedMobile.passed).toBe(false);
    expect(crampedMobile.failures.some((f: string) => f.includes("mobile map ratio 25.0% < required 40%"))).toBe(true);

    // Below threshold desktopMapRatio
    const boxedDesktop = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { desktopMapRatio: 0.55 } }).cartographic,
      p3,
      "skills",
    );
    expect(boxedDesktop.passed).toBe(false);
    expect(boxedDesktop.failures.some((f: string) => f.includes("desktop map ratio 55.0% < required 85%"))).toBe(true);

    // Compliant P3 passes 100/100
    const p3Pass = scoreFidelity(
      makePerfectEvidence({ cartographic: { desktopMapRatio: 1.0, mobileMapRatio: 0.52 } }),
      p3,
      "skills",
    );
    expect(p3Pass.antiMockup.passed).toBe(true);
    expect(p3Pass.total).toBe(100);
  });

  it("enforces live globe projection on d7-3d-globe-relief and preserves legacy v1-v3 compatibility", () => {
    const d7 = getScenarioById("d7-3d-globe-relief");

    const flatMercator = scoreFidelity(
      makePerfectEvidence({
        cartographic: {
          desktopMapRatio: 1.0,
          mobileMapRatio: 0.52,
          projectionType: "mercator",
        },
      }),
      d7,
      "skills",
    );
    expect(flatMercator.antiMockup.passed).toBe(false);
    expect(
      flatMercator.antiMockup.failures.some((f: string) =>
        f.includes('expected map projection "globe", observed "mercator"'),
      ),
    ).toBe(true);
    expect(flatMercator.dimensions.d2Cartographic.score).toBe(0);
    expect(flatMercator.passSla).toBe(false);

    const missingProjection = evaluateAntiMockupGate(
      makePerfectEvidence({ cartographic: { projectionType: null } }).cartographic,
      d7,
      "skills",
    );
    expect(missingProjection.passed).toBe(false);

    const liveGlobe = scoreFidelity(
      makePerfectEvidence({
        cartographic: {
          desktopMapRatio: 1.0,
          mobileMapRatio: 0.52,
          projectionType: "globe",
        },
      }),
      d7,
      "skills",
    );
    expect(liveGlobe.antiMockup.passed).toBe(true);
    expect(liveGlobe.dimensions.d2Cartographic.score).toBe(25);
    expect(liveGlobe.total).toBe(100);
    expect(liveGlobe.passSla).toBe(true);

    // Legacy v1/v2/v3 evidence without desktopMapRatio / mobileMapRatio / projectionType still passes G3
    const legacyCarto = { ...makePerfectEvidence().cartographic } as Record<string, unknown>;
    delete legacyCarto.desktopMapRatio;
    delete legacyCarto.mobileMapRatio;
    delete legacyCarto.mobileCanvasWidth;
    delete legacyCarto.mobileCanvasHeight;
    delete legacyCarto.projectionType;
    const legacyRes = scoreFidelity(
      { ...makePerfectEvidence(), cartographic: legacyCarto },
      g3,
      "skills",
    );
    expect(legacyRes.antiMockup.passed).toBe(true);
    expect(legacyRes.total).toBe(100);
  });
});

describe("100-point fidelity rubric arithmetic", () => {
  const g1 = getScenarioById("g1-proximity-locator");
  const g3 = getScenarioById("g3-rate-choropleth");
  const g11 = getScenarioById("g11-cloud-native-atlas");

  it("awards exact 100/100 (30+25+20+15+10) for a perfect compliant app", () => {
    const res = scoreFidelity(makePerfectEvidence(), g3, "skills");
    expect(res.dimensions.d1Functional.score).toBe(30);
    expect(res.dimensions.d2Cartographic.score).toBe(25);
    expect(res.dimensions.d3Reactivity.score).toBe(20);
    expect(res.dimensions.d4Runtime.score).toBe(15);
    expect(res.dimensions.d5Hygiene.score).toBe(10);
    expect(res.total).toBe(100);
    expect(res.passFidelity).toBe(true);
    expect(res.passTtfb).toBe(true);
    expect(res.passSla).toBe(true);
  });

  it("penalizes raw MapLibre constructor & moveend hacks on skills arm, but exempts no-skills control", () => {
    const evidence = makePerfectEvidence({
      hygiene: { rawMaplibreMapCount: 1, rawMoveendHackCount: 1 },
    });
    const skillsRes = scoreFidelity(evidence, g1, "skills");
    const controlRes = scoreFidelity(evidence, g1, "no-skills");
    expect(skillsRes.dimensions.d5Hygiene.score).toBe(8);
    expect(controlRes.dimensions.d5Hygiene.score).toBe(10);
  });

  it("enforces codec chunk budget, runtime errors, build time, and TTFB SLA accurately", () => {
    const slowLeaking = makePerfectEvidence({
      runtime: {
        pageErrorCount: 1,
        consoleErrorCount: 0,
        httpErrorCount: 1,
        viteBuildMs: 2500,
        leakedCodecChunks: ["geotiff-abc123.js"],
        leakedCodecViolation: true,
      },
      hygiene: {
        tscErrorCount: 0,
        asAnyCount: 2,
        srcPeekCount: 1,
        appGlueLoc: 400,
      },
      telemetry: { ttfb_sec: 145 },
    });
    const res = scoreFidelity(slowLeaking, g3, "skills");
    // D4: 0 (pageErr) + 4 (console) + 0 (http) + 1 (2500ms build) + 0 (leaked codec) = 5
    expect(res.dimensions.d4Runtime.score).toBe(5);
    // D5: 3 (tsc) + 0 (asAny) + 2 (map) + 0 (srcPeek) + 0 (400 > 1.5*220) = 5
    expect(res.dimensions.d5Hygiene.score).toBe(5);
    expect(res.total).toBe(85);
    expect(res.passFidelity).toBe(false);
    expect(res.passTtfb).toBe(false);
    expect(res.passSla).toBe(false);

    // g11 allows codec chunks
    const tempDist = mkdtempSync(join(tmpdir(), "honua-codec-test-"));
    try {
      mkdirSync(join(tempDist, "assets"), { recursive: true });
      writeFileSync(join(tempDist, "assets", "geotiff-chunk.js"), "// codec");
      expect(detectLeakedCodecChunks(tempDist, g3.checks.expectCodecChunksAllowed).violation).toBe(true);
      expect(detectLeakedCodecChunks(tempDist, g11.checks.expectCodecChunksAllowed).violation).toBe(false);
    } finally {
      rmSync(tempDist, { recursive: true, force: true });
    }
  });
});

describe("static analyzer & Markdown report aggregator", () => {
  it("separates glue LOC from data LOC and detects hygiene patterns while ignoring comments", () => {
    const tempApp = mkdtempSync(join(tmpdir(), "honua-src-test-"));
    try {
      mkdirSync(join(tempApp, "src", "data"), { recursive: true });
      writeFileSync(
        join(tempApp, "src", "main.ts"),
        [
          "// comment mentioning as any and moveend should not count",
          "const x = value as any;",
          "const m = new maplibregl.Map({ container: 'map' });",
          "m.on('moveend', () => {});",
          "const q = { outFields: '*' };",
        ].join("\n"),
      );
      writeFileSync(join(tempApp, "src", "data.ts"), "export const ROWS = [1, 2, 3];\nexport const TYPE = 'Polygon';\n");
      writeFileSync(join(tempApp, "src", "data", "tracts.ts"), "export const TRACTS = [];\n");
      writeFileSync(join(tempApp, "vite.config.ts"), "export default {};\n");
      writeFileSync(join(tempApp, "index.html"), "<!doctype html><html></html>\n");

      const stats = analyzeAppSource(tempApp);
      expect(stats.appGlueLoc).toBe(5);
      expect(stats.dataLoc).toBe(3);
      expect(stats.totalLoc).toBe(10);
      expect(stats.asAnyCount).toBe(1);
      expect(stats.rawMaplibreMapCount).toBe(1);
      expect(stats.rawMoveendHackCount).toBe(1);
      expect(stats.retiredWireTerms).toEqual(["outFields"]);
      expect(stats.hasStaticPolygonGeometry).toBe(true);
    } finally {
      rmSync(tempApp, { recursive: true, force: true });
    }
  });

  it("computes paired A/B speedup, fidelity lift, glue LOC reduction, and error-rate drop", () => {
    const g1 = getScenarioById("g1-proximity-locator");
    const controlEv = makePerfectEvidence({
      reactivity: { panZoomUpdatedDom: false, controlInteractionUpdatedDom: false, controlInteractionExecuted: true },
      runtime: { consoleErrorCount: 1, httpErrorCount: 1, viteBuildMs: 1400 },
      hygiene: { appGlueLoc: 400, totalLoc: 900, rawMaplibreMapCount: 1, rawMoveendHackCount: 1 },
      telemetry: { ttfb_sec: 160, elapsed_sec: 480 },
    });
    const skillsEv = makePerfectEvidence({
      hygiene: { appGlueLoc: 100, totalLoc: 450 },
      telemetry: { ttfb_sec: 80, elapsed_sec: 240 },
    });

    const results = [
      { scenario: g1, arm: "no-skills", score: scoreFidelity(controlEv, g1, "no-skills"), evidence: controlEv },
      { scenario: g1, arm: "skills", score: scoreFidelity(skillsEv, g1, "skills"), evidence: skillsEv },
    ];

    const summary = computeAbSummary(results);
    expect(summary.pairCount).toBe(1);
    expect(summary.ttfbSpeedup).toBeCloseTo(2.0, 2);
    expect(summary.elapsedSpeedup).toBeCloseTo(2.0, 2);
    expect(summary.glueLocReductionPct).toBeCloseTo(75.0, 1);
    expect(summary.errorRateDropPct).toBeCloseTo(100.0, 1);
    expect(summary.fidelityLift).toBeGreaterThan(0);

    const md = generateReport(results);
    expect(md).toContain("Executive A/B Skill-Lift Summary");
    expect(md).toContain("2.00x faster");
    expect(md).toContain("-75.0%");
    expect(md).toContain("g1-proximity-locator");
  });
});
