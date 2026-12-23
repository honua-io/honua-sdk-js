import { createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { expect, it } from "vitest";

const points = [2, 5].map((value, i) => ({
  type: "Feature",
  id: i + 1,
  properties: { value },
  geometry: { type: "Point", coordinates: [i * 10, i * 20] },
}));
const redirectedUrl = "https://example.test/v2/collections/roads/items";

function redirectedPage() {
  const response = Response.json({ features: [points[0]], links: [{ rel: "next", href: "?cursor=B" }] });
  Object.defineProperty(response, "url", { value: redirectedUrl });
  return response;
}

it("uses the effective response URL as the base for the next page", async () => {
  const requests: string[] = [];
  const client = createHonua({
    fetch: async (input) => {
      if (String(input).endsWith("/conformance")) return Response.json({ conformsTo: [] });
      requests.push(String(input));
      return requests.length === 1 ? redirectedPage() : Response.json({ features: [points[1]] });
    },
  });
  const source = await client.open("https://example.test/collections/roads", { protocol: "ogc" });
  expect((await createSourceAggregationProvider(source).aggregate({ kind: "sum", field: "value" })).value).toBe(7);
  expect(requests[1]).toBe(`${redirectedUrl}?cursor=B`);
  await client.dispose();
});

it("stops if the next request redirects to a page already consumed", async () => {
  const client = createHonua({ fetch: async () => redirectedPage() });
  const source = await client.open("https://example.test/collections/roads", { protocol: "ogc" });
  await expect(source.extent()).rejects.toThrow("Repeated pagination link");
  await client.dispose();
});

it("rejects overlapping OGC pages in manual continuations, counts, extents and analytics", async () => {
  await using client = createHonua({
    fetch: async (input) =>
      new URL(String(input)).searchParams.has("cursor")
        ? Response.json({ features: [points[1], { ...points[0], id: 3 }] })
        : Response.json({ features: points, links: [{ rel: "next", href: "?cursor=B" }] }),
  });
  const source = await client.open("https://example.test/collections/roads", { protocol: "ogc" });
  const first = await source.query();
  await expect(first.nextPage?.()).rejects.toThrow(/Repeated feature IDs/);
  await expect(source.count()).rejects.toThrow(/Repeated feature IDs/);
  await expect(source.extent()).rejects.toThrow(/Repeated feature IDs/);
  const provider = createSourceAggregationProvider(source);
  await expect(provider.aggregate({ kind: "sum", field: "value" })).rejects.toThrow(/Repeated feature IDs/);
});

it("follows a server-capped WFS page using the rows received and the known match count", async () => {
  const starts: number[] = [];
  await using client = createHonua({
    fetch: async (input) => {
      const url = new URL(String(input));
      const start = Number(url.searchParams.get("startIndex") ?? 0);
      starts.push(start);
      return Response.json({ numberMatched: 2, numberReturned: 1, features: points.slice(start, start + 1) });
    },
  });
  const source = await client.open("https://example.test/wfs", { protocol: "wfs", typeName: "roads" });
  const page = await source.query({ limit: 500 });
  expect(page).toMatchObject({ truncated: true, nextOffset: 1 });
  expect((await page.nextPage?.())?.truncated).toBe(false);
  expect(await source.extent()).toEqual([0, 0, 10, 20]);
  expect((await createSourceAggregationProvider(source).aggregate({ kind: "sum", field: "value" })).value).toBe(7);
  expect(await source.count()).toBe(2);
  expect(starts).toEqual([0, 1, 0, 1, 0, 1, 0]);
});

it("rejects duplicate WFS feature IDs even on a single page", async () => {
  await using client = createHonua({
    fetch: async () => Response.json({ numberMatched: 2, features: [points[0], points[0]] }),
  });
  const source = await client.open("https://example.test/wfs", { protocol: "wfs", typeName: "roads" });
  await expect(source.extent()).rejects.toThrow(/Repeated feature IDs/);
});

it.each([[], [points[0]]].map((features) => ({ features })))(
  "refuses WFS pages that fail to advance ($features)",
  async ({ features }) => {
    await using client = createHonua({
      fetch: async (input) =>
        Response.json({
          numberMatched: "2",
          features: new URL(String(input)).searchParams.has("startIndex") ? features : [points[0]],
        }),
    });
    const source = await client.open("https://example.test/wfs", { protocol: "wfs", typeName: "roads" });
    await expect(source.extent()).rejects.toThrow(/pagination/i);
  },
);

it.each(["geojson", "stac"] as const)(
  "supports a root-relative static %s source without a base URL",
  async (protocol) => {
    const path = protocol === "geojson" ? "/points.geojson" : "/points.stac.json";
    await using client = createHonua({
      fetch: async (input) => {
        expect(String(input)).toBe(path);
        return Response.json({ type: "FeatureCollection", features: points });
      },
    });
    const source = await client.open(path, { protocol });
    expect((await source.query()).features).toHaveLength(2);
    expect(await source.count()).toBe(2);
    expect(await source.extent()).toEqual([0, 0, 10, 20]);
  },
);
