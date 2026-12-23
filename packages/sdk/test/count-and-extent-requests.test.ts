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
