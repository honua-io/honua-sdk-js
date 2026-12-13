// @vitest-environment jsdom
import {
  HONUA_ELEMENT_ATTRIBUTES,
  HONUA_THEME_CSS,
  type HonuaExplorationElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point } from "geojson";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UI_PALETTES, resolveUiPalette } from "../src/cartography.js";

const SAMPLE_SITES: Feature<Point, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "site-1",
    geometry: { type: "Point", coordinates: [-156.45, 20.88] },
    properties: { name: "Alpha", tier: "A", score: 92, demand: 120 },
  },
  {
    type: "Feature",
    id: "site-2",
    geometry: { type: "Point", coordinates: [-156.47, 20.82] },
    properties: { name: "Beta", tier: "B", score: 80, demand: 75 },
  },
  {
    type: "Feature",
    id: "site-3",
    geometry: { type: "Point", coordinates: [-156.42, 20.76] },
    properties: { name: "Gamma", tier: "C", score: 54, demand: 40 },
  },
  {
    type: "Feature",
    id: "site-4",
    geometry: { type: "Point", coordinates: [-156.51, 20.84] },
    properties: { name: "Delta", tier: "A", score: 35, demand: 25 },
  },
];

async function flush(ms = 25): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
}

describe("Round 5 full-bleed canvas/workbench layouts, glass/editorial surfaces, palettes & P2 polish", () => {
  beforeEach(() => {
    defineHonuaElements();
    registerHonuaSource("r5-sites", { features: SAMPLE_SITES, colorField: "tier" });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("r5-sites");
  });

  it("exposes surface & presentation attributes and full-bleed canvas/workbench + glass/editorial CSS", () => {
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-exploration"]).toContain("surface");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-exploration"]).toContain("presentation");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-alert-banner"]).toContain("nominal-label");

    expect(HONUA_THEME_CSS).toContain('honua-exploration[layout="canvas"]');
    expect(HONUA_THEME_CSS).toContain("height:100vh");
    expect(HONUA_THEME_CSS).toContain('honua-exploration[layout="workbench"]');
    expect(HONUA_THEME_CSS).toContain("grid-template-columns:minmax(0,1fr) 380px");
    expect(HONUA_THEME_CSS).toContain('honua-exploration[surface="glass"]');
    expect(HONUA_THEME_CSS).toContain("backdrop-filter:blur(16px)");
    expect(HONUA_THEME_CSS).toContain("rgba(255,255,255,.82)");
    expect(HONUA_THEME_CSS).toContain("rgba(11,17,25,.78)");
    expect(HONUA_THEME_CSS).toContain('honua-exploration[surface="editorial"]');
    expect(HONUA_THEME_CSS).toContain('Georgia,"Iowan Old Style",serif');
    expect(HONUA_THEME_CSS).toContain("width:310px");
    expect(HONUA_THEME_CSS).toContain("width:320px");
    expect(HONUA_THEME_CSS).toContain("max-height:calc(100vh - 112px)");
  });

  it("toggles floating docks via [data-honua-toggle] and presentation mode via Ctrl+. / Cmd+. only on layout=canvas", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r5-sites" layout="canvas" surface="glass" theme="dark">
        <honua-map center="-156.45,20.82" zoom="11"></honua-map>
        <div slot="top">
          <button type="button" id="t-left" data-honua-toggle="left">Left</button>
          <button type="button" id="t-right" data-honua-toggle="right">Right</button>
          <button type="button" id="t-pres" data-honua-toggle="presentation">Present</button>
        </div>
        <div slot="left"><honua-layer-list label="Layers"></honua-layer-list></div>
        <div slot="right"><honua-legend title="Sites"></honua-legend></div>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const leftBtn = document.querySelector<HTMLButtonElement>("#t-left")!;
    const rightBtn = document.querySelector<HTMLButtonElement>("#t-right")!;
    const presBtn = document.querySelector<HTMLButtonElement>("#t-pres")!;

    leftBtn.click();
    expect(exp.hasAttribute("data-collapsed-left")).toBe(true);
    leftBtn.click();
    expect(exp.hasAttribute("data-collapsed-left")).toBe(false);

    rightBtn.click();
    expect(exp.hasAttribute("data-collapsed-right")).toBe(true);
    rightBtn.click();
    expect(exp.hasAttribute("data-collapsed-right")).toBe(false);

    presBtn.click();
    expect(exp.hasAttribute("presentation")).toBe(true);
    presBtn.click();
    expect(exp.hasAttribute("presentation")).toBe(false);

    // Ctrl+. enters presentation mode; Cmd+. exits it
    document.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(exp.hasAttribute("presentation")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: ".", metaKey: true, bubbles: true, cancelable: true }));
    expect(exp.hasAttribute("presentation")).toBe(false);

    // Non-canvas layouts ignore Ctrl+.
    exp.setAttribute("layout", "workbench");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(exp.hasAttribute("presentation")).toBe(false);

    // Disconnecting cleans up document keydown listener
    exp.setAttribute("layout", "canvas");
    exp.remove();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(exp.hasAttribute("presentation")).toBe(false);
  });

  it("renders luminous plasma and cyan-glow palettes in <honua-map> and <honua-legend>", async () => {
    expect(UI_PALETTES.plasma).toEqual(["#3b0f70", "#8c2981", "#de4968", "#fe9f6d", "#fcfdbf"]);
    expect(UI_PALETTES["cyan-glow"]).toEqual(["#0e3a53", "#0d6e8a", "#14a3b8", "#38d9c0", "#b8fff0"]);
    expect(resolveUiPalette("plasma")).toEqual(UI_PALETTES.plasma);
    expect(resolveUiPalette("cyan-glow")).toEqual(UI_PALETTES["cyan-glow"]);

    document.body.innerHTML = `
      <honua-exploration source="r5-sites" layout="canvas" surface="glass" theme="dark">
        <honua-map center="-156.45,20.82" zoom="11" basemap="dark" preset="choropleth" field="score" breaks="40,60,80,90" palette="plasma"></honua-map>
        <div slot="right"><honua-legend title="Score"></honua-legend></div>
      </honua-exploration>
    `;
    await flush(50);

    const legend = document.querySelector("honua-legend")!;
    expect(legend.innerHTML).toContain("#3b0f70");
    expect(legend.innerHTML).toContain("#fcfdbf");

    const map = document.querySelector("honua-map")!;
    map.setAttribute("palette", "cyan-glow");
    await flush(40);
    expect(legend.innerHTML).toContain("#0e3a53");
    expect(legend.innerHTML).toContain("#b8fff0");
  });

  it("supports custom <honua-alert-banner nominal-label> and numeric <honua-indicator where='field>=N'>", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r5-sites" layout="workbench" surface="editorial">
        <honua-map center="-156.45,20.82" zoom="11"></honua-map>
        <div>
          <honua-alert-banner show-nominal nominal-label="All 4 QA inspections current"></honua-alert-banner>
          <honua-indicator id="kpi-gte" stat="count" where="score>=80" label="High Score"></honua-indicator>
          <honua-indicator id="kpi-lt" stat="count" where="score<60" label="Low Score"></honua-indicator>
          <honua-indicator id="kpi-avg" stat="avg" field="demand" where="score>50" decimals="0" label="Avg Demand"></honua-indicator>
        </div>
      </honua-exploration>
    `;
    await flush(40);

    const banner = document.querySelector("honua-alert-banner")!;
    expect(banner.textContent).toContain("All 4 QA inspections current");
    expect(banner.textContent).not.toContain("geofences clear");

    // score>=80 matches Alpha (92) and Beta (80) => 2
    expect(document.querySelector("#kpi-gte .honua-kpi-value")?.textContent?.trim()).toBe("2");
    // score<60 matches Gamma (54) and Delta (35) => 2
    expect(document.querySelector("#kpi-lt .honua-kpi-value")?.textContent?.trim()).toBe("2");
    // score>50 matches Alpha (120), Beta (75), Gamma (40) => avg = (120+75+40)/3 = 78.33 -> 78
    expect(document.querySelector("#kpi-avg .honua-kpi-value")?.textContent?.trim()).toBe("78");
  });

  it("supports layout='canvas'|'workbench', surface='glass'|'editorial', and presentation in React 19 JSX", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <honua-exploration source="r5-sites" layout="canvas" surface="glass" theme="dark" presentation={false}>
          <honua-map
            center="-156.45,20.82"
            zoom="11"
            basemap="dark"
            preset="choropleth"
            field="score"
            palette="cyan-glow"
          />
          <div slot="right">
            <honua-alert-banner show-nominal nominal-label="Ready" />
            <honua-indicator stat="count" where="score>=80" label="Top Sites" />
          </div>
        </honua-exploration>,
      );
    });
    await flush(30);

    const exp = host.querySelector("honua-exploration")!;
    expect(exp.getAttribute("layout")).toBe("canvas");
    expect(exp.getAttribute("surface")).toBe("glass");
    expect(host.querySelector("honua-alert-banner")?.textContent).toContain("Ready");
    expect(host.querySelector("honua-indicator .honua-kpi-value")?.textContent?.trim()).toBe("2");

    await act(async () => {
      root.unmount();
    });
  });
});
