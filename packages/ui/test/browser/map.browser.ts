import { readFileSync } from "node:fs";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, expect, it } from "vitest";
import { pointLayer } from "../../../sdk/test/support/point-layer.js";
import { openDashboard } from "./dashboard-page.js";
import { BACKGROUND_LAYER } from "./open-page.js";
import { ORIGIN, openPageForEachTest, serveLayer } from "./page-suite.js";
import type {} from "./page.js";

type Position = [number, number];
type MapElement = Omit<HonuaMapElement, "map"> & { readonly map: MapLibreMap };

const PLACES = {
  Harbor: [10, 50],
  Market: [11, 50],
  Museum: [12, 50],
  Station: [11, 51],
} satisfies Record<string, Position>;
const EVERY_PLACE = Object.keys(PLACES);
const EMPTY_SPOT: Position = [10.5, 50.5];
const MAP_STYLE = "display: block; width: 800px; height: 500px";

const opened = openPageForEachTest();
let page: Page;
let problems: string[];
beforeEach(() => {
  ({ page, problems } = opened);
});

/** Put a map of the places on the page and record the events it sends to the page. */
const placeMap = (attributes = "", source = "places"): Promise<void> =>
  placePage(
    `<honua-exploration source="${source}"><honua-map style="${MAP_STYLE}" ${attributes}></honua-map></honua-exploration>`,
  );

async function placePage(content: string): Promise<void> {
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
    [content, PLACES] as const,
  );
}

async function showMap(...options: Parameters<typeof placeMap>): Promise<void> {
  await placeMap(...options);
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

it("starts with the real map library and draws every feature at its place", async () => {
  await showMap();
  expect(await page.locator(".honua-map-status").innerText()).toMatch(/4 \/ 4 features[\s\S]*MapLibre GL/);
  expect(await eventsNamed("honua-style-ready")).toHaveLength(1);
  expect(await drawnNames()).toEqual(EVERY_PLACE);
  const namesAtPlaces = await page.locator("honua-map").evaluate((element, places) => {
    const { map } = element as MapElement;
    return Object.values(places).map((place) =>
      map.queryRenderedFeatures(map.project(place), { layers: ["honua-primary-point"] }).map((f) => f.properties.name),
    );
  }, PLACES);
  expect(namesAtPlaces).toEqual(EVERY_PLACE.map((name) => [name]));
});

it("draws one map when the page moves it while it loads", async () => {
  await placeMap();
  await page.evaluate(async () => {
    const dashboard = document.querySelector("honua-exploration")!;
    for (let moves = 0; moves < 20; moves += 1) {
      const place = document.body.appendChild(document.createElement("div"));
      place.append(dashboard);
      await new Promise((resolve) => setTimeout(resolve, moves % 5));
    }
  });
  await mapIsStill();
  expect(await drawnNames()).toEqual(EVERY_PLACE);
  expect(await page.locator(".maplibregl-canvas").count()).toBe(1);
  expect(await page.locator("honua-map .honua-map-canvas > svg").count()).toBe(0);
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
  await placeMap(`basemap="${ORIGIN}/missing-basemap.json"`);
  await expect.poll(() => inMap(({ map }) => map?.getStyle()?.layers[0].id)).toBe("honua-bg");
  await mapIsStill();
  expect(problems.splice(0)).toEqual([expect.stringContaining("status of 404")]);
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

/** What the map shows of a style: for each amount, the value that the map gives its symbols. */
const drawnByAmount = (property: "__honuaColor" | "__honuaRadius") =>
  page.locator("honua-map").evaluate((element, name) => {
    const { map } = element as MapElement;
    const drawn = map.queryRenderedFeatures({ layers: ["honua-primary-point"] });
    return Object.fromEntries(drawn.map(({ properties }) => [properties.amount, properties[name]]));
  }, property);

async function showRemoteLayer(attributes: string, rowCount = 600): Promise<void> {
  await serveLayer(page, pointLayer(rowCount));
  await openDashboard(page, `<honua-map style="${MAP_STYLE}" ${attributes}></honua-map>`);
  await mapIsStill();
}

it("colors a remote layer by the classes of its own rows", async () => {
  await showRemoteLayer('preset="choropleth" field="amount" palette="#111111,#222222,#333333,#444444,#555555"');
  const colors = await drawnByAmount("__honuaColor");
  // Every amount from 0 to 99 is as frequent as the others, so that the classes begin at 20, 40, 60 and 80.
  expect([0, 19, 20, 39, 40, 59, 60, 79, 80, 99].map((amount) => colors[amount])).toEqual([
    ..."1122334455".split("").map((digit) => `#${digit.repeat(6)}`),
  ]);
});

it("works out the sizes again when other rows arrive", async () => {
  await showRemoteLayer('preset="proportional-symbol" field="amount"');
  const sizes = await drawnByAmount("__honuaRadius");
  expect([sizes[0], sizes[99]]).toEqual([5, 22]);
  await page.evaluate(() => {
    const features = [1_000, 2_000].map((amount, index) => ({
      type: "Feature" as const,
      id: index,
      geometry: { type: "Point" as const, coordinates: [index * 10, 0] },
      properties: { amount },
    }));
    dashboard.context.setFeatures(features);
  });
  await expect.poll(() => drawnByAmount("__honuaRadius")).toEqual({ 1000: 5, 2000: 22 });
});

it("shows the world until there is data, and then the data", async () => {
  await page.evaluate((style) => {
    document.body.innerHTML = `<honua-exploration><honua-map style="${style}"></honua-map></honua-exploration>`;
  }, MAP_STYLE);
  await mapIsStill();
  const view = () => inMap(({ map }) => [...map.getCenter().toArray(), map.getZoom()].map(Math.round));
  expect(await view()).toEqual([0, 0, 0]);
  await page.locator("honua-exploration").evaluate((element) => {
    const at = (id: number, coordinates: Position) => ({
      type: "Feature" as const,
      id,
      geometry: { type: "Point" as const, coordinates },
      properties: {},
    });
    (element as HonuaExplorationElement).context.setFeatures([at(1, [10, 50]), at(2, [12, 51])]);
  });
  await expect.poll(async () => (await view()).slice(0, 2)).toEqual([11, 51]);
});

it("keeps the camera of the caller when the data arrives", async () => {
  await showRemoteLayer('center="20,10" zoom="6"');
  expect(await inMap(({ map }) => [...map.getCenter().toArray(), map.getZoom()])).toEqual([20, 10, 6]);
});

async function addZoneAndCountClicks(): Promise<void> {
  await page.locator("honua-exploration").evaluate((element) => {
    Object.assign(globalThis, { layerClicks: 0 });
    document.addEventListener("honua:layer-click", () => {
      (globalThis as any).layerClicks += 1;
    });
    const square: Position[] = [
      [10.2, 50.2],
      [10.8, 50.2],
      [10.8, 50.8],
      [10.2, 50.8],
      [10.2, 50.2],
    ];
    const zone = { type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [square] } };
    const { context } = element as HonuaExplorationElement;
    context.registerLayer({
      id: "zone",
      label: "Zone",
      kind: "zone",
      visible: true,
      interactive: true,
      features: [{ ...zone, properties: {} }],
    });
  });
}

it("sends one event for a click after many changes of style and place", async () => {
  await showMap('on-select="notify:info:Chosen" center="11,50.4" zoom="7"');
  const readings = () =>
    page.locator("honua-exploration").evaluate((element) => {
      const { alerts } = (element as HonuaExplorationElement).context.getSnapshot();
      return { chosen: alerts.length, clicks: (globalThis as any).layerClicks };
    });
  await addZoneAndCountClicks();
  for (const basemap of ["dark", "light", "dark", "light", "dark"]) {
    const before = (await eventsNamed("honua-style-ready")).length;
    await inMap((element) => {
      const parent = element.parentElement!;
      element.remove();
      parent.append(element);
    });
    await expect.poll(async () => (await eventsNamed("honua-style-ready")).length).toBeGreaterThan(before);
    await page.locator("honua-map").evaluate((element, name) => element.setAttribute("basemap", name), basemap);
    await expect.poll(async () => (await eventsNamed("honua-style-ready")).length).toBeGreaterThan(before + 1);
    await mapIsStill();
  }
  await clickAt(EMPTY_SPOT);
  await expect.poll(readings).toEqual({ chosen: 0, clicks: 1 });
  await clickAt(PLACES.Market);
  await expect.poll(async () => (await snapshot()).selected).toBe("Market");
  await page.waitForTimeout(300);
  expect(await readings()).toEqual({ chosen: 1, clicks: 1 });
});

/** The center and the zoom that the address holds. */
const addressView = () =>
  page.evaluate(() => {
    const [longitude, latitude, zoom] = (new URLSearchParams(location.hash.slice(1)).get("cam") ?? "").split(",");
    return [longitude, latitude, zoom].map(Number);
  });
const mapView = () =>
  inMap(({ map }) => {
    const { lng, lat } = map.getCenter();
    return [lng, lat, map.getZoom()];
  });
const expectClose = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 1));

async function placeSyncedMap(): Promise<void> {
  await placeMap();
  await page.evaluate(() => {
    document.body.innerHTML = document.body.innerHTML.replace("<honua-exploration", "<honua-exploration sync-url");
  });
  await mapIsStill();
}

async function dragMap([longitude, latitude] = EMPTY_SPOT as readonly number[]): Promise<void> {
  const from = await onScreen([longitude, latitude]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 150, from.y - 80, { steps: 5 });
  await page.mouse.up();
  await mapIsStill();
}

it("saves in the address the view that a link or the page sets, without a flight to it", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  try {
    await page.evaluate(() => history.replaceState(null, "", "#cam=10.8,50.4,6.50"));
    await placeSyncedMap();
    const search = (text: string) =>
      page.evaluate((typed) => {
        document.querySelector<any>("honua-exploration").context.setSearch(typed);
      }, text);
    await page.evaluate(() => {
      location.hash = "#cam=20,40,5.00";
    });
    await expect.poll(async () => (await mapView())[0]).toBeCloseTo(20, 3);
    await search("a");
    await expect.poll(async () => (await addressView())[0]).toBeCloseTo(20, 3);
    await page.evaluate(() => {
      document.querySelector<any>("honua-exploration").context.setCamera({ center: [-30, 10], zoom: 4 });
    });
    await search("");
    await expect.poll(async () => (await addressView())[0]).toBeCloseTo(-30, 3);
    expectClose(await addressView(), await mapView());
    await page.evaluate(() => {
      document.querySelector<any>("honua-exploration").context.setCamera({ bounds: [40, 10, 50, 20] });
    });
    await expect.poll(async () => (await addressView())[0]).toBeCloseTo(45, 1);
    expectClose(await addressView(), await mapView());
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
});

it.each([
  ["without a view", ""],
  ["with a view", "#cam=10.8,50.4,6.50"],
])("saves in an address %s where the user moved the map, and opens there again", async (_name, hash) => {
  await page.evaluate((start) => history.replaceState(null, "", start || location.pathname), hash);
  await placeSyncedMap();
  const before = await mapView();
  await dragMap();
  const moved = await mapView();
  expect(Math.abs(moved[0] - before[0])).toBeGreaterThan(0.2);
  await expect.poll(async () => (await addressView())[0]).toBeCloseTo(moved[0], 1);
  expectClose(await addressView(), moved);
  await placeSyncedMap();
  expectClose(await mapView(), moved);
});

const README = new URL("../../../../README.md", import.meta.url);
const [, README_PAGE] = /```html\n(<honua-exploration [\s\S]*?)```/.exec(readFileSync(README, "utf8"))!;

it("saves where the user moved the map of the page that the README shows", async () => {
  const source = /endpoint="[^"]*" source="[^"]*"/;
  expect(README_PAGE).toMatch(source);
  await placePage(README_PAGE.replace(source, 'source="places"'));
  await mapIsStill();
  const before = await mapView();
  await dragMap(before);
  const moved = await mapView();
  expect(Math.abs(moved[0] - before[0])).toBeGreaterThan(0.01);
  await expect.poll(async () => (await addressView())[0]).toBeCloseTo(moved[0], 3);
  expectClose(await addressView(), moved);
});
