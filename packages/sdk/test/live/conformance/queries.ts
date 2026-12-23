import { type FilterExpr, type HonuaSource, filter, isHonuaError } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { queryAll } from "@honua/sdk/query";
import type { Geometry, Position } from "geojson";
import { expected, storedCount } from "../environment.js";
import { editRequests } from "../fault-proxy.js";
import { idsHash, numbersHash, objectIdField, objectIdOf, sha256, sortedIds } from "../sources.js";
import { openLayerOrFile, readIdentified } from "./files.js";
import { type Observations, type Scenario, type ScenarioRun, describeError, raisesTypedError } from "./scenario-run.js";

const GROUP_3 = filter.eq("category", "group-3");
/** Above every seeded layer, so that a transport without server statistics may read all rows instead. */
const MAX_SAMPLE_ROWS = 200_000;

export const countAndAggregate: Scenario = async (run) => {
  const source = await run.open("points_50k");
  const { aggregate } = createSourceAggregationProvider(source, { maxSampleRows: MAX_SAMPLE_ROWS });
  await run.step("count", async () => ({ count: await source.count() }));
  await run.step("filtered count", async () => ({ filteredCount: await source.count({ filter: GROUP_3 }) }));
  await run.step("sum", async () => ({ amountSum: (await aggregate({ kind: "sum", field: "amount" }))?.value }));
  await run.step("filtered sum", async () => ({
    filteredAmountSum: (await aggregate({ kind: "sum", field: "amount", filter: GROUP_3 }))?.value,
  }));
  await run.step("groups", async () => {
    const result = await aggregate({ kind: "groupBy", field: "category", valueField: "amount", stat: "sum" });
    const groups = (result?.groups ?? []).map(({ category, count, value }) => ({ category, count, amountSum: value }));
    return { groups: groups.sort((a, b) => a.category.localeCompare(b.category)) };
  });
};

export const readWindows: Scenario = async (run) => {
  const source = await run.open("points_50k");
  const field = objectIdField(run.transport);
  await run.step("window", async () => {
    const { features } = await source.query({ orderBy: [{ field }], offset: 10, limit: 5 });
    return { windowIds: features.map((row) => Number(objectIdOf(row))) };
  });
  await run.step("limit 0", async () => ({
    limitZeroRowCount: (await queryAll(source, { limit: 0 })).features.length,
  }));
  await run.step("empty id list", async () => ({
    emptyListRowCount: (await queryAll(source, { filter: filter.in(field, []) })).features.length,
  }));
  const editable = await run.open("editable");
  await run.step("edit without rows", async () => {
    await editable.applyEdits({ deletes: [] }).catch((error: unknown) => {
      if (!isHonuaError(error)) throw error;
      run.notes.push(`edit without rows: ${describeError(error)}`);
    });
    return { editRequestCount: (await editRequests()).length, editableRowCount: await storedCount("editable") };
  });
};

export const readBigNumbers: Scenario = async (run) => {
  const source = await openLayerOrFile(run, "edge");
  await run.step("read every row", async () => {
    const rows = [...(await readIdentified(run, source))].sort((a, b) =>
      BigInt(objectIdOf(a)) < BigInt(objectIdOf(b)) ? -1 : 1,
    );
    return {
      idsSha256: idsHash(rows),
      bigValuesSha256: numbersHash(rows.map(({ properties }) => String(properties.big_value))),
      amountsSha256: sha256(rows.map(({ properties }) => String(properties.amount)).join(",")),
    };
  });
  await run.step("select the largest value", async () => {
    const features = await readIdentified(run, source, {
      filter: filter.eq("big_value", expected.layers.edge.maxInt64),
    });
    if (features.length !== 1) return { matchCount: features.length };
    const [row] = features;
    return { matchCount: 1, matchedId: objectIdOf(row), matchedValue: String(row.properties.big_value) };
  });
};

function polygonsOf(geometry: Geometry | null): Position[][][] {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  return geometry?.type === "MultiPolygon" ? geometry.coordinates : [];
}

function ringArea(ring: readonly Position[]): number {
  let doubled = 0;
  for (let i = 0; i + 1 < ring.length; i += 1) doubled += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return Math.abs(doubled) / 2;
}

export const readShapes: Scenario = async (run) => {
  const { features } = await queryAll(await run.open("edge"));
  const polygons = features.flatMap(({ geometry }) => polygonsOf(geometry));
  const areaOf = ([shell, ...holes]: Position[][]) =>
    holes.reduce((area, hole) => area - ringArea(hole), ringArea(shell));
  run.observe({
    rowCount: features.length,
    nullGeometryCount: features.filter(({ geometry }) => geometry === null).length,
    nullNoteCount: features.filter(({ properties }) => properties.note === null).length,
    emptyNoteCount: features.filter(({ properties }) => properties.note === "").length,
    partCount: polygons.length,
    holeCount: polygons.reduce((count, rings) => count + rings.length - 1, 0),
    areaSquareDegrees: polygons.reduce((area, rings) => area + areaOf(rings), 0),
  });
};

/** Its definition puts northing before easting. */
const NORTH_FIRST_SRID = 3851;

export const readCoordinateSystem: Scenario = async (run) => {
  const layer = run.parameters.srid === NORTH_FIRST_SRID ? "zones_north_first" : "zones_utm";
  const samples: { readonly id: number }[] = expected.layers[layer].samples;
  const source = await run.open(layer);
  const query = {
    filter: filter.in(
      objectIdField(run.transport),
      samples.map(({ id }) => id),
    ),
  };
  const crs = String(run.parameters.spelling).replace("{srid}", String(run.parameters.srid));
  await run.step("read the samples", async () => {
    const { features, crs: resultCrs } = await queryAll(source, { ...query, crs });
    const vertices = samples.map(({ id }) => {
      const row = features.find((feature) => objectIdOf(feature) === String(id));
      return polygonsOf(row?.geometry ?? null)[0]?.[0]
        .slice(0, -1)
        .map(([x, y]) => [x, y]);
    });
    const resultSrid = resultCrs === "OGC:CRS84" ? 4326 : Number(resultCrs?.match(/\d+$/)?.[0]);
    return { resultSrid, sample0Vertices: vertices[0], sample1Vertices: vertices[1], sample2Vertices: vertices[2] };
  });
  run.observe({
    unknownCrsTypedError: await raisesTypedError(() => queryAll(source, { ...query, crs: "EPSG:999999" })),
  });
};

async function deleteClosedRows(run: ScenarioRun): Promise<Observations> {
  const editable = await run.open("editable");
  const { features } = await queryAll(editable, { filter: filter.eq("status", "closed") });
  const { deletes } = await editable.applyEdits({ deletes: features.map((row) => row.id!) });
  return { deletedCount: deletes.filter(({ success }) => success).length };
}

async function idsHashOf(source: HonuaSource, query: { filter?: FilterExpr; bbox?: [number, number, number, number] }) {
  return idsHash((await queryAll(source, query)).features);
}

export const keepFilters: Scenario = async (run) => {
  const field = objectIdField(run.transport);
  const { group3Selection, group3InView } = expected.queries;
  const points = await run.open("points_50k");
  await run.step("selection", async () => {
    const selected = filter.and(GROUP_3, filter.in(field, group3Selection.selectedIds));
    return { selectedIds: sortedIds((await queryAll(points, { filter: selected })).features) };
  });
  await run.step("cleared selection", async () => ({ clearedIdsSha256: await idsHashOf(points, { filter: GROUP_3 }) }));
  await run.step("moved view", async () => ({
    viewIdsSha256: await idsHashOf(points, { filter: GROUP_3, bbox: group3InView.bbox }),
  }));
  const filtered = await run.open("points_filtered");
  await run.step("filtered layer", async () => ({ visibleIdsSha256: await idsHashOf(filtered, {}) }));
  await run.step("hidden row", async () => {
    const hidden = filter.eq(field, expected.layers.points_filtered.hiddenSampleId);
    return { hiddenRowCount: (await queryAll(filtered, { filter: hidden })).features.length };
  });
  await run.step("delete the closed rows", () => deleteClosedRows(run));
  await run.step("remaining rows", async () => ({
    remainingIdsSha256: await idsHashOf(await run.open("editable"), {}),
  }));
};

export const sendLargeFilters: Scenario = async (run) => {
  const source = await run.open("points_50k");
  const { polygon1200, everyTenthId } = expected.queries;
  const ids = Array.from({ length: everyTenthId.inputCount }, (_, n) => everyTenthId.firstId + n * everyTenthId.step);
  let untypedErrorCount = 0;
  const read = async (query: Parameters<typeof queryAll>[1]) => {
    try {
      return (await queryAll(source, query)).features;
    } catch (error) {
      if (!isHonuaError(error)) untypedErrorCount += 1;
      throw error;
    }
  };
  await run.step("polygon", async () => {
    const rows = await read({ intersects: polygon1200.geometry });
    return { polygonCount: rows.length, polygonIdsSha256: idsHash(rows) };
  });
  await run.step("id list", async () => {
    const rows = await read({ filter: filter.in(objectIdField(run.transport), ids) });
    return { idListCount: rows.length, idListIdsSha256: idsHash(rows) };
  });
  run.observe({ untypedErrorCount });
};

export const combineConditions: Scenario = async (run) => {
  const isLive = run.parameters.source === "live";
  const { bbox, timeFrom, timeTo } = isLive ? expected.queries.combined : expected.queries.combinedInFile;
  const source = await openLayerOrFile(run, isLive ? "points_50k" : "points_900");
  const features = await readIdentified(run, source, {
    filter: GROUP_3,
    bbox,
    time: [timeFrom, timeTo],
    orderBy: [
      { field: "amount", dir: "asc" },
      { field: "objectid", dir: "desc" },
    ],
  });
  run.observe({ rowCount: features.length, orderedIdsSha256: sha256(features.map(objectIdOf).join(",")) });
};
