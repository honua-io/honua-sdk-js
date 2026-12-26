import { createHonua } from "@honua/sdk";
import { type StaticCatalogOptions, openStaticCatalog } from "@honua/sdk/cloud-native";
import type { BBox } from "geojson";
import { describe, expect, it } from "vitest";

const ROOT = "https://data.example.org/0/catalog.json";
const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);

/** A catalog of nested documents, with every item in the innermost one. */
function openNested(size: { depth: number; itemCount: number; bbox?: BBox }, options: StaticCatalogOptions = {}) {
  const { depth, itemCount, bbox = [0, 0, 1, 1] } = size;
  const read = (address: string): object | undefined => {
    const [, level, item] = /\/(\d+)\/(?:catalog|item-(\d+))\.json$/.exec(address) ?? [];
    if (level === undefined) return undefined;
    if (item !== undefined)
      return { type: "Feature", id: `item-${item}`, bbox, links: [{ rel: "item", href: address }] };
    const isLast = Number(level) === depth - 1;
    const links = isLast
      ? numbers(itemCount).map((i) => ({ rel: "item", href: `./item-${i}.json` }))
      : [{ rel: "child", href: `../${Number(level) + 1}/catalog.json` }];
    return { type: "Catalog", id: `level-${level}`, links: [...links, { rel: "child", href: ROOT }] };
  };
  const client = createHonua({
    fetch: async (input) => {
      const found = read(String(input));
      return found ? Response.json(found) : new Response("", { status: 404 });
    },
  });
  return openStaticCatalog(client, ROOT, { includeDocs: false, ...options });
}

it.each([
  ["deep", 6, 1],
  ["with many items", 1, 250],
])("reads the whole of a catalog that is %s", async (_name, depth, itemCount) => {
  const { items, truncated } = await openNested({ depth, itemCount });
  expect({ count: items.length, truncated }).toEqual({ count: itemCount, truncated: false });
});

describe("says whether a limit left something out", () => {
  it.each<[StaticCatalogOptions, number, boolean]>([
    [{ maxItems: 2 }, 2, true],
    [{ maxItems: 3 }, 3, false],
    [{ maxDepth: 2 }, 3, false],
    [{ maxDepth: 1 }, 0, true],
  ])("%j", async (limits, count, truncated) => {
    const catalog = await openNested({ depth: 2, itemCount: 3 }, limits);
    expect({ count: catalog.items.length, truncated: catalog.truncated }).toEqual({ count, truncated });
  });
});

it.each<[string, BBox, BBox, number]>([
  ["an item across the 180th meridian from a box on its west side", [178, -1, -178, 1], [178.5, 0, 179.5, 1], 1],
  ["an item across the 180th meridian from a box on its east side", [178, -1, -178, 1], [-179.5, 0, -179, 1], 1],
  ["an item from a box across the 180th meridian", [179, -1, 180, 1], [170, 0, -170, 1], 1],
  ["an item from a box that passes 180 degrees", [-179, -1, -178, 1], [170, 0, 190, 1], 1],
  ["nothing where the ranges are apart", [178, -1, -178, 1], [0, 0, 10, 1], 0],
  ["nothing where the latitudes are apart", [178, -1, -178, 1], [178, 5, -178, 6], 0],
])("finds %s", async (...[, itemBox, bbox, count]) => {
  expect((await openNested({ depth: 1, itemCount: 1, bbox: itemBox }, { bbox })).items).toHaveLength(count);
});

/** Each catalog links to one that nobody has read. */
function openEndless(options: StaticCatalogOptions = {}) {
  let count = 0;
  const client = createHonua({
    retries: 0,
    fetch: async () => {
      count += 1;
      if (count > 1_100) throw new Error("The catalog is read without end");
      return Response.json({ type: "Catalog", id: `c${count}`, links: [{ rel: "child", href: `./${count}.json` }] });
    },
  });
  return openStaticCatalog(client, ROOT, { includeDocs: false, ...options }).then(({ truncated }) => ({
    count,
    truncated,
  }));
}

it("stops reading a catalog without end", async () => {
  expect(await openEndless()).toEqual({ count: 1_000, truncated: true });
  expect(await openEndless({ maxDocuments: 7 })).toEqual({ count: 7, truncated: true });
});

function pagedCatalogFetch(pages: Readonly<Record<string, object>>): typeof fetch {
  return async (input) => {
    const doc = pages[String(input)];
    return doc ? Response.json(doc) : new Response("", { status: 404 });
  };
}

it("follows rel=next pagination links across pages at the same depth without looping", async () => {
  const base = "https://data.example.org/paged";
  const pages: Record<string, object> = {
    [`${base}/page-1.json`]: {
      type: "Catalog",
      id: "paged",
      links: [
        { rel: "item", href: "./item-1.json" },
        { rel: "next", href: "./page-2.json" },
      ],
    },
    [`${base}/page-2.json`]: {
      type: "Catalog",
      id: "paged",
      links: [
        { rel: "item", href: "./item-2.json" },
        { rel: "next", href: "./page-1.json" },
      ],
    },
    [`${base}/item-1.json`]: { type: "Feature", id: "item-1", links: [] },
    [`${base}/item-2.json`]: { type: "Feature", id: "item-2", links: [] },
  };
  const client = createHonua({ fetch: pagedCatalogFetch(pages) });
  const catalog = await openStaticCatalog(client, `${base}/page-1.json`, { includeDocs: false, maxDepth: 1 });
  expect(catalog.items.map((item) => item.id)).toEqual(["item-1", "item-2"]);
  expect(catalog.truncated).toBe(false);
});
