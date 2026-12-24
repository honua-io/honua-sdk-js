import type { MountedMap, VisualizationPreset } from "@honua/sdk";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

type Properties = Readonly<Record<string, string | number | null>>;

const opened = openPageForEachTest();
const MAP_STYLE = "display: block; width: 900px; height: 500px";
const placeRows = (rows: readonly Properties[]) =>
  rows.map((properties, index) => ({
    type: "Feature" as const,
    id: index + 1,
    geometry: { type: "Point" as const, coordinates: [(index % 10) - 5, Math.floor(index / 10)] },
    properties: { ...properties, place: index },
  }));

/** Put the rows on a dashboard with these widgets and wait until the map has drawn them. */
async function showDashboard(rows: readonly Properties[], widgets: string): Promise<void> {
  await opened.page.evaluate(
    ([features, html]) => {
      honua.registerHonuaSource("places", { id: "places", features });
      document.body.innerHTML = html;
    },
    [placeRows(rows), `<honua-exploration source="places">${widgets}</honua-exploration>`] as const,
  );
  await opened.page.waitForFunction(() => {
    const map = document.querySelector<Omit<HonuaMapElement, "map"> & { map?: MapLibreMap }>("honua-map")?.map;
    Object.assign(globalThis, { drawnMap: map });
    return map?.getSource("honua-primary") && map.loaded() && map.queryRenderedFeatures().length > 0;
  });
}

/** The color of every place that the map draws, by the value of a field. */
const drawnColors = (field: string): Promise<Record<string, string>> =>
  opened.page.evaluate((name) => {
    const map = (globalThis as unknown as { drawnMap: MapLibreMap }).drawnMap;
    const hex = (part: number) =>
      Math.round(part * 255)
        .toString(16)
        .padStart(2, "0");
    const colors = map.queryRenderedFeatures().flatMap(({ properties, layer }) => {
      const color = (layer.paint as Record<string, any> | undefined)?.["circle-color"];
      return color && name in properties ? [[properties[name], `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`]] : [];
    });
    return Object.fromEntries(colors);
  }, field);

async function mountPlaces(rows: readonly Properties[], visualization: VisualizationPreset): Promise<void> {
  await opened.page.evaluate(
    async ([style, features, preset]) => {
      document.body.innerHTML = `<div id="map" style="${style}"></div>`;
      const client = honua.createHonua();
      const source = await client.open({ id: "places", features });
      const options = { source, center: [0, 0] as const, zoom: 4, basemap: "none", visualization: preset };
      const mounted: MountedMap = await client.mount("#map", options);
      const drawnMap = mounted.map as unknown as MapLibreMap;
      Object.assign(globalThis, { drawnMap });
      await new Promise<void>((done) => void drawnMap.once("idle", () => done()).triggerRepaint());
    },
    [MAP_STYLE, placeRows(rows), visualization] as const,
  );
}

/** Rows of the kinds "Kind 1", "Kind 2" and so on, each kind larger than the next. */
const rowsOfKinds = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    Array.from({ length: count - index }, () => ({ kind: `Kind ${index + 1}` })),
  ).flat();

/** The color next to each name, in the legend or in the chart. */
const namedColors = (entry: string, colored: string) =>
  opened.page.evaluate(
    ([selector, swatch]) => {
      const canvas = document.createElement("canvas").getContext("2d")!;
      return Object.fromEntries(
        [...document.querySelectorAll(selector)].map((one) => {
          canvas.fillStyle = getComputedStyle(one.querySelector(swatch)!).backgroundColor;
          return [one.textContent?.match(/Kind \d/)?.[0], canvas.fillStyle];
        }),
      );
    },
    [entry, colored] as const,
  );

describe("categories", () => {
  it("have the same color on the map, in the legend and in the chart, and each its own", async () => {
    await showDashboard(
      rowsOfKinds(9),
      `<honua-map preset="categorical" field="kind" style="${MAP_STYLE}"></honua-map>
       <honua-legend></honua-legend><honua-chart type="bar" group-by="kind" limit="20"></honua-chart>`,
    );
    const drawn = await drawnColors("kind");
    expect(Object.keys(drawn)).toHaveLength(9);
    expect(new Set(Object.values(drawn)).size).toBe(9);
    expect(await namedColors("honua-legend .honua-legend-grid > *", ".honua-swatch")).toEqual(drawn);
    expect(await namedColors("honua-chart .honua-chart-row", ".honua-swatch")).toEqual(drawn);
  });

  it.each([
    ["a palette with five colors", { palette: ["#7f3b08", "#b35806", "#e08214", "#8073ac", "#542788"] }, 5],
    ["one color that is in the palette", { categories: { "Kind 1": "#E69F00" } }, 9],
    ["blank colors", { categories: { "Kind 1": "#ff0000", "Kind 2": "", "Kind 3": "" } }, 9],
  ])("have the same colors in every widget with %s", async (_name, look, ownColors) => {
    await showDashboard(
      rowsOfKinds(9),
      `<honua-map style="${MAP_STYLE}"></honua-map><honua-legend></honua-legend>
       <honua-chart type="bar" group-by="kind" limit="20"></honua-chart>`,
    );
    await opened.page.locator("honua-exploration").evaluate((element, given) => {
      const preset = { kind: "categorical" as const, field: "kind", ...given } as VisualizationPreset;
      (element as HonuaExplorationElement).context.setVisualization(preset);
    }, look);
    await expect
      .poll(async () => new Set(Object.values(await drawnColors("kind"))).size)
      .toBe(Math.min(9, ownColors + 1));
    const drawn = await drawnColors("kind");
    const inLegend = await namedColors("honua-legend .honua-legend-grid > *", ".honua-swatch");
    expect(drawn).toMatchObject(Object.fromEntries(Object.entries(inLegend).filter(([kind]) => kind in drawn)));
    expect(Object.keys(inLegend).filter((kind) => kind in drawn)).toHaveLength(ownColors);
    expect(await namedColors("honua-chart .honua-chart-row", ".honua-swatch")).toEqual(drawn);
  });

  it("follow the palette of the last map of their field", async () => {
    await showDashboard(rowsOfKinds(3), `<honua-map style="${MAP_STYLE}"></honua-map>`);
    const colors = await opened.page.locator("honua-exploration").evaluate((element) => {
      const { context } = element as HonuaExplorationElement;
      const readColors = () => Object.values(context.getSnapshot().categoryColors);
      context.setVisualization({ kind: "categorical", field: "kind" });
      const first = readColors();
      context.setVisualization({ kind: "categorical", field: "kind", palette: "ink-vermilion" });
      const chosen = readColors();
      context.setVisualization({ kind: "choropleth", field: "place" });
      context.setVisualization({ kind: "categorical", field: "kind" });
      const last = readColors();
      context.setVisualization({ kind: "categorical", field: "kind", palette: "ink-vermilion" });
      context.setVisualization({ kind: "choropleth", field: "place" });
      context.setColorField("place");
      context.setColorField("kind");
      context.setVisualization({ kind: "categorical", field: "kind", palette: "ink-vermilion" });
      return { first, chosen, last, chosenAgain: readColors() };
    });
    expect(colors.chosen).not.toEqual(colors.first);
    expect(colors.last).toEqual(colors.first);
    expect(colors.chosenAgain).toEqual(colors.chosen);
  });

  it("have a color of their own on a mounted map", async () => {
    await mountPlaces(rowsOfKinds(9), { kind: "categorical", field: "kind" });
    expect(new Set(Object.values(await drawnColors("kind"))).size).toBe(9);
  });

  it("share the color of the others when the palette has no more", async () => {
    await mountPlaces(rowsOfKinds(8), { kind: "categorical", field: "kind", palette: "ink-vermilion" });
    const colors = await drawnColors("kind");
    const drawn = Object.keys(colors)
      .sort()
      .map((kind) => colors[kind]);
    const [others] = drawn.slice(5);
    expect(new Set(drawn.slice(0, 5)).size).toBe(5);
    expect(drawn.slice(0, 5)).not.toContain(others);
    expect(drawn.slice(5)).toEqual([others, others, others]);
  });
});

const YEARS = Array.from({ length: 50 }, (_, index) => ({ year: 1975 + index }));

describe("classes of values that are close together", () => {
  it("each have as many places on a mounted map", async () => {
    await mountPlaces(YEARS, { kind: "choropleth", field: "year", classification: "quantile" });
    const colors = Object.values(await drawnColors("year"));
    const sizes = [...new Set(colors)].map((color) => colors.filter((one) => one === color).length);
    expect(sizes).toEqual([10, 10, 10, 10, 10]);
  });

  it("have names of their own in the legend, with the number of places that the map draws", async () => {
    const depths = Array.from({ length: 50 }, (_, index) => ({ depth: 1_234_500 + index }));
    await showDashboard(
      depths,
      `<honua-map preset="choropleth" field="depth" style="${MAP_STYLE}"></honua-map><honua-legend interactive></honua-legend>`,
    );
    const legend = opened.page.locator("honua-legend .honua-legend-label");
    const names = await legend.allInnerTexts();
    expect(new Set(names).size).toBe(new Set(Object.values(await drawnColors("depth"))).size);
    expect(names.length).toBeGreaterThanOrEqual(4);
  });
});

it("filters the places of the legend class that is clicked when the map divides one field by another", async () => {
  const areas = [1, 2, 5, 10, 40, 0, null];
  const rows = Array.from({ length: 42 }, (_, index) => ({
    people: 10 + index * 7,
    area: areas[index % areas.length],
  }));
  await showDashboard(
    rows,
    `<honua-map preset="choropleth" field="people" normalize-by="area" breaks="5,20,60" style="${MAP_STYLE}"></honua-map>
     <honua-legend interactive></honua-legend>`,
  );
  const drawn = await drawnColors("place");
  const entries = opened.page.locator("honua-legend [data-legend-key]");
  expect(await entries.count()).toBe(5);
  for (const index of [0, 1, 2, 3, 4]) {
    const entry = entries.nth(index);
    const count = Number(await entry.locator(".honua-legend-count").innerText());
    const color = await entry.locator(".honua-swatch").evaluate((swatch) => {
      const canvas = document.createElement("canvas").getContext("2d")!;
      canvas.fillStyle = getComputedStyle(swatch).backgroundColor;
      return canvas.fillStyle;
    });
    await entry.click();
    const places = await opened.page.locator("honua-exploration").evaluate((element) => {
      const { features } = (element as HonuaExplorationElement).context.getSnapshot();
      return features.map(({ properties }) => properties?.place as number);
    });
    expect(places).toHaveLength(count);
    expect(places).toEqual(rows.map((_, place) => place).filter((place) => drawn[place] === color));
    await entry.click();
  }
});
