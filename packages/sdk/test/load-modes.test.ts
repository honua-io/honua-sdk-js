import { filter } from "@honua/sdk";
import { type LoadMode, RowLoader, VISIBLE_AREA_ROW_LIMIT, loadFeatures, queryAll } from "@honua/sdk/query";
import type { BBox } from "geojson";
import { expect, it, vi } from "vitest";
import { openPointLayer, rowRequests } from "./support/point-layer.js";

const AREA: BBox = [-150, -40, -140, -30];
const boxOf = (url: URL) => JSON.parse(url.searchParams.get("geometry") ?? "null");

it("loads a Layer up to the row limit whole, and says that nothing is missing", async () => {
  const { source } = openPointLayer(2_500);
  const { features, loadedRows } = await loadFeatures(source);
  expect(features).toHaveLength(2_500);
  expect(loadedRows).toEqual({ rowsLoaded: 2_500, rowsTotal: 2_500, partialReason: null });
});

it("loads only the visible area of a larger Layer, and says how many rows there are", async () => {
  const { layer, source } = openPointLayer(25_001);
  const loader = await loadFeatures(source, { bbox: AREA, load: "viewport" });
  const visible = layer.rows.filter(({ geometry: { x, y } }) => x <= AREA[2] && y <= AREA[3]).length;
  expect(loader.features).toHaveLength(visible);
  expect(loader.loadedRows).toEqual({ rowsLoaded: visible, rowsTotal: 25_001, partialReason: "viewport" });
  for (const request of rowRequests(layer)) expect(boxOf(request)).toMatchObject({ xmin: -150, xmax: -140 });
});

it("stops at the row limit of the visible area and says so", async () => {
  const { source } = openPointLayer(25_001);
  const { loadedRows } = await loadFeatures(source, { bbox: [-180, -90, 180, 90], load: "viewport" });
  expect(loadedRows).toEqual({ rowsLoaded: VISIBLE_AREA_ROW_LIMIT, rowsTotal: 25_001, partialReason: "limit" });
});

it.each<[LoadMode | undefined, number]>([
  ["page", 1_000],
  ["all", 12_000],
  [undefined, 1_000],
])("loads a 12,000 row Layer with load: %s as %i rows", async (load, rowsLoaded) => {
  const { source } = openPointLayer(12_000);
  const { loadedRows, features } = await loadFeatures(source, { load });
  expect(features).toHaveLength(rowsLoaded);
  expect(loadedRows).toEqual({ rowsLoaded, rowsTotal: 12_000, partialReason: load === "all" ? null : "page" });
});

it("says that a limit of the caller ended the load of every row", async () => {
  const { source } = openPointLayer(3_000);
  const { loadedRows } = await loadFeatures(source, { load: "all", limit: 1_500 });
  expect(loadedRows).toEqual({ rowsLoaded: 1_500, rowsTotal: 3_000, partialReason: "limit" });
});

it("counts the rows of the whole Layer that match the filter", async () => {
  const { layer, source } = openPointLayer(25_001);
  const { loadedRows } = await loadFeatures(source, { load: "viewport", bbox: AREA, filter: filter.eq("rank", 3) });
  expect(loadedRows.rowsTotal).toBe(layer.select(({ rank }) => rank === 3).length);
});

it("refuses to load by visible area without an area", async () => {
  const { source } = openPointLayer(10);
  await expect(loadFeatures(source, { load: "viewport" })).rejects.toThrow("needs the area");
});

it("reads only the visible area when it reaches over the edge of the world", async () => {
  const { layer, source } = openPointLayer(25_001);
  await loadFeatures(source, { load: "viewport", bbox: [170, -40, 200, -39] });
  expect(boxOf(rowRequests(layer)[0])).toMatchObject({ xmin: 170, xmax: -160, ymin: -40, ymax: -39 });
});

const WHOLE_WORLD: BBox = [-180, -90, 180, 90];

it.each<[string, BBox, BBox, object | null]>([
  ["over 180 degrees on both", [170, -40, -160, -30], [175, -40, 200, -30], { xmin: 175, xmax: -160 }],
  ["on the other side of 180 degrees", [-180, -40, -160, -30], [170, -40, 190, -30], { xmin: -180, xmax: -170 }],
  ["from both ends of the view", [160, -40, -170, -30], [-190, -40, 165, -30], { xmin: 160, xmax: -170 }],
  [
    "that is the whole world, seen more than once",
    WHOLE_WORLD,
    [-675, -85, 675, 85],
    { xmin: -180, xmax: 180, ymin: -85, ymax: 85 },
  ],
  ["that is the whole world", WHOLE_WORLD, [170, -40, 190, -30], { xmin: 170, xmax: -170 }],
  ["nowhere", [170, -40, -160, -30], [0, -40, 10, -30], null],
])("reads where the visible area meets the area of the query %s", async (...[, own, visibleArea, box]) => {
  const { layer, source } = openPointLayer(25_001);
  const query = vi.spyOn(source, "query");
  await new RowLoader(source, { load: "viewport", bbox: own }).load({ visibleArea });
  const requests = rowRequests(layer).filter((url) => url.searchParams.get("resultRecordCount") !== "0");
  if (box) {
    expect(boxOf(requests[0])).toMatchObject(box);
    const { xmin, ymin, xmax, ymax } = box as Record<string, number>;
    if (visibleArea[2] - visibleArea[0] >= 360)
      expect(query.mock.calls[0]?.[0]?.bbox).toEqual([xmin, ymin, xmax, ymax]);
  } else expect(requests).toHaveLength(0);
});

it("asks the last page only for the rows that are still wanted", async () => {
  const { layer, source } = openPointLayer(3_000);
  const { features, truncated } = await queryAll(source, { limit: 1_250 });
  expect([features.length, truncated]).toEqual([1_250, true]);
  expect(rowRequests(layer).map(({ searchParams }) => searchParams.get("resultRecordCount"))).toEqual(["1250", "250"]);
});

it("does not let an overtaken load take the count away from the newer one", async () => {
  const { layer, source } = openPointLayer(12_000);
  const loader = new RowLoader(source, { load: "page" });
  const query = source.query.bind(source);
  let isFirst = true;
  let answerFirst = () => {};
  source.query = async (request, options) => {
    if (!isFirst) return query(request, options);
    isFirst = false;
    const page = await query(request);
    await new Promise<void>((done) => {
      answerFirst = done;
    });
    return page;
  };
  const count = source.count.bind(source);
  source.count = async (request, options) => {
    answerFirst();
    await new Promise((done) => setTimeout(done, 10));
    return count(request, options);
  };
  const first = loader.load({ filter: filter.eq("rank", 1) });
  await new Promise((done) => setTimeout(done, 10));
  const second = await loader.load({ filter: filter.eq("rank", 2) });
  expect(await first).toBeNull();
  expect(second?.loadedRows.rowsTotal).toBe(layer.select(({ rank }) => rank === 2).length);
});

it("keeps the visible area when the query has an area of its own", async () => {
  const { source } = openPointLayer(3_000);
  const query = vi.spyOn(source, "query");
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [-180, -90],
        [180, -90],
        [180, 90],
        [-180, -90],
      ],
    ],
  };
  const bbox = [-150, -40, -140, -30] as const;
  await loadFeatures(source, { load: "viewport", bbox: [...bbox], intersects: area }).catch(() => {});
  expect(query.mock.calls.every(([request]) => request?.bbox?.join() === bbox.join())).toBe(true);
  expect(query).toHaveBeenCalled();
});
