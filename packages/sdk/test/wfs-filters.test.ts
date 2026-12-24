import { type HonuaQuery, createHonua, filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
import { expect, it } from "vitest";

const ROWS = Array.from({ length: 10 }, (_, index) => ({
  type: "Feature",
  id: `roads.${index + 1}`,
  geometry: { type: "Point", coordinates: [index, index] },
  properties: { lanes: index },
}));

/** A WFS with ten rows that finds two with a filter it knows, and ignores each parameter that it does not know. */
async function openWfs({ readsCql = false, rows = ROWS, refuse = (): Response | undefined => undefined } = {}) {
  const requests: URLSearchParams[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (input, init) => {
      const address = new URL(String(input));
      const text = String(init?.body ?? "");
      const [document] = /<fes:Filter.*<\/fes:Filter>/s.exec(text) ?? [];
      const params = document ? new URLSearchParams({ filter: document }) : address.searchParams;
      requests.push(params);
      const refusal = params.has("cql_filter") && refuse();
      if (refusal) return refusal;
      const cql = readsCql ? params.get("cql_filter") : null;
      const found = cql === "1 = 0" ? [] : cql || params.has("filter") ? rows.slice(0, 2) : rows;
      const features = params.get("resultType") === "hits" ? [] : found;
      return Response.json({ type: "FeatureCollection", numberMatched: found.length, features });
    },
  });
  const source = await client.open("https://gis.test/wfs", { protocol: "wfs", typeName: "roads" });
  /** The conditions inside the filter of the only request. */
  const sentFilter = async (query: HonuaQuery) => {
    requests.length = 0;
    await source.query(query);
    expect(requests).toHaveLength(1);
    const xml = requests[0].get("filter") ?? "";
    expect(xml).toMatch(
      /^<fes:Filter xmlns:fes="http:\/\/www.opengis.net\/fes\/2.0" xmlns:gml="[^"]+">.*<\/fes:Filter>$/s,
    );
    return xml.slice(xml.indexOf(">") + 1, -"</fes:Filter>".length).replaceAll("fes:", "");
  };
  return { source, requests, sentFilter };
}

const isWide = filter.gte("lanes", 4);

it("gives a WFS that knows only the standard the filter of a query, a count, an extent and every page", async () => {
  const { source, requests } = await openWfs();
  const { features, receipt } = await source.query({ filter: isWide });
  expect(features).toHaveLength(2);
  expect(receipt?.pushdown).toContain("filter");
  expect(await source.count({ filter: isWide })).toBe(2);
  expect(await source.extent({ filter: isWide })).toEqual([0, 0, 1, 1]);
  expect((await queryAll(source, { filter: isWide })).features).toHaveLength(2);
  for (const params of requests) {
    expect(params.get("filter")).toContain("PropertyIsGreaterThanOrEqualTo");
    expect(params.has("cql_filter")).toBe(false);
  }
});

const lanes = "<ValueReference>lanes</ValueReference>";
const four = `${lanes}<Literal>4</Literal>`;
const none = `<PropertyIsNull>${lanes}</PropertyIsNull>`;

it.each([
  [filter.eq("lanes", 4), `<PropertyIsEqualTo>${four}</PropertyIsEqualTo>`],
  [filter.neq("lanes", 4), `<PropertyIsNotEqualTo>${four}</PropertyIsNotEqualTo>`],
  [filter.gt("lanes", 4), `<PropertyIsGreaterThan>${four}</PropertyIsGreaterThan>`],
  [filter.lt("lanes", 4), `<PropertyIsLessThan>${four}</PropertyIsLessThan>`],
  [filter.lte("lanes", 4), `<PropertyIsLessThanOrEqualTo>${four}</PropertyIsLessThanOrEqualTo>`],
  [filter.eq("lanes", null), none],
  [filter.neq("lanes", null), `<Not>${none}</Not>`],
  [filter.isNull("lanes"), none],
  [filter.isNotNull("lanes"), `<Not>${none}</Not>`],
  [
    filter.between("lanes", 4, 6),
    `<PropertyIsBetween>${lanes}<LowerBoundary><Literal>4</Literal></LowerBoundary><UpperBoundary><Literal>6</Literal></UpperBoundary></PropertyIsBetween>`,
  ],
  [
    filter.like("lanes", "a\\b%"),
    `<PropertyIsLike wildCard="%" singleChar="_" escapeChar="\\" matchCase="true">${lanes}<Literal>a\\\\b%</Literal></PropertyIsLike>`,
  ],
  [
    filter.containsText("lanes", "a\\b%_"),
    `<PropertyIsLike wildCard="%" singleChar="_" escapeChar="\\" matchCase="false">${lanes}<Literal>%a\\\\b\\%\\_%</Literal></PropertyIsLike>`,
  ],
  [
    filter.eq("lanes", "<A & 'B'>\r"),
    `<PropertyIsEqualTo>${lanes}<Literal>&lt;A &amp; &#39;B&#39;&gt;&#13;</Literal></PropertyIsEqualTo>`,
  ],
  [filter.in("lanes", [4]), `<PropertyIsEqualTo>${four}</PropertyIsEqualTo>`],
  [filter.and(filter.eq("lanes", 4), filter.and()), `<PropertyIsEqualTo>${four}</PropertyIsEqualTo>`],
  [
    filter.not(filter.or(filter.isNull("lanes"), filter.eq("lanes", 4))),
    `<Not><Or>${none}<PropertyIsEqualTo>${four}</PropertyIsEqualTo></Or></Not>`,
  ],
])("writes %j in the filter language of the standard", async (expr, xml) => {
  const { sentFilter } = await openWfs();
  expect(await sentFilter({ filter: expr })).toBe(xml);
});

it("puts a box inside the filter, because a WFS takes one or the other", async () => {
  const { sentFilter, requests } = await openWfs();
  const envelope = (west: number, east: number) =>
    `<BBOX><gml:Envelope srsName="urn:ogc:def:crs:OGC:1.3:CRS84"><gml:lowerCorner>${west} -20</gml:lowerCorner><gml:upperCorner>${east} -10</gml:upperCorner></gml:Envelope></BBOX>`;
  const isFour = `<PropertyIsEqualTo>${four}</PropertyIsEqualTo>`;
  const inBox = await sentFilter({ filter: filter.eq("lanes", 4), bbox: [10, -20, 30, -10] });
  expect(inBox).toBe(`<And>${isFour}${envelope(10, 30)}</And>`);
  expect(requests[0].has("bbox")).toBe(false);
  const acrossTheDateLine = await sentFilter({ filter: filter.eq("lanes", 4), bbox: [170, -20, -170, -10] });
  expect(acrossTheDateLine).toBe(`<And>${isFour}<Or>${envelope(170, 190)}${envelope(-190, -170)}</Or></And>`);
});

it("asks a WFS for no rows with a filter that selects none", async () => {
  const { source, requests } = await openWfs();
  const nothing = filter.in("lanes", []);
  expect(await source.query({ filter: nothing })).toMatchObject({ features: [], truncated: false });
  expect(await source.count({ filter: filter.and(isWide, nothing) })).toBe(0);
  expect(await source.extent({ filter: nothing })).toBeNull();
  expect(requests).toHaveLength(0);
  expect(await source.count({ filter: filter.not(nothing) })).toBe(10);
});

it("nests a long list in pairs, below the depth that servers accept", async () => {
  const { sentFilter } = await openWfs();
  const values = Array.from({ length: 900 }, (_, index) => index);
  const xml = await sentFilter({ filter: filter.in("lanes", values) });
  expect(xml.match(/<Literal>/g)).toHaveLength(900);
  let [depth, deepest] = [0, 0];
  for (const tag of xml.match(/<\/?Or>/g) ?? []) {
    depth += tag === "<Or>" ? 1 : -1;
    deepest = Math.max(deepest, depth);
  }
  expect(deepest).toBe(10);
});

const TEXT = "lanes > 4";
const byRatio = filter.gt("lanes", 4, "width");

it.each([
  [{ where: TEXT }, "where"],
  [{ filter: byRatio }, "ratio"],
  [{ filter: filter.in("lanes", [4, null]) }, "null"],
])("refuses %j where the server ignores CQL, for rows, counts and extents", async (query, reason) => {
  const { source, requests } = await openWfs();
  const refusal = { name: "HonuaCapabilityNotSupportedError", message: expect.stringContaining(reason) };
  await expect(source.query(query)).rejects.toMatchObject(refusal);
  await expect(source.count(query)).rejects.toMatchObject(refusal);
  await expect(source.extent(query)).rejects.toMatchObject(refusal);
  expect(requests.map((params) => params.get("resultType"))).toEqual(["hits"]);
});

it("sends CQL to a WFS that applies it, and asks for that once", async () => {
  const { source, requests } = await openWfs({ readsCql: true });
  expect((await source.query({ where: TEXT, bbox: [1, 2, 3, 4] })).features).toHaveLength(2);
  expect(requests.at(-1)?.get("cql_filter")).toBe("(lanes > 4)");
  expect(requests.at(-1)?.get("bbox")).toBe("1,2,3,4,urn:ogc:def:crs:OGC:1.3:CRS84");
  const known = requests.length;
  expect(await source.count({ filter: byRatio })).toBe(2);
  expect(requests.slice(known).map((params) => params.get("cql_filter"))).toEqual([
    "(width > 0 AND lanes > 4 * width)",
  ]);
});

it("compares with an empty text in CQL where a WFS applies it, because some read an empty literal as no value", async () => {
  const isUnnamed = filter.or(filter.isNull("name"), filter.in("name", ["", "?"]));
  const { source, requests } = await openWfs({ readsCql: true });
  await source.query({ filter: isUnnamed, bbox: [1, 2, 3, 4] });
  expect(requests.at(-1)?.get("cql_filter")).toBe("(name IS NULL OR name IN ('', '?'))");
  expect(requests.at(-1)?.has("bbox")).toBe(true);
  const standard = await openWfs();
  await standard.source.query({ filter: isUnnamed });
  expect(standard.requests.at(-1)?.get("filter")).toContain("<fes:Literal></fes:Literal>");
});

const refusing = (code: string, status: number) => () =>
  new Response(
    `<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1"><ows:Exception exceptionCode="${code}"/></ows:ExceptionReport>`,
    { status, headers: { "content-type": "application/xml" } },
  );

it.each([
  ["InvalidParameterValue", 400],
  ["InvalidParameterValue", 200],
  ["OptionNotSupported", 200],
])("uses the standard filter where a WFS refuses CQL with %s and status %i", async (code, status) => {
  const { source, requests } = await openWfs({ refuse: refusing(code, status) });
  expect(await source.count({ filter: filter.between("name", "", "m") })).toBe(2);
  expect(requests.at(-1)?.get("filter")).toContain("<fes:Literal></fes:Literal>");
  await expect(source.count({ where: TEXT })).rejects.toMatchObject({ kind: "capability" });
  expect(requests).toHaveLength(2);
});

it("does not take a failed request as proof that a WFS ignores CQL", async () => {
  const replies: (Response | undefined)[] = [new Response(null, { status: 503 })];
  const { source } = await openWfs({ readsCql: true, refuse: () => replies.shift() });
  await expect(source.count({ where: TEXT })).rejects.toMatchObject({ status: 503 });
  expect(await source.count({ where: TEXT })).toBe(2);
});

it("does not take an empty layer as proof that a WFS applies CQL", async () => {
  const rows: typeof ROWS = [];
  const { source } = await openWfs({ rows });
  expect(await source.count({ where: TEXT })).toBe(0);
  rows.push(...ROWS);
  await expect(source.count({ where: TEXT })).rejects.toMatchObject({ kind: "capability" });
});
