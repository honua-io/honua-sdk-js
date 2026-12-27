import { createHonua, filter } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { queryAll } from "@honua/sdk/query";
import type { Polygon, Position } from "geojson";
import { describe, expect, it } from "vitest";
import { openGrpcLayer } from "./support/grpc-server.js";

const LAYER = "https://gis.test/rest/services/roads/FeatureServer/0";
const IDS = Array.from({ length: 5_000 }, (_, i) => 721_000_010 + i * 10);
const WITH_IDS = filter.in("objectid", IDS);
const CORNERS: Position[] = Array.from({ length: 1_200 }, (_, i) => [
  Math.cos((i * Math.PI) / 600),
  Math.sin((i * Math.PI) / 600),
]);
const CIRCLE: Polygon = { type: "Polygon", coordinates: [[...CORNERS, CORNERS[0]]] };
const LONG_TEXT = "x".repeat(3_000);

type Reply = (request: Request, form: URLSearchParams) => object | Response;

/** A server that refuses long addresses, as real ones do. */
function serving(reply: Reply) {
  const requests: Request[] = [];
  const forms: URLSearchParams[] = [];
  const client = createHonua({
    retries: 1,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.url.length > 2_000) return new Response(null, { status: 414 });
      const form = new URLSearchParams(await request.clone().text());
      requests.push(request);
      forms.push(form);
      const answer = reply(request, form);
      return answer instanceof Response ? answer : Response.json(answer);
    },
  });
  return { client, requests, forms };
}

const LAYER_DESCRIPTION = { objectIdField: "objectid" };
const isDescription = ({ url }: Request) => url.endsWith("?f=json");
const featureLayer: Reply = (request, form) => {
  if (isDescription(request)) return LAYER_DESCRIPTION;
  const isFirst = !form.get("resultOffset");
  return { features: [{ type: "Feature", id: isFirst ? 1 : 2 }], exceededTransferLimit: isFirst };
};

describe("a feature layer", () => {
  it("receives a large shape, and the next page of it, as a form", async () => {
    const { client, requests, forms } = serving(featureLayer);
    const page = await (await client.open(LAYER)).query({ intersects: CIRCLE });
    expect((await page.nextPage?.())?.features[0].id).toBe(2);
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual(Array(2).fill(`POST ${LAYER}/query`));
    expect(JSON.parse(forms[1].get("geometry") ?? "").rings).toEqual(CIRCLE.coordinates);
    expect(requests[0].headers.get("Content-Type")).toContain("application/x-www-form-urlencoded");
  });

  it("receives a long list of object ids beside the other conditions", async () => {
    const { client, forms } = serving(featureLayer);
    const source = await client.open(LAYER);
    const { receipt } = await source.query({ filter: filter.and(filter.eq("kind", "road"), WITH_IDS) });
    const [, form] = forms;
    expect(form.get("objectIds")).toBe(IDS.join(","));
    expect(form.get("where")).toBe("(\"kind\" = 'road')");
    expect(receipt.pushdown).toContain("filter");
    await source.count({ filter: WITH_IDS });
    expect(forms[2].get("where")).toBe("1=1");
    expect(forms[2].get("returnCountOnly")).toBe("true");
  });
});

describe("a read of a feature layer", () => {
  it("keeps a long list of other values in the where clause", async () => {
    const { client, forms } = serving(featureLayer);
    await (await client.open(LAYER)).query({ filter: filter.in("parcel", IDS) });
    expect(forms[1].has("objectIds")).toBe(false);
    expect(forms[1].get("where")).toContain('"parcel" IN (721000010,');
  });

  it("keeps a short query in the address", async () => {
    const { client, requests } = serving(featureLayer);
    await (await client.open(LAYER)).query({ filter: filter.in("objectid", [1, 2]) });
    expect(requests.map(({ method }) => method)).toEqual(["GET"]);
  });

  it("repeats a long read that met a busy server", async () => {
    let isBusy = true;
    const { client, requests } = serving((...request) => {
      const answer = isBusy ? new Response(null, { status: 503 }) : featureLayer(...request);
      isBusy = false;
      return answer;
    });
    expect((await (await client.open(LAYER)).query({ intersects: CIRCLE })).features).toHaveLength(1);
    expect(requests).toHaveLength(2);
  });

  it("computes statistics for a large shape", async () => {
    const attributes = { stat_value: 7, stat_count: 2 };
    const { client, requests } = serving(() => ({ features: [{ attributes }] }));
    const { aggregate } = createSourceAggregationProvider(await client.open(LAYER));
    const result = await aggregate({ kind: "sum", field: "lanes", spatialFilters: [CIRCLE] });
    expect(result?.value).toBe(7);
    expect(requests.map(({ method }) => method)).toEqual(["POST"]);
  });
});

it("counts every row, whatever the page size of the query", async () => {
  const { client } = serving(() => ({ count: 7 }));
  const source = await client.open(LAYER);
  expect(await source.count({ limit: 0 })).toBe(7);
  expect(await source.count({ limit: 2 })).toBe(7);
});

it("sends a long filter to a WFS as a document, and keeps other parameters in the address", async () => {
  const { client, requests } = serving(() => ({ type: "FeatureCollection", features: [] }));
  const source = await client.open("https://gis.test/wfs?map=a%26b", { protocol: "wfs", typeName: "a:roads" });
  await source.query({
    filter: filter.eq("name", LONG_TEXT),
    fields: ["name", "lanes"],
    orderBy: [{ field: "name", dir: "desc" }, { field: "lanes" }],
    limit: 5,
    offset: 10,
  });
  expect(requests[0].method).toBe("POST");
  expect(requests[0].headers.get("Content-Type")).toBe("application/xml");
  expect(requests[0].url).toBe("https://gis.test/wfs?map=a%26b");
  const text = await requests[0].text();
  expect(text).toMatch(
    /^<wfs:GetFeature service="WFS" version="2.0.0" outputFormat="application\/json" count="5" startIndex="10" xmlns:wfs/,
  );
  expect(text).toContain('<wfs:Query typeNames="a:roads" srsName="EPSG:4326">');
  expect(text).toContain(
    "<wfs:PropertyName>name</wfs:PropertyName><wfs:PropertyName>lanes</wfs:PropertyName><fes:Filter",
  );
  expect(text).toContain(`<fes:Literal>${LONG_TEXT}</fes:Literal>`);
  const sorted = (field: string, order: string) =>
    `<fes:SortProperty><fes:ValueReference>${field}</fes:ValueReference><fes:SortOrder>${order}</fes:SortOrder></fes:SortProperty>`;
  expect(text).toContain(`</fes:Filter><fes:SortBy>${sorted("name", "DESC")}${sorted("lanes", "ASC")}</fes:SortBy>`);
});

describe("an OData service", () => {
  const batched = async (request: Request) => (await request.clone().json()).requests;
  const answering = (status: number, body: object) => serving(() => ({ responses: [{ id: "1", status, body }] }));
  const ROWS = "https://gis.test/base/odata/Layers(7)/Features";

  it("receives shapes and boxes as geography", async () => {
    const { client, requests } = serving(() => ({ value: [] }));
    const source = await client.open(ROWS);
    expect((await source.inspect()).capabilities.spatialFilter).toBe(true);
    await source.query({ bbox: [1, 2, 3, 4], filter: filter.eq("Kind", "road") });
    await source.query({ bbox: [170, 0, -170, 5] });
    const filters = requests.map(({ url }) => new URL(url).searchParams.get("$filter"));
    expect(filters[0]).toBe(
      "(Kind eq 'road') and geo.intersects(Geometry,geography'SRID=4326;POLYGON((1 2,3 2,3 4,1 4,1 2))')",
    );
    expect(filters[1]).toContain("MULTIPOLYGON(((170 0,180 0,180 5,170 5,170 0)),((-180 0,-170 0,");
  });

  it("receives a long query as a batch", async () => {
    const { client, requests } = answering(200, { value: [{ ObjectId: 5 }], "@odata.count": 1 });
    const { features } = await (await client.open(ROWS)).query({ intersects: CIRCLE });
    expect(features.map(({ id }) => id)).toEqual([5]);
    expect(requests[0].url).toBe("https://gis.test/base/odata/$batch");
    const [entry] = await batched(requests[0]);
    expect(entry).toMatchObject({ method: "GET", url: expect.stringMatching(/^Layers\(7\)\/Features\?/) });
    expect(entry.url).not.toContain("+");
    expect(decodeURIComponent(entry.url)).toContain("geo.intersects(Geometry,geography'SRID=4326;POLYGON((1 0,");
  });

  it("says why an entry of the batch was refused", async () => {
    const { client } = answering(400, { error: { code: "InvalidQuery", message: "Too many values" } });
    await expect((await client.open(ROWS)).query({ intersects: CIRCLE })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Too many values"),
    });
  });
});

describe("a gRPC layer", () => {
  it("receives object ids and shapes in fields of their own", async () => {
    const { source, requests } = openGrpcLayer(() => ({ features: [] }), LAYER_DESCRIPTION);
    const ids = IDS.slice(0, 500);
    await source.query({ filter: filter.in("objectid", ids), intersects: CIRCLE });
    expect(requests[0].objectIds).toEqual(ids.map(BigInt));
    expect(requests[0].where).toBe("");
    const shape = requests[0].spatialFilter?.geometry?.shape;
    expect(shape?.case === "polygon" && shape.value.rings[0].coords.map(({ x, y }) => [x, y])).toEqual(
      CIRCLE.coordinates[0],
    );
    expect(requests[0].spatialFilter?.spatialReference?.wkid).toBe(4326);
  });

  it("refuses two spatial conditions, because it evaluates one", async () => {
    const { source, requests } = openGrpcLayer(() => ({ features: [] }));
    await expect(source.query({ bbox: [0, 0, 1, 1], within: CIRCLE })).rejects.toMatchObject({
      code: "honua.capability.unsupported",
    });
    expect(requests).toEqual([]);
  });
});

const PART = 2_000;

describe("a list that is too long for one request", () => {
  it("is read, counted and measured in parts over gRPC", async () => {
    const { source, requests } = openGrpcLayer(({ objectIds, returnCountOnly, returnExtentOnly }) => {
      if (returnCountOnly) return { count: BigInt(objectIds.length) };
      const [xmin, xmax] = [Number(objectIds[0]), Number(objectIds.at(-1))];
      if (returnExtentOnly) return { extent: { xmin, ymin: 0, xmax, ymax: 1 } };
      return { features: objectIds.map((id) => ({ id })) };
    }, LAYER_DESCRIPTION);
    const { features, truncated } = await queryAll(source, { filter: WITH_IDS });
    expect(features.map(({ id }) => id)).toEqual(IDS);
    expect(truncated).toBe(false);
    expect(requests.map(({ objectIds }) => objectIds.length)).toEqual([PART, PART, 1_000]);
    expect(await source.count({ filter: filter.in("objectid", [...IDS, IDS[0]]) })).toBe(IDS.length);
    expect(await source.extent({ filter: WITH_IDS })).toEqual([IDS[0], 0, IDS.at(-1), 1]);
  });

  it("keeps the other conditions and the pages of each part over OData", async () => {
    const queries: string[] = [];
    const rowsOf = (url: string) => {
      const params = new URL(url, "https://gis.test/odata/").searchParams;
      queries.push(params.get("$filter") ?? "");
      return params.has("$skiptoken") ? [] : [{ ObjectId: queries.length }];
    };
    const batches = createHonua({
      fetch: async (_input, init) => {
        const [{ url }] = JSON.parse(String(init?.body)).requests;
        const value = rowsOf(url);
        const next = value.length ? { "@odata.nextLink": `https://gis.test/odata/${url}&$skiptoken=1` } : {};
        return Response.json({ responses: [{ id: "1", status: 200, body: { value, ...next } }] });
      },
    });
    const source = await batches.open("https://gis.test/odata/Roads");
    const { features } = await queryAll(source, { filter: filter.and(filter.eq("Kind", "road"), WITH_IDS) });
    expect(features.map(({ id }) => id)).toEqual([1, 3, 5]);
    expect(queries).toHaveLength(6);
    expect(queries.every((text) => text.includes("Kind eq 'road'"))).toBe(true);
  });
});

describe("a list with too many values", () => {
  it("is not read when no rows are asked for, and still counted in parts", async () => {
    const { source, requests } = openGrpcLayer(() => ({ features: [] }), LAYER_DESCRIPTION);
    const { nextPage, truncated } = await source.query({ filter: filter.in("objectid", IDS), limit: 0 });
    expect({ nextPage, truncated }).toEqual({ nextPage: undefined, truncated: false });
    expect(requests).toEqual([]);
    await source.count({ filter: filter.in("objectid", IDS), limit: 0 });
    expect(requests).toHaveLength(3);
  });

  it("stays in one request when an order spans the parts", async () => {
    const { source, requests } = openGrpcLayer(() => ({ features: [] }), LAYER_DESCRIPTION);
    await source.query({ filter: WITH_IDS, orderBy: [{ field: "name" }] });
    expect(requests.map(({ objectIds }) => objectIds.length)).toEqual([IDS.length]);
  });
});
