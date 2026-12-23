import { type HonuaSource, createHonua } from "@honua/sdk";
import type { Feature } from "geojson";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FileServer, startFileServer } from "./file-server.js";
import { FIXTURES } from "./places.js";
import { openGeoServicesVisits, openGrpcVisits } from "./visit-servers.js";
import { VISITS, VISIT_CASES } from "./visits.js";

let server: FileServer;
beforeAll(async () => {
  server = await startFileServer({ files: FIXTURES });
});
afterAll(() => server.close());

/** Rows as an application may hold them after it read them itself. */
const ROWS_IN_MEMORY = VISITS.map(({ id, amount, day, seen }) => ({
  type: "Feature",
  id,
  geometry: null,
  properties: { id: BigInt(id), amount: BigInt(amount), day, seen: seen && new Date(seen) },
})) as unknown as Feature[];

const SOURCES: readonly (readonly [string, () => Promise<HonuaSource>])[] = [
  ["memory", () => createHonua().open({ features: ROWS_IN_MEMORY })],
  ["GeoParquet", () => createHonua().geoparquet(`${server.origin}/files/visits.parquet`)],
  ["FlatGeobuf", () => createHonua().open(`${server.origin}/files/visits.fgb`)],
  ["gRPC", async () => openGrpcVisits()],
  ["GeoServices REST", openGeoServicesVisits],
];

describe.each(SOURCES)("%s", (_name, open) => {
  it("returns whole numbers and dates in one form", async () => {
    const { features } = await (await open()).query();
    expect(features.map(({ properties }) => properties)).toEqual(VISITS);
    expect(features.map(({ id }) => id)).toEqual(VISITS.map(({ id }) => id));
  });

  it.each(VISIT_CASES)("finds $name", async ({ expr, ids }) => {
    const { features } = await (await open()).query({ filter: expr });
    expect(features.map(({ id }) => id)).toEqual(ids);
  });
});
