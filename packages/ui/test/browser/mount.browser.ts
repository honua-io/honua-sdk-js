import type { FilterExpr, MountOptions, MountedMap } from "@honua/sdk";
import type { LoadedRows } from "@honua/sdk/query";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { expect, it } from "vitest";
import { type PointLayer, pointLayer, rowRequests } from "../../../sdk/test/support/point-layer.js";
import { trafficSettles } from "./open-page.js";
import { LAYER_URL, ORIGIN, openPageForEachTest, serveLayer } from "./page-suite.js";
import type {} from "./page.js";

type Box = readonly [west: number, south: number, east: number, north: number];
type Mount = Omit<MountedMap, "map"> & { readonly map: MapLibreMap };

/** The names that the tests use inside the page. */
declare global {
  var mount: Mount;
  var layerEvents: { errors: string[]; loads: LoadedRows[] };
}

const LARGE = 25_001;
const opened = openPageForEachTest();

/** Mount the layer on a map of 800 by 500 pixels and wait until all its requests have ended. */
const mountLayer = (options: Partial<MountOptions> = {}) =>
  trafficSettles(opened.page, () =>
    opened.page.evaluate(
      async ([url, mountOptions]) => {
        document.body.innerHTML = '<div id="map" style="width: 800px; height: 500px"></div>';
        const client = honua.createHonua({ retries: 0 });
        const source = await client.open({ url, protocol: "geoservices" });
        const layerEvents = { errors: [] as string[], loads: [] as LoadedRows[] };
        client.on("layer.error", ({ data }) => layerEvents.errors.push(data.error.message));
        client.on("layer.loaded", ({ data }) => layerEvents.loads.push(data.loadedRows));
        const mount = (await client.mount("#map", { source, ...mountOptions })) as Mount;
        Object.assign(globalThis, { layerEvents, mount });
      },
      [LAYER_URL, options] as const,
    ),
  );
const setFilter = (expr: FilterExpr | null) =>
  opened.page.evaluate((next) => void mount.setFilter(next).catch(() => {}), expr);
const showArea = ([west, south, east, north]: Box) =>
  opened.page.evaluate((box) => void mount.map.fitBounds(box, { duration: 0 }), [west, south, east, north] as const);
const readView = () =>
  opened.page.evaluate(() => mount.map.getBounds().toArray().flat() as unknown as [number, number, number, number]);
const drawnRanks = () =>
  opened.page.evaluate(async () => {
    const data = await mount.map.getSource<GeoJSONSource>(mount.sourceId)!.getData();
    return data.type === "FeatureCollection" ? data.features.map(({ properties }) => properties?.rank as number) : [];
  });
const loadedRows = () => opened.page.evaluate(() => mount.loadedRows());
const layerEventsSoFar = () => opened.page.evaluate(() => layerEvents);
const rowsInView = ({ rows }: PointLayer, [west, south, east, north]: Box) =>
  rows.filter(({ geometry: { x, y } }) => x >= west && x <= east && y >= south && y <= north);
const byRank = (rank: number): FilterExpr => ({ op: "eq", field: "rank", value: rank });
const AREA: Box = [-100, -30, -60, -10];

it("draws a large layer by its visible area, within a limit of rows and bytes", async () => {
  const layer = pointLayer(LARGE);
  const served = await serveLayer(opened.page, layer);
  await mountLayer();
  expect(rowRequests(layer).length).toBeGreaterThan(0);
  for (const request of rowRequests(layer)) expect(request.searchParams.get("geometry")).toBeTruthy();
  expect(served.replies.reduce((sum, { rows }) => sum + rows, 0)).toBeLessThanOrEqual(5_000);
  expect(served.replies.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThan(2_000_000);
  expect(await loadedRows()).toEqual({ rowsLoaded: 5_000, rowsTotal: LARGE, partialReason: "limit" });

  await trafficSettles(opened.page, () => showArea(AREA));
  const inView = rowsInView(layer, await readView()).length;
  expect(await drawnRanks()).toHaveLength(inView);
  expect(await loadedRows()).toEqual({ rowsLoaded: inView, rowsTotal: LARGE, partialReason: "viewport" });
  expect((await layerEventsSoFar()).loads.at(-1)).toEqual(await loadedRows());
});

it("draws every row of a large layer when the app asks for all of them", async () => {
  await serveLayer(opened.page, pointLayer(LARGE));
  await mountLayer({ load: "all" });
  expect(await drawnRanks()).toHaveLength(LARGE);
  expect(await loadedRows()).toEqual({ rowsLoaded: LARGE, rowsTotal: LARGE, partialReason: null });
});

it("narrows the rows of the mount options, and shows all of those again when the filter is cleared", async () => {
  const layer = pointLayer(LARGE);
  await serveLayer(opened.page, layer);
  await mountLayer({ query: { filter: { op: "eq", field: "zone", value: "zone-2" } } });
  await trafficSettles(opened.page, () => setFilter(byRank(3)));
  expect(await drawnRanks()).toHaveLength(layer.select(({ zone, rank }) => zone === "zone-2" && rank === 3).length);
  await trafficSettles(opened.page, () => setFilter(null));
  expect(await drawnRanks()).toHaveLength(layer.select(({ zone }) => zone === "zone-2").length);
});

it("sends the filter and the visible area with every request after a filter and a move", async () => {
  const layer = pointLayer(LARGE);
  await serveLayer(opened.page, layer);
  await mountLayer();
  await trafficSettles(opened.page, () => setFilter(byRank(3)));
  const before = rowRequests(layer).length;
  await trafficSettles(opened.page, () => showArea(AREA));
  const requests = rowRequests(layer).slice(before);
  expect(requests.length).toBeGreaterThan(0);
  for (const { searchParams } of requests) {
    expect(searchParams.get("where")).toBe('"rank" = 3');
    expect(searchParams.get("geometry")).toBeTruthy();
  }
  const ranks = await drawnRanks();
  expect(ranks).toHaveLength(rowsInView(layer, await readView()).filter((row) => row.attributes.rank === 3).length);
  expect(new Set(ranks)).toEqual(new Set([3]));
});

it("cancels a request that a newer one replaces, and never draws its reply", async () => {
  const layer = pointLayer(LARGE);
  const served = await serveLayer(opened.page, layer);
  await mountLayer();
  await trafficSettles(opened.page, () => showArea(AREA));
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const isEarlier = ({ searchParams }: URL) =>
    searchParams.get("where") === '"rank" = 5' && searchParams.has("geometry");
  const cancelled: URL[] = [];
  opened.page.on("requestfailed", (request) => void cancelled.push(new URL(request.url())));
  served.intercept((route, address) => {
    if (!isEarlier(address)) return undefined;
    started.resolve();
    return release.promise.then(() => route.fulfill({ json: layer.answer(address) }).catch(() => {}));
  });
  try {
    await setFilter(byRank(5));
    await started.promise;
    await trafficSettles(opened.page, async () => {
      await setFilter(byRank(6));
      await expect.poll(drawnRanks).toContain(6);
      await expect.poll(() => cancelled.filter(isEarlier)).toHaveLength(1);
      release.resolve();
    });
    expect(new Set(await drawnRanks())).toEqual(new Set([6]));
  } finally {
    release.resolve();
  }
});

it("tells the app about a failed refresh and keeps the rows it has", async () => {
  const served = await serveLayer(opened.page, pointLayer(LARGE));
  await mountLayer();
  const before = await drawnRanks();
  served.intercept((route) => route.fulfill({ status: 500, json: { error: { code: 500, message: "Broken" } } }));
  await trafficSettles(opened.page, () => showArea(AREA));
  expect((await layerEventsSoFar()).errors).toHaveLength(1);
  expect(await drawnRanks()).toEqual(before);
  expect(opened.problems.splice(0)).toContainEqual(expect.stringContaining("status of 500"));
});

it("refuses to mount when the basemap cannot be loaded", async () => {
  await serveLayer(opened.page, pointLayer(10));
  await opened.page.route(`${ORIGIN}/basemap.json`, (route) => route.fulfill({ status: 404 }));
  await expect(mountLayer({ basemap: `${ORIGIN}/basemap.json` })).rejects.toThrow("basemap could not be loaded");
  expect(opened.problems.splice(0)).toEqual([expect.stringContaining("status of 404")]);
});

it("refuses to mount when the basemap does not answer in time", async () => {
  await serveLayer(opened.page, pointLayer(10));
  await opened.page.route(`${ORIGIN}/basemap.json`, () => new Promise(() => {}));
  await expect(mountLayer({ basemap: `${ORIGIN}/basemap.json`, basemapTimeoutMs: 500 })).rejects.toThrow(
    "timed out after 500ms",
  );
});

it("refuses to mount a source id twice", async () => {
  await serveLayer(opened.page, pointLayer(10));
  await mountLayer();
  const addAgain = opened.page.evaluate(async (url) => {
    const source = await honua.createHonua().open({ url, protocol: "geoservices" });
    await mount.addLayer(source);
  }, LAYER_URL);
  await expect(addAgain).rejects.toThrow("already on the map");
  expect(await drawnRanks()).toHaveLength(10);
});
