import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import { type Browser, type Page, chromium } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import { BACKGROUND_LAYER, openPage } from "./open-page.js";
import type {} from "./page.js";

type Position = [number, number];
type MapElement = Omit<HonuaMapElement, "map"> & { readonly map: MapLibreMap };

const ORIGIN = "https://app.test";
const PLACES = {
  Harbor: [10, 50],
  Market: [11, 50],
  Museum: [12, 50],
  Station: [11, 51],
} satisfies Record<string, Position>;
const EVERY_PLACE = Object.keys(PLACES);
const EMPTY_SPOT: Position = [10.5, 50.5];
const MAP_STYLE = "display: block; width: 800px; height: 500px";

const directory = mkdtempSync(join(tmpdir(), "honua-page-"));
let browser: Browser;
let page: Page;
let problems: string[];

beforeAll(async () => {
  const root = resolve(import.meta.dirname, "../../../..");
  await bundlePage({ entry: resolve(import.meta.dirname, "page.ts"), root, outDir: directory });
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  rmSync(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  ({ page, problems } = await openPage(browser, ORIGIN, directory));
});
afterEach(async () => {
  await page.close();
  expect(problems).toEqual([]);
});

/** Show a map of the places, wait until it is drawn and record the events it sends to the page. */
async function showMap(attributes = "", source = "places"): Promise<void> {
  await page.evaluate(
    ([html, places]) => {
      const features = Object.entries(places).map(([name, coordinates], index) => ({
        type: "Feature" as const,
        id: index + 1,
        geometry: { type: "Point" as const, coordinates },
        properties: { name },
      }));
      honua.registerHonuaSource("places", { id: "places", features });
      const events: [string, unknown][] = [];
      for (const name of ["honua:map-click", "honua:draw-change", "honua-style-ready"]) {
        document.addEventListener(name, (event) => events.push([name, (event as CustomEvent).detail]));
      }
      Object.assign(globalThis, { events });
      document.body.innerHTML = html;
    },
    [
      `<honua-exploration source="${source}"><honua-map style="${MAP_STYLE}" ${attributes}></honua-map></honua-exploration>`,
      PLACES,
    ] as const,
  );
  await mapIsStill();
}

const inMap = <Result>(read: (element: MapElement) => Result) =>
  page.locator("honua-map").evaluate(read as (element: HTMLElement) => Result);
const snapshot = () =>
  page.locator("honua-exploration").evaluate((element) => {
    const { selectedFeature, extent, features } = (element as HonuaExplorationElement).context.getSnapshot();
    return {
      selected: selectedFeature?.properties?.name,
      extent,
      names: features.map(({ properties }) => properties?.name).sort(),
    };
  });

/** Wait until the map has loaded, stopped moving and drawn its last frame. */
async function mapIsStill(): Promise<void> {
  await page.waitForFunction(() => {
    const map = document.querySelector<MapElement>("honua-map")?.map;
    return map?.getSource("honua-primary") && map.loaded() && !map.isMoving();
  });
  await inMap(({ map }) => new Promise<void>((resolve) => void map.once("render", () => resolve()).triggerRepaint()));
}

const drawnNames = () =>
  inMap(({ map }) => {
    const drawn = map.queryRenderedFeatures({ layers: ["honua-primary-point"] });
    return [...new Set(drawn.map(({ properties }) => String(properties.name)))].sort();
  });

/** Where the page shows a position, for the mouse. */
async function onScreen(position: Position): Promise<{ x: number; y: number }> {
  return page.locator("honua-map").evaluate((element, target) => {
    const { map } = element as MapElement;
    const { left, top } = map.getCanvas().getBoundingClientRect();
    const { x, y } = map.project(target);
    return { x: left + x, y: top + y };
  }, position);
}
async function clickAt(position: Position): Promise<void> {
  const { x, y } = await onScreen(position);
  await page.mouse.click(x, y);
}
const eventsNamed = async (name: string) => {
  const events = await page.evaluate(() => (globalThis as unknown as { events: [string, any][] }).events);
  return events.filter(([type]) => type === name).map(([, detail]) => detail);
};

describe("a map in a production bundle", () => {
  it("starts with the real map library and draws every feature at its place", async () => {
    await showMap();
    expect(await page.locator(".honua-map-status").innerText()).toMatch(/4 \/ 4 features[\s\S]*MapLibre GL/);
    expect(await eventsNamed("honua-style-ready")).toHaveLength(1);
    expect(await drawnNames()).toEqual(EVERY_PLACE);
    const namesAtPlaces = await page.locator("honua-map").evaluate((element, places) => {
      const { map } = element as MapElement;
      return Object.values(places).map((place) =>
        map
          .queryRenderedFeatures(map.project(place), { layers: ["honua-primary-point"] })
          .map((f) => f.properties.name),
      );
    }, PLACES);
    expect(namesAtPlaces).toEqual(EVERY_PLACE.map((name) => [name]));
  });

  it("zooms with its buttons and returns to the data", async () => {
    await showMap();
    const zoom = () => inMap(({ map }) => map.getZoom());
    const start = await zoom();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(zoom).toBeCloseTo(start + 1, 5);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect.poll(zoom).toBeCloseTo(start, 5);
    await inMap(({ map }) => void map.jumpTo({ center: [100, 0], zoom: 3 }));
    await page.getByRole("button", { name: "Reset view" }).click();
    await expect.poll(zoom).toBeCloseTo(start, 5);
    await mapIsStill();
    expect(await drawnNames()).toEqual(EVERY_PLACE);
    expect(await page.locator(".maplibregl-ctrl-scale").innerText()).toMatch(/\d+\smi/);
  });

  it("filters by an area drawn with the mouse", async () => {
    await showMap('draw-mode="polygon" center="11,50.4" zoom="7"');
    await page.getByRole("button", { name: "Area" }).click();
    for (const corner of [
      [9.7, 49.8],
      [11.3, 49.8],
      [11.3, 50.3],
      [9.7, 50.3],
    ] satisfies Position[]) {
      await clickAt(corner);
    }
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(async () => (await snapshot()).names).toEqual(["Harbor", "Market"]);
    expect((await eventsNamed("honua:draw-change")).at(-1)).toMatchObject({ mode: "polygon", vertexCount: 4 });
    await mapIsStill();
    const drawing = () => inMap(({ map }) => map.queryRenderedFeatures({ layers: ["honua-draw-src-fill"] }).length);
    expect(await drawing()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Clear" }).click();
    await expect.poll(async () => (await snapshot()).names).toEqual(EVERY_PLACE);
    await expect.poll(drawing).toBe(0);
  });

  it("tells the page which part is in view after a drag", async () => {
    await showMap('publish="extent camera"');
    const before = await snapshot();
    const { x, y } = await onScreen(EMPTY_SPOT);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 150, y + 60, { steps: 5 });
    await page.mouse.up();
    const inView = () =>
      inMap(({ map }) => {
        const [west, south, east, north] = map.getBounds().toArray().flat();
        const { camera } = (
          map.getContainer().closest("honua-exploration") as HonuaExplorationElement
        ).context.getSnapshot();
        return { bounds: [west, south, east, north], camera: camera?.center, center: map.getCenter().toArray() };
      });
    await mapIsStill();
    await expect.poll(async () => (await snapshot()).extent).toEqual((await inView()).bounds);
    const { camera, center, bounds } = await inView();
    expect(bounds[0]).toBeGreaterThan(before.extent![0]);
    expect(bounds[3]).toBeGreaterThan(before.extent![3]);
    expect(camera).toEqual(center);
  });

  it("tells the page where it was clicked", async () => {
    await showMap();
    await clickAt(EMPTY_SPOT);
    await expect.poll(() => eventsNamed("honua:map-click")).toHaveLength(1);
    const [{ lngLat }] = await eventsNamed("honua:map-click");
    expect(lngLat[0]).toBeCloseTo(EMPTY_SPOT[0], 1);
    expect(lngLat[1]).toBeCloseTo(EMPTY_SPOT[1], 1);
    expect((await snapshot()).selected).toBeUndefined();
  });

  it("selects the feature under the mouse and shows it until it is closed", async () => {
    await showMap('popup-fields="name"');
    const popup = page.locator(".honua-map-popup");
    const highlighted = () =>
      inMap(({ map }) => {
        const drawn = map.queryRenderedFeatures({ layers: ["honua-primary-point"] });
        return drawn
          .filter(({ properties }) => properties.__honuaSelected === 1)
          .map(({ properties }) => properties.name);
      });
    for (const name of ["Museum", "Harbor"] as const) {
      await clickAt(PLACES[name]);
      await expect.poll(async () => (await snapshot()).selected).toBe(name);
      expect(await popup.innerText()).toContain(name);
      await expect.poll(highlighted).toEqual([name]);
    }
    await page.getByRole("button", { name: "Close popup" }).click();
    await expect.poll(async () => (await snapshot()).selected).toBeUndefined();
    expect(await popup.isVisible()).toBe(false);
    await expect.poll(highlighted).toEqual([]);
  });

  it("keeps the features when its basemap cannot be loaded", async () => {
    await page.route(`${ORIGIN}/missing-basemap.json`, (route) => route.fulfill({ status: 404 }));
    await showMap(`basemap="${ORIGIN}/missing-basemap.json"`);
    expect(problems.splice(0)).toEqual([expect.stringContaining("status of 404")]);
    expect(await inMap(({ map }) => map.getStyle().layers[0].id)).toBe("honua-bg");
    expect(await drawnNames()).toEqual(EVERY_PLACE);
  });

  it("follows the size of its container", async () => {
    await showMap();
    const { extent } = await snapshot();
    await inMap((element) => void Object.assign(element.style, { width: "400px", height: "300px" }));
    const canvasSize = () => inMap(({ map }) => [map.getCanvas().clientWidth, map.getCanvas().clientHeight]);
    const containerSize = () => inMap(({ map }) => [map.getContainer().clientWidth, map.getContainer().clientHeight]);
    await expect.poll(async () => (await canvasSize())[0]).toBeLessThanOrEqual(400);
    expect(await canvasSize()).toEqual(await containerSize());
    await expect.poll(async () => (await snapshot()).extent![0]).toBeGreaterThan(extent![0]);
  });

  it("changes its basemap and keeps the features, the view and one handler for each click", async () => {
    await showMap();
    const view = () => inMap(({ map }) => ({ center: map.getCenter().toArray(), zoom: map.getZoom() }));
    const before = await view();
    await inMap((element) => element.setAttribute("basemap", "dark"));
    await expect.poll(() => eventsNamed("honua-style-ready")).toHaveLength(2);
    await mapIsStill();
    expect(await inMap(({ map }) => map.getStyle().layers[0].id)).toBe(BACKGROUND_LAYER);
    expect(await view()).toEqual(before);
    expect(await drawnNames()).toEqual(EVERY_PLACE);
    await clickAt(PLACES.Market);
    await expect.poll(async () => (await snapshot()).selected).toBe("Market");
    expect(await eventsNamed("honua:map-click")).toHaveLength(1);
  });

  it("releases the map when it leaves the page and starts again when it returns", async () => {
    await showMap('center="11,50.4" zoom="7"');
    await page.evaluate(() => {
      const element = document.querySelector<MapElement>("honua-map")!;
      const removed = element.map;
      let removals = 0;
      removed.on("remove", () => {
        removals += 1;
      });
      const parent = element.parentElement!;
      element.remove();
      Object.assign(globalThis, { detached: { element, parent, removed, removals: () => removals } });
    });
    const detached = () =>
      page.evaluate(() => {
        const { element, removals } = (globalThis as any).detached;
        return { removals: removals(), map: element.map, canvases: element.querySelectorAll("canvas").length };
      });
    expect(await detached()).toEqual({ removals: 1, map: null, canvases: 0 });
    await page.evaluate(() => {
      const { element, parent } = (globalThis as any).detached;
      parent.append(element);
    });
    await mapIsStill();
    expect(
      await page.evaluate(() => (globalThis as any).detached.removed !== (globalThis as any).detached.element.map),
    ).toBe(true);
    expect(await drawnNames()).toEqual(EVERY_PLACE);
    await clickAt(PLACES.Station);
    await expect.poll(async () => (await snapshot()).selected).toBe("Station");
    expect(await eventsNamed("honua:map-click")).toHaveLength(1);
  });
});
