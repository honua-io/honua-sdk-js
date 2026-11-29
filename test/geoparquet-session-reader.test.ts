import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { GeoparquetRuntime, createGeoparquetSessionReader } from "../src/geoparquet/index.js";
import { readSessionDataFile } from "../src/web-components/session-data.js";
// @ts-expect-error — .mjs test helper (no type declarations, excluded from tsc)
import { createNodeDuckDbDriver } from "./helpers/geoparquet-node-driver.mjs";

const FIXTURE = fileURLToPath(new URL("./fixtures/geoparquet/places-geoparquet.parquet", import.meta.url));

describe("createGeoparquetSessionReader — real DuckDB-WASM", () => {
  const runtime = new GeoparquetRuntime({ driverFactory: createNodeDuckDbDriver });
  const reader = createGeoparquetSessionReader({ runtime });

  afterAll(async () => {
    await reader.dispose();
    await runtime.dispose();
  });

  it("reads a dropped GeoParquet file into WGS84 features in the browser runtime", async () => {
    const bytes = readFileSync(FIXTURE);
    const layer = await readSessionDataFile(
      {
        name: "places.parquet",
        size: bytes.byteLength,
        text: async () => "",
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      },
      { geoparquet: reader },
    );
    expect(layer.kind).toBe("features");
    if (layer.kind !== "features") return;
    expect(layer.data.features).toHaveLength(8);
    expect(layer.data.features[0]?.geometry?.type).toBe("Point");
    expect(layer.data.features.some((feature) => feature.properties.name === "Honolulu Hale")).toBe(true);
  }, 60_000);

  it("refuses a file with more features than the limit", async () => {
    const bytes = readFileSync(FIXTURE);
    const error = await readSessionDataFile(
      {
        name: "places.parquet",
        size: bytes.byteLength,
        text: async () => "",
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      },
      { geoparquet: reader, limits: { maxFeatures: 3 } },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "too-many-features" });
  }, 60_000);
});

describe("createGeoparquetSessionReader buffer lifetime", () => {
  it("releases a registered file once the read finishes, even when it fails", async () => {
    const dropped: string[] = [];
    const runtime = {
      registerFileBuffer: async () => undefined,
      dropFile: async (name: string) => {
        dropped.push(name);
      },
      profile: async () => Promise.reject(new Error("not parquet")),
    };
    const reader = createGeoparquetSessionReader({ runtime: runtime as unknown as GeoparquetRuntime });
    await expect(reader.read({ name: "bad.parquet", bytes: new Uint8Array([1]), limit: 1 })).rejects.toThrow();
    expect(dropped).toEqual([expect.stringMatching(/^session-\d+-bad\.parquet$/)]);
  });
});
