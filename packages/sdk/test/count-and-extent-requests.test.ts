import { createHonua } from "@honua/sdk";
import { describe, expect, it } from "vitest";

const LAYER = "https://gis.test/rest/services/roads/FeatureServer/0";
const WFS = "https://gis.test/wfs";
const rows = [
  { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [1, 2] }, properties: {} },
  { type: "Feature", id: 2, geometry: { type: "Point", coordinates: [3, 4] }, properties: {} },
];

function serving(answer: (params: URLSearchParams) => object | string) {
  const requests: URLSearchParams[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (input) => {
      const params = new URL(String(input)).searchParams;
      requests.push(params);
      const body = answer(params);
      return typeof body === "string" ? new Response(body) : Response.json(body);
    },
  });
  return { client, requests };
}

describe("the extent of a feature layer", () => {
  const box = { xmin: -156.7, ymin: 20.5, xmax: -155.9, ymax: 21.1, spatialReference: { wkid: 4326 } };
  const extentServer = (answer: object) =>
    serving((params) => (params.get("returnExtentOnly") === "true" ? answer : { features: rows }));

  it("comes from the server in one request, for every matching row", async () => {
    const { client, requests } = extentServer({ extent: box, count: 50_250 });
    const source = await client.open(LAYER);
    expect(await source.extent({ where: "lanes > 2" })).toEqual([-156.7, 20.5, -155.9, 21.1]);
    expect(requests).toHaveLength(1);
    expect(Object.fromEntries(requests[0])).toMatchObject({ where: "(lanes > 2)", f: "json", outSR: "4326" });
    expect(requests[0].has("resultRecordCount")).toBe(false);
  });

  it.each([
    ["names no extent", { count: 0 }],
    ["names the area of the whole layer", { extent: box, count: 0 }],
    ["fills the extent with NaN", { extent: { ...box, xmin: "NaN", ymin: "NaN", xmax: "NaN", ymax: "NaN" }, count: 0 }],
  ])("is null without a matching row, when the server %s", async (_kind, answer) => {
    const { client, requests } = extentServer(answer);
    expect(await (await client.open(LAYER)).extent({ where: "1=0" })).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["answers with rows", { features: rows }],
    ["answers in another coordinate system", { extent: { ...box, spatialReference: { wkid: 3857 } } }],
    [
      "names another coordinate system beside the extent",
      { extent: { ...box, spatialReference: undefined }, spatialReference: { wkid: 3857 } },
    ],
    ["answers with a count alone", { count: 2 }],
  ])("comes from the rows when the server %s", async (_kind, answer) => {
    const { client } = extentServer(answer);
    expect(await (await client.open(LAYER)).extent()).toEqual([1, 2, 3, 4]);
  });
});

it.each([
  ["the server measured", { extent: { xmin: 1, ymin: 2, xmax: 3, ymax: 4 } }, undefined],
  ["the client measured", { features: rows }, true],
])("says of an extent that %s it", async (_who, answer, isComputedByClient) => {
  const extent = await (await serving(() => answer).client.open(LAYER)).extent();
  expect(extent).toEqual([1, 2, 3, 4]);
  expect(extent?.isComputedByClient).toBe(isComputedByClient);
});

const declared = [-180, -90, 180, 90];
const oDataRows = rows.map(({ id, geometry }) => ({ id, geometry }));

describe("the extent of a protocol that has no request for it", () => {
  it.each([
    ["ogc", "https://gis.test/collections/roads", { numberMatched: 2 }],
    ["stac", "https://gis.test/stac/collections/roads", { numberMatched: 2 }],
    ["wfs", `${WFS}?typeNames=roads`, { numberMatched: 2 }],
    ["odata", "https://gis.test/odata/Roads", { "@odata.count": 2 }],
  ] as const)(
    "is measured by the client from every page of %s, and never the declared one",
    async (protocol, url, total) => {
      const { client, requests } = serving(() => {
        const isLast = requests.length > 1;
        const page = isLast ? 1 : 0;
        const next = `${url}${url.includes("?") ? "&" : "?"}page=2`;
        return protocol === "odata"
          ? { value: [oDataRows[page]], ...total, ...(!isLast && { "@odata.nextLink": next }) }
          : {
              type: "FeatureCollection",
              bbox: declared,
              extent: { spatial: { bbox: [declared] } },
              features: [rows[page]],
              ...total,
              links: isLast ? [] : [{ rel: "next", href: next }],
            };
      });
      const extent = await (await client.open(url, { protocol })).extent();
      expect(extent).toEqual([1, 2, 3, 4]);
      expect(extent?.isComputedByClient).toBe(true);
      expect(requests).toHaveLength(2);
    },
  );
});

it.each([
  ["an archive", "https://gis.test/roads.pmtiles"],
  ["an image", "https://gis.test/dem.tif"],
])("the declared extent of %s is not given for a part of it", async (_kind, url) => {
  const { client, requests } = serving(() => ({}));
  const source = await client.open(url);
  const before = requests.length;
  for (const part of [{ bbox: [0, 0, 1, 1] as const }, { where: "lanes > 2" }])
    await expect(source.extent(part as never)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
  expect(requests).toHaveLength(before);
});

describe("the count of a WFS type", () => {
  it.each([
    [
      "XML",
      '<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="50250" numberReturned="0"/>',
    ],
    ["JSON", { type: "FeatureCollection", numberMatched: 50_250, features: [] }],
  ])("comes from the server in one request that asks for no rows, in %s", async (_format, answer) => {
    const { client, requests } = serving((params) =>
      params.get("resultType") === "hits" ? answer : { features: rows },
    );
    const source = await client.open(WFS, { protocol: "wfs", typeName: "roads" });
    expect(await source.count()).toBe(50_250);
    expect(requests).toHaveLength(1);
  });

  it("comes from the rows when the server does not know the number", async () => {
    const unknown = '<wfs:FeatureCollection numberMatched="unknown" numberReturned="0"/>';
    const { client } = serving((params) => (params.get("resultType") === "hits" ? unknown : { features: rows }));
    expect(await (await client.open(WFS, { protocol: "wfs", typeName: "roads" })).count()).toBe(2);
  });
});
