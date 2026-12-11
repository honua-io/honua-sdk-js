// @vitest-environment jsdom
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Polygon } from "geojson";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SAMPLE_POLYS: Feature<Polygon, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "t-1",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.5, 20.8],
          [-156.48, 20.8],
          [-156.48, 20.82],
          [-156.5, 20.82],
          [-156.5, 20.8],
        ],
      ],
    },
    properties: {
      name: "Wailuku",
      district: "Central",
      adoption_rate_pct: 42,
      solar: 420,
      households: 1000,
      risk_level: "Critical",
      backup_power: "Yes",
      distance_km: 8.5,
      height_m: 45,
    },
  },
  {
    type: "Feature",
    id: "t-2",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.46, 20.86],
          [-156.44, 20.86],
          [-156.44, 20.88],
          [-156.46, 20.88],
          [-156.46, 20.86],
        ],
      ],
    },
    properties: {
      name: "Kahului",
      district: "Central",
      adoption_rate_pct: 58,
      solar: 580,
      households: 1000,
      risk_level: "High",
      backup_power: "Yes",
      distance_km: 1.2,
      height_m: 28,
    },
  },
  {
    type: "Feature",
    id: "t-3",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.68, 20.87],
          [-156.66, 20.87],
          [-156.66, 20.89],
          [-156.68, 20.89],
          [-156.68, 20.87],
        ],
      ],
    },
    properties: {
      name: "Lahaina",
      district: "West",
      adoption_rate_pct: 24,
      solar: 240,
      households: 1000,
      risk_level: "Moderate",
      backup_power: "No",
      distance_km: 3.4,
      height_m: 15,
    },
  },
  {
    type: "Feature",
    id: "t-4",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.45, 20.72],
          [-156.43, 20.72],
          [-156.43, 20.74],
          [-156.45, 20.74],
          [-156.45, 20.72],
        ],
      ],
    },
    properties: {
      name: "Kihei",
      district: "South",
      adoption_rate_pct: 76,
      solar: 760,
      households: 1000,
      risk_level: "Low",
      backup_power: "No",
      distance_km: 12.1,
      height_m: 62,
    },
  },
];

async function flush(ms = 25): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
}

describe("Round 3 Class C friction fixes & Tier 2 spatial capabilities", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("maui-tracts");
    window.history.replaceState(null, "", "/");
  });

  it("fixes chart field alias, legend % dedup, indicator where, table sort-by, layer-list title, and map preset precedence", async () => {
    registerHonuaSource("maui-tracts", { features: SAMPLE_POLYS, colorField: "district" });

    document.body.innerHTML = `
      <honua-exploration source="maui-tracts">
        <honua-map id="m1" preset="categorical" field="district" normalize-by="households"></honua-map>
        <honua-chart id="c-alias" group-by="district" stat="avg" field="adoption_rate_pct"></honua-chart>
        <honua-legend id="leg"></honua-legend>
        <honua-indicator id="kpi-yes" stat="count" where="backup_power=Yes" label="Backup Power"></honua-indicator>
        <honua-indicator id="kpi-or" stat="count" where="risk_level=Critical|High" label="High Hazard"></honua-indicator>
        <honua-feature-table id="tbl" fields="name,distance_km" sort-by="distance_km" sort-dir="asc"></honua-feature-table>
        <honua-layer-list id="ll"></honua-layer-list>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    // Programmatic setVisualization right after mount must NOT be overwritten by <honua-map preset="categorical">
    exp.context.setVisualization({
      kind: "choropleth",
      field: "adoption_rate_pct",
      palette: "yl-or-rd",
      unit: "%",
      classification: "quantile",
    });
    await flush();

    // 1. <honua-map> preserved programmatic choropleth preset
    expect(exp.context.getSnapshot().visualization?.kind).toBe("choropleth");
    expect(document.querySelectorAll("#m1 .honua-map-status-item").length).toBeGreaterThanOrEqual(2);

    // 2. <honua-chart stat="avg" field="adoption_rate_pct"> computes non-zero averages (alias for value-field)
    const centralVal = document.querySelector('#c-alias button[data-category="Central"] .honua-chart-val')?.textContent;
    expect(centralVal).toBe("50");

    // 3. <honua-legend> deduplicates "%" (never "Adoption Rate % (%)")
    const legTitle = document.querySelector("#leg .honua-panel-title")?.textContent ?? "";
    expect(legTitle).toContain("Adoption Rate %");
    expect(legTitle).not.toContain("(%)");

    // 4. <honua-indicator where="..."> supports single & pipe-OR predicates without synthetic 1/0 fields
    expect(document.querySelector("#kpi-yes .honua-kpi-value")?.textContent).toBe("2");
    expect(document.querySelector("#kpi-or .honua-kpi-value")?.textContent).toBe("2");

    // 5. <honua-feature-table sort-by="distance_km" sort-dir="asc"> sorts ascending on first paint
    const firstRowName = document.querySelector("#tbl tbody tr td")?.textContent;
    expect(firstRowName).toBe("Kahului"); // distance_km = 1.2

    // 6. <honua-layer-list> humanizes raw slug sourceId ("maui-tracts" -> "Maui Tracts")
    expect(document.querySelector("#ll")?.textContent).toContain("Maui Tracts");
  });

  it("supports Tier 2 G7 3D extrusion legend/preset, G8 draw-mode spatial filter & readout, and G10 histogram + sync-url", async () => {
    registerHonuaSource("maui-tracts", { features: SAMPLE_POLYS, colorField: "district" });

    document.body.innerHTML = `
      <honua-exploration source="maui-tracts" sync-url>
        <honua-map id="m-draw" draw-mode="both"></honua-map>
        <honua-legend id="leg-ext"></honua-legend>
        <honua-chart id="hist" type="histogram" field="adoption_rate_pct" bins="4"></honua-chart>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const mapEl = document.querySelector("#m-draw") as HonuaMapElement;
    await flush();

    // G7: Extrusion preset renders in legend and snapshot
    exp.context.setVisualization({
      kind: "extrusion",
      heightField: "height_m",
      heightScale: 2,
      colorField: "adoption_rate_pct",
      palette: "yl-or-rd",
      unit: "m",
    });
    await flush();
    expect(document.querySelector("#leg-ext")?.textContent).toContain("3D Extrusion");

    // G8: Draw polygon publishes keyed `ownerId: "draw"` spatial filter + live acres/ha readout
    let drawDetail: any = null;
    mapEl.addEventListener("honua:draw-change", (ev) => {
      drawDetail = (ev as CustomEvent).detail;
    });
    // Box covering only Kahului (t-2) around [-156.46.. -156.44, 20.86.. 20.88]
    mapEl.setDrawGeometry({
      type: "Polygon",
      coordinates: [
        [
          [-156.47, 20.85],
          [-156.43, 20.85],
          [-156.43, 20.89],
          [-156.47, 20.89],
          [-156.47, 20.85],
        ],
      ],
    });
    await flush();
    expect(drawDetail?.acres).toBeGreaterThan(100);
    expect(document.querySelector("#m-draw [data-draw-readout]")?.textContent).toContain("ac");
    expect(exp.context.getSnapshot().filterClauses.draw).toBeDefined();
    expect(exp.context.getSnapshot().features).toHaveLength(1);
    expect(exp.context.getSnapshot().features[0].id).toBe("t-2");

    // Clear draw restores all 4 features and removes keyed "draw" clause
    mapEl.clearDraw();
    await flush();
    expect(exp.context.getSnapshot().filterClauses.draw).toBeUndefined();
    expect(exp.context.getSnapshot().features).toHaveLength(4);

    // G10: Histogram renders 4 bins & cross-filters on click
    const bins = document.querySelectorAll<HTMLButtonElement>("#hist button[data-hist-bin]");
    expect(bins).toHaveLength(4);
    bins[3].click(); // highest bin (contains Kihei = 76)
    await flush();
    expect(exp.context.getSnapshot().features.length).toBeLessThan(4);

    // G10: sync-url writes basemap, search, and filters to location.hash
    exp.context.setBasemap("dark");
    exp.context.setSearch("Kihei");
    await flush(180);
    expect(window.location.hash).toContain("basemap=dark");
    expect(window.location.hash).toContain("search=Kihei");
    expect(window.location.hash).toContain("filters=");
  });

  it("supports Tier 2 G9 continuous dual-map camera sync with actorId echo suppression", async () => {
    registerHonuaSource("maui-tracts", { features: SAMPLE_POLYS });
    document.body.innerHTML = `
      <honua-exploration source="maui-tracts">
        <honua-map id="left-map" publish="camera,extent" follow="camera" zoom="10"></honua-map>
        <honua-map id="right-map" publish="camera,extent" follow="camera" zoom="10"></honua-map>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await flush();

    // Clicking Zoom In on left-map publishes camera state to ExplorationContext; right-map follows with zero loop
    const zoomBtn = document.querySelector<HTMLButtonElement>('#left-map button[data-map-action="zoom-in"]');
    expect(zoomBtn).not.toBeNull();
    zoomBtn?.click();
    await flush();

    const cam = exp.context.getSnapshot().camera;
    expect(cam).not.toBeNull();
    expect(cam?.zoom).toBeGreaterThan(10);
    const seqAfter = cam?.seq ?? 0;
    await flush(50);
    // Ensure zero echo loop incremented camera.seq
    expect(exp.context.getSnapshot().camera?.seq).toBe(seqAfter);
  });
});
