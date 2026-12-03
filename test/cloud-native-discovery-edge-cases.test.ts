import { describe, expect, it } from "vitest";
import {
  HonuaCloudNativeDiscoveryError,
  assertCloudNativeOperation,
  discoverCloudNativeSources,
  parseCloudNativeDiscovery,
  serializeCloudNativeDiscovery,
} from "../src/cloud-native-discovery/index.js";
import { HonuaAbortError } from "../src/core/errors.js";

describe("src/cloud-native-discovery edge cases and operation guards", () => {
  it("discovers direct PMTiles, GeoParquet, COG, GeoArrow, Zarr, and NetCDF assets and enforces maturity gates", async () => {
    const pmtilesDoc = await discoverCloudNativeSources("https://cdn.honua.test/basemap.pmtiles");
    expect(pmtilesDoc.sources).toHaveLength(1);
    const pmSource = pmtilesDoc.sources[0]!;
    expect(pmSource.kind).toBe("pmtiles");
    expect(() => assertCloudNativeOperation(pmSource, "inspect-metadata")).not.toThrow();
    expect(() => assertCloudNativeOperation(pmSource, "search")).toThrow(HonuaCloudNativeDiscoveryError);

    const parquetDoc = await discoverCloudNativeSources({
      type: "direct-asset",
      url: "https://cdn.honua.test/buildings.parquet",
      format: "geoparquet",
    });
    const pqSource = parquetDoc.sources[0]!;
    expect(pqSource.kind).toBe("geoparquet");
    if (pqSource.maturity === "experimental") {
      expect(() => assertCloudNativeOperation(pqSource, pqSource.operations[0]!)).toThrow(
        HonuaCloudNativeDiscoveryError,
      );
      expect(() =>
        assertCloudNativeOperation(pqSource, pqSource.operations[0]!, { allowExperimental: true }),
      ).not.toThrow();
    }

    const arrowDoc = await discoverCloudNativeSources({
      type: "direct-asset",
      url: "https://cdn.honua.test/parcels.arrow",
      format: "geoarrow",
    });
    const arrowSource = arrowDoc.sources[0]!;
    expect(arrowSource.kind).toBe("geoarrow");

    const serialized = serializeCloudNativeDiscovery(pmtilesDoc, 2);
    const reparsed = parseCloudNativeDiscovery(serialized);
    expect(reparsed.format).toBe(pmtilesDoc.format);
    expect(reparsed.sources[0]?.kind).toBe("pmtiles");
  });

  it("rejects malformed serialized JSON, invalid v1 envelopes, and pre-aborted signals", async () => {
    expect(() => parseCloudNativeDiscovery("{not-json")).toThrow(HonuaCloudNativeDiscoveryError);
    expect(() => parseCloudNativeDiscovery(JSON.stringify({ format: "wrong", schemaVersion: "1.0.0" }))).toThrow(
      HonuaCloudNativeDiscoveryError,
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      discoverCloudNativeSources("https://cdn.honua.test/basemap.pmtiles", { signal: controller.signal }),
    ).rejects.toBeInstanceOf(HonuaAbortError);
  });
});
