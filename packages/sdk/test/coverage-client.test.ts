import { createHonua } from "@honua/sdk";
import { fetchCoverageSubset, getCoverageMetadata, getCoverageSchema } from "@honua/sdk/coverages";
import { expect, it } from "vitest";
import { HonuaError } from "../src/errors.js";

function coverageClient(reply: () => Response) {
  return createHonua({ baseUrl: "https://api.honua.io", retries: 0, fetch: async () => reply() });
}

it("refuses non-object metadata and schema replies", async () => {
  const client = coverageClient(() => Response.json(["not-an-object"]));
  await expect(getCoverageMetadata(client, "dem")).rejects.toThrow(HonuaError);
  await expect(getCoverageSchema(client, "dem")).rejects.toThrow(/expected a JSON object/);
});

it("refuses unknown coverage subset replies", async () => {
  const html = coverageClient(
    () => new Response("<html>oops</html>", { status: 200, headers: { "content-type": "text/html" } }),
  );
  await expect(fetchCoverageSubset(html, "dem")).rejects.toThrow(/expected a JSON object/);
  await expect(fetchCoverageSubset(html, "dem", { format: "geotiff" })).rejects.toThrow(/geotiff/);

  const wrongJson = coverageClient(() => Response.json({ unexpected: true }));
  await expect(fetchCoverageSubset(wrongJson, "dem", { format: "png" })).rejects.toThrow(/png/);
});

it("accepts binary GeoTIFF and CoverageJSON subset replies", async () => {
  const tiff = coverageClient(
    () => new Response(new Uint8Array([0x49, 0x49, 0x2a, 0x00]), { headers: { "content-type": "image/tiff" } }),
  );
  const bin = await fetchCoverageSubset(tiff, "dem", { format: "geotiff" });
  expect(bin.data.byteLength).toBe(4);
  expect(bin.json).toBeUndefined();

  const json = coverageClient(() => Response.json({ type: "Coverage", domain: {} }));
  const cov = await fetchCoverageSubset(json, "dem");
  expect(cov.json?.type).toBe("Coverage");
});
