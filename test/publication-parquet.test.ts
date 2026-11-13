import { describe, expect, it, vi } from "vitest";
import descriptor from "./fixtures/publication/maui-parcels/descriptor.json" with { type: "json" };
import { openPublication } from "../src/publication/open.js";
import { publicationParquet } from "../src/publication/parquet.js";

const parquet = vi.hoisted(() => ({
  metadata: vi.fn(),
  rows: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock("hyparquet", () => ({ parquetMetadataAsync: parquet.metadata, parquetReadObjects: parquet.rows }));
vi.mock("hyparquet/src/scan.js", () => ({ prepareParquetRead: parquet.prepare }));
vi.mock("fzstd", () => ({ decompress: vi.fn() }));

describe("publication native geometry lookups", () => {
  it.each(["xy", "xyz"])("preserves %s coordinates from the physical geometry column", async (dimensions) => {
    const fields = dimensions === "xyz" ? ["x", "y", "z"] : ["x", "y"];
    const geometry = dimensions === "xyz" ? { x: 1, y: 2, z: 3 } : { x: 1, y: 2 };
    const sourceDescriptor = { ...descriptor, geometry: { column: "geometry", encoding: "geoarrow-point", types: ["Point"] } };
    const publication = await openPublication("https://example.test/descriptor.json", {
      fetch: async () => Response.json(sourceDescriptor),
    });
    const group = { columns: [
      ...fields.map((field) => ({ meta_data: { path_in_schema: ["geometry", field] } })),
      { meta_data: { path_in_schema: ["attribute", "z"] } },
    ] };
    parquet.metadata.mockResolvedValue({
      key_value_metadata: [{ key: "honua:publication", value: JSON.stringify({
        publicationId: descriptor.publicationId, version: descriptor.version, captureId: descriptor.capture.captureId,
      }) }],
      row_groups: [group], metadata_length: 20,
    });
    parquet.prepare.mockImplementation(async (options) => ({ options, plan: { groups: [{ rowGroup: group }], fetches: [] } }));
    parquet.rows.mockResolvedValue([{ tmk_txt: "parcel", geometry }]);
    const size = descriptor.artifacts.geoparquet.bytes;
    const reader = publicationParquet(publication, async () => new Response(new Uint8Array(Math.min(size, 65536)), {
      status: 206, headers: { "content-range": `bytes ${Math.max(0, size - 65536)}-${size - 1}/${size}` },
    }));
    const result = await (await reader.prepareLookup("parcel")).read();
    expect(result.features[0]?.geometry).toEqual({ type: "Point", coordinates: dimensions === "xyz" ? [1, 2, 3] : [1, 2] });
  });
});
