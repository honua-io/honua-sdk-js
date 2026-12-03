import { describe, expect, it } from "vitest";

import { PROTOCOL_DEFAULT_CAPABILITIES, type SourceDescriptor, createDataset } from "../src/contract/index.js";
import { HonuaClient } from "../src/core/client.js";
import { HonuaPageLimitError } from "../src/core/page-limit.js";

const BASE_URL = "https://example.test";
const PAGE_SIZE = 100;

interface CollectionTarget {
  readonly protocol: "ogc-features" | "stac" | "ogc-records";
  readonly pathname: string;
}

const COLLECTION_TARGETS: readonly CollectionTarget[] = [
  { protocol: "ogc-features", pathname: "/ogc/features/collections/items/items" },
  { protocol: "stac", pathname: "/stac/search" },
  { protocol: "ogc-records", pathname: "/ogc/records/collections/items/items" },
];

function collectionPage(url: URL, total: number): Response {
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const count = Math.max(0, Math.min(PAGE_SIZE, total - offset));
  const features = Array.from({ length: count }, (_, index) => ({
    type: "Feature" as const,
    id: `item-${offset + index + 1}`,
    geometry: { type: "Point" as const, coordinates: [-157.8, 21.3] },
    properties: { id: offset + index + 1 },
  }));
  const nextOffset = offset + count;
  const links =
    nextOffset < total
      ? [{ rel: "next", href: `${url.origin}${url.pathname}?offset=${nextOffset}&limit=${PAGE_SIZE}` }]
      : [];
  return Response.json({ type: "FeatureCollection", features, links });
}

function collectionSource(target: CollectionTarget, total: number) {
  const client = new HonuaClient({
    baseUrl: BASE_URL,
    retry: false,
    fetchFn: async (input, init) => {
      const url = new URL(String(input));
      expect(`${url.search}${String(init?.body ?? "")}`).not.toContain("PageLimit");
      return url.pathname === target.pathname ? collectionPage(url, total) : Response.json({ links: [] });
    },
  });
  const descriptor: SourceDescriptor = {
    id: "items",
    protocol: target.protocol,
    locator: { url: BASE_URL, collectionId: "items" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES[target.protocol],
  };
  return createDataset({ id: "ds", client, skipCompatibilityCheck: true, sources: [descriptor] }).source("items")!;
}

function featureLayerSource(rows: number) {
  const client = new HonuaClient({
    baseUrl: BASE_URL,
    retry: false,
    fetchFn: async (input, init) => {
      expect(`${String(input)}${String(init?.body ?? "")}`).not.toContain("PageLimit");
      const params = new URL(String(input)).searchParams;
      const offset = Number(params.get("resultOffset") ?? "0");
      const count = Number(params.get("resultRecordCount") ?? "2000");
      const end = Math.min(rows, offset + count);
      const features = Array.from({ length: Math.max(0, end - offset) }, (_, index) => ({
        attributes: { objectid: offset + index + 1 },
      }));
      return Response.json({ features, exceededTransferLimit: end < rows });
    },
  });
  return createDataset({
    id: "parcels",
    client,
    skipCompatibilityCheck: true,
    sources: [
      {
        id: "parcels",
        protocol: "geoservices-feature-service",
        locator: { url: BASE_URL, serviceId: "Parcels", layerId: 0 },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["geoservices-feature-service"],
      },
    ],
  }).source("parcels")!;
}

describe("Source reads fail instead of returning results truncated by the page limit", () => {
  it.each(COLLECTION_TARGETS)("$protocol queryAll throws when maxPages stops it before the end", async (target) => {
    const source = collectionSource(target, 250);
    const failure = await source.queryAll({ pagination: { maxPages: 2 } }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HonuaPageLimitError);
    expect(failure).toMatchObject({ code: "core.page-limit-exceeded", maxPages: 2 });
  });

  it.each(COLLECTION_TARGETS)("$protocol queryAll returns every row when the last page fits", async (target) => {
    const result = await collectionSource(target, 200).queryAll({ pagination: { maxPages: 2 } });
    expect(result.features).toHaveLength(200);
  });

  it("OGC Features queryObjectIds and stream throw at the page limit", async () => {
    const source = collectionSource(COLLECTION_TARGETS[0]!, 250);
    await expect(source.queryObjectIds({ pagination: { maxPages: 2 } })).rejects.toBeInstanceOf(HonuaPageLimitError);
    const pages: number[] = [];
    const streamed = (async () => {
      for await (const page of source.stream({ pagination: { maxPages: 2 } })) pages.push(page.features.length);
    })();
    await expect(streamed).rejects.toBeInstanceOf(HonuaPageLimitError);
    expect(pages).toEqual([PAGE_SIZE, PAGE_SIZE]);
  });

  it("GeoServices queryAll throws at the page limit and completes when the rows fit", async () => {
    await expect(featureLayerSource(5_000).queryAll({ pagination: { maxPages: 2 } })).rejects.toBeInstanceOf(
      HonuaPageLimitError,
    );
    const complete = await featureLayerSource(3_000).queryAll({ pagination: { maxPages: 2 } });
    expect(complete.features).toHaveLength(3_000);
  });

  it("a row-limited queryAll stops on its row budget without a page-limit error", async () => {
    const result = await collectionSource(COLLECTION_TARGETS[0]!, 5_000).queryAll({ pagination: { limit: 150 } });
    expect(result.features).toHaveLength(150);
    expect(result.exceededTransferLimit).toBe(true);
  });
});
