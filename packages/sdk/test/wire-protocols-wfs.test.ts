import { expect, it, vi } from "vitest";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua, filter } from "../src/index.js";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function xmlResponse(xml: string): Response {
  return new Response(xml, {
    status: 200,
    headers: { "content-type": "application/xml" },
  });
}

const WFS_TX_SUMMARY_XML = `
  <wfs:TransactionResponse version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:fes="http://www.opengis.net/fes/2.0">
    <wfs:TransactionSummary>
      <wfs:totalInserted>1</wfs:totalInserted>
      <wfs:totalUpdated>1</wfs:totalUpdated>
      <wfs:totalDeleted>1</wfs:totalDeleted>
    </wfs:TransactionSummary>
    <wfs:InsertResults>
      <wfs:Feature><fes:ResourceId rid="parcels.501"/></wfs:Feature>
    </wfs:InsertResults>
  </wfs:TransactionResponse>
`;

const INSERT_SUMMARY_XML = `<wfs:TransactionResponse xmlns:wfs="http://www.opengis.net/wfs/2.0">
  <wfs:TransactionSummary><wfs:totalInserted>1</wfs:totalInserted></wfs:TransactionSummary>
</wfs:TransactionResponse>`;

const OWS_EXCEPTION_XML = `
  <ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1">
    <ows:Exception exceptionCode="InvalidParameterValue">
      <ows:ExceptionText>Feature lock conflict</ows:ExceptionText>
    </ows:Exception>
  </ows:ExceptionReport>
`;

it("emits standard WFS 2.0 GetFeature params and only standard conditions", async () => {
  const urls: URL[] = [];
  const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
    urls.push(new URL(String(input)));
    return jsonResponse({ type: "FeatureCollection", features: [] });
  });

  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const wfs = await honua.open("https://geo.example.org/wfs?typeName=ns:parcels");

  await wfs.query({ bbox: [-156.7, 20.6, -156.2, 21.0], limit: 20, offset: 40 });
  const sp0 = urls[0].searchParams;
  expect(sp0.get("service")).toBe("WFS");
  expect(sp0.get("version")).toBe("2.0.0");
  expect(sp0.get("request")).toBe("GetFeature");
  expect(sp0.get("typeNames")).toBe("ns:parcels");
  expect(sp0.get("typeName")).toBeNull();
  expect(sp0.get("outputFormat")).toBe("application/json");
  expect(sp0.get("srsName")).toBe("EPSG:4326");
  expect(sp0.get("bbox")).toBe("-156.7,20.6,-156.2,21,urn:ogc:def:crs:OGC:1.3:CRS84");
  expect(sp0.get("count")).toBe("20");
  expect(sp0.get("startIndex")).toBe("40");
  expect(sp0.has("filter")).toBe(false);

  await wfs.query({ filter: filter.eq("zone", "R-1") });
  expect(urls[1].searchParams.get("filter")).toContain("<fes:Literal>R-1</fes:Literal>");
  expect(urls[1].searchParams.has("cql_filter")).toBe(false);
});

const WFS_SAMPLE_RING = [
  [-156.5, 20.7],
  [-156.3, 20.7],
  [-156.3, 20.9],
  [-156.5, 20.7],
];

const WFS_SAMPLE_EDITS = {
  adds: [
    {
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [-156.4, 20.8] },
      properties: { owner: `A & B <Corp> "East" 'Lot'` },
    },
  ],
  updates: [
    {
      type: "Feature" as const,
      id: "parcels.12",
      geometry: { type: "Polygon" as const, coordinates: [WFS_SAMPLE_RING] },
      properties: { status: "active & verified" },
    },
  ],
  deletes: ["parcels.99"],
};

it("serializes XML-escaped OGC WFS-T 2.0 Transaction with GML 3.2 geometries and parses TransactionSummary", async () => {
  const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: String(input),
      headers: (init?.headers as Record<string, string>) ?? {},
      body: String(init?.body ?? ""),
    });
    return xmlResponse(WFS_TX_SUMMARY_XML);
  });

  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const wfs = await honua.open("https://geo.example.org/wfs/parcels");
  const res = await wfs.applyEdits(WFS_SAMPLE_EDITS);

  expect(requests[0].url).toBe("https://geo.example.org/wfs/parcels");
  expect(requests[0].headers["Content-Type"]).toBe("application/xml");
  const xml = requests[0].body;
  expect(xml).toContain('<wfs:Transaction service="WFS" version="2.0.0"');
  expect(xml).toContain('xmlns:wfs="http://www.opengis.net/wfs/2.0"');
  expect(xml).toContain('xmlns:fes="http://www.opengis.net/fes/2.0"');
  expect(xml).toContain('xmlns:gml="http://www.opengis.net/gml/3.2"');
  expect(xml).toContain("<owner>A &amp; B &lt;Corp&gt; &quot;East&quot; &#39;Lot&#39;</owner>");
  expect(xml).toContain('<gml:Point srsName="urn:ogc:def:crs:EPSG::4326"><gml:pos>20.8 -156.4</gml:pos></gml:Point>');
  expect(xml).toContain('<wfs:Update typeName="parcels">');
  expect(xml).toContain("<wfs:Value>active &amp; verified</wfs:Value>");
  expect(xml).toContain(
    '<gml:Polygon srsName="urn:ogc:def:crs:EPSG::4326"><gml:exterior><gml:LinearRing><gml:posList>20.7 -156.5 20.7 -156.3 20.9 -156.3 20.7 -156.5</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>',
  );
  expect(xml).toContain('<fes:Filter><fes:ResourceId rid="parcels.12"/></fes:Filter>');
  expect(xml).toContain(
    '<wfs:Delete typeName="parcels"><fes:Filter><fes:ResourceId rid="parcels.99"/></fes:Filter></wfs:Delete>',
  );
  expect(res).toMatchObject({
    committed: true,
    adds: [{ id: "parcels.501", success: true }],
    updates: [{ id: "parcels.12", success: true }],
    deletes: [{ id: "parcels.99", success: true }],
  });
});

it("throws HonuaCapabilityNotSupportedError for unsupported WFS-T geometries and HonuaValidationError on OWS exceptions or invalid XML names", async () => {
  const mockFetch = vi.fn(async () => xmlResponse(OWS_EXCEPTION_XML));
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const wfs = await honua.open("https://geo.example.org/wfs/parcels");

  await expect(
    wfs.applyEdits({
      adds: [
        {
          type: "Feature",
          geometry: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [-156.4, 20.8] }] },
          properties: { name: "bad" },
        },
      ],
    }),
  ).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);

  await expect(
    wfs.applyEdits({
      adds: [
        { type: "Feature", geometry: { type: "Point", coordinates: [-156.4, 20.8] }, properties: { "bad<tag>": "x" } },
      ],
    }),
  ).rejects.toBeInstanceOf(HonuaValidationError);

  await expect(wfs.applyEdits({ deletes: ["parcels.1"] })).rejects.toThrow("Feature lock conflict");
});

const WFS_PREFIXED_PT = { type: "Point" as const, coordinates: [-156.4, 20.8] };

it("declares xmlns:<prefix> for prefixed WFS-T typeNames and supports custom namespaceUri and geometryProperty", async () => {
  const { serializeWfsTransaction } = await import("../src/protocols-wfs-t.js");
  const defaultXml = serializeWfsTransaction(
    "topp:parcels",
    { adds: [{ type: "Feature", geometry: WFS_PREFIXED_PT, properties: { k: "v" } }] },
    { sourceId: "parcels" },
  );
  expect(defaultXml).toContain('xmlns:topp="http://honua.io/wfs"');
  expect(defaultXml).toContain("<topp:parcels>");
  expect(defaultXml).toContain("<geometry><gml:Point");

  const customXml = serializeWfsTransaction(
    "topp:parcels",
    {
      adds: [{ type: "Feature", geometry: WFS_PREFIXED_PT, properties: { k: "v" } }],
      updates: [{ type: "Feature", id: "parcels.7", geometry: WFS_PREFIXED_PT, properties: { k: "v2" } }],
    },
    {
      sourceId: "parcels",
      namespaceUri: "https://example.org/topp",
      geometryProperty: "the_geom",
    },
  );
  expect(customXml).toContain('xmlns:topp="https://example.org/topp"');
  expect(customXml).toContain("<the_geom><gml:Point");
  expect(customXml).toContain("<wfs:ValueReference>the_geom</wfs:ValueReference>");
});

it("emits xmlns:<prefix> end-to-end via honua.open with prefixed WFS typeName", async () => {
  let postedBody = "";
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    postedBody = String(init?.body ?? "");
    return xmlResponse(INSERT_SUMMARY_XML);
  });
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const wfs = await honua.open("https://geo.example.org/wfs?typeName=topp:parcels");
  await wfs.applyEdits({ adds: [{ type: "Feature", geometry: WFS_PREFIXED_PT, properties: {} }] });
  expect(postedBody).toContain('xmlns:topp="http://honua.io/wfs"');
});

it("wires typeName, namespaceUri, and geometryProperty from honua.open into WFS-T Transaction XML", async () => {
  let postedBody = "";
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    postedBody = String(init?.body ?? "");
    return xmlResponse(INSERT_SUMMARY_XML);
  });
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const wfs = await honua.open({
    url: "https://geo.example.org/wfs",
    protocol: "wfs",
    typeName: "topp:parcels",
    namespaceUri: "http://example.org/topp",
    geometryProperty: "the_geom",
  });
  await wfs.applyEdits({ adds: [{ type: "Feature", geometry: WFS_PREFIXED_PT, properties: { name: "Lot 1" } }] });
  expect(postedBody).toContain('xmlns:topp="http://example.org/topp"');
  expect(postedBody).toContain("<topp:parcels>");
  expect(postedBody).toContain("<the_geom><gml:Point");
});

it.each([true, false])("sends unlocked WFS transactions with rollbackOnFailure %s", async (rollbackOnFailure) => {
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (/\breleaseAction\s*=/.test(String(init?.body))) {
      return new Response("LockFeature is unsupported", { status: 400 });
    }
    return xmlResponse(INSERT_SUMMARY_XML);
  });
  await using client = createHonua({ fetch });
  const source = await client.open("https://geo.example.org/wfs/parcels");
  await expect(source.applyEdits({ adds: WFS_SAMPLE_EDITS.adds }, { rollbackOnFailure })).resolves.toMatchObject({
    committed: true,
    rollbackOnFailure,
    adds: [{ success: true }],
  });
});

const summary = "<TransactionSummary><totalInserted>1</totalInserted></TransactionSummary>";
it.each([
  ["wrong root", `<Other>${summary}</Other>`],
  ["conflicting exception", `<ExceptionReport><Exception/>${summary}</ExceptionReport>`],
  ["orphaned summary", summary],
  ["wrong namespace", `<TransactionResponse xmlns="urn:other">${summary}</TransactionResponse>`],
  ["duplicate summary", `<TransactionResponse>${summary}${summary}</TransactionResponse>`],
  [
    "duplicate count",
    `<TransactionResponse>${summary.replace("<totalInserted>", "<totalInserted>0</totalInserted><totalInserted>")}</TransactionResponse>`,
  ],
  ["commented summary", `<TransactionResponse><!--${summary}--></TransactionResponse>`],
  ["malformed count", `<TransactionResponse>${summary.replace("1", "1.0")}</TransactionResponse>`],
  [
    "mismatched end tag",
    `<TransactionResponse>${summary.replace("</totalInserted>", "</totalUpdated>")}</TransactionResponse>`,
  ],
  ["trailing document", `<TransactionResponse>${summary}</TransactionResponse><Other/>`],
  ["inconsistent results", `<TransactionResponse>${summary}<InsertResults/></TransactionResponse>`],
  [
    "unsubmitted operation",
    `<TransactionResponse>${summary.replace("</TransactionSummary>", "<totalDeleted>1</totalDeleted></TransactionSummary>")}</TransactionResponse>`,
  ],
  ["unsupported doctype", `<!DOCTYPE TransactionResponse><TransactionResponse>${summary}</TransactionResponse>`],
])("rejects a WFS success receipt with %s", async (_name, xml) => {
  await using client = createHonua({ fetch: async () => xmlResponse(xml) });
  const source = await client.open("https://geo.example.org/wfs/parcels");
  await expect(source.applyEdits({ adds: WFS_SAMPLE_EDITS.adds })).rejects.toMatchObject({
    code: "honua.edit.indeterminate",
  });
});

it("does not assume rollback when a WFS summary confirms some operation types and rejects others", async () => {
  const xml = WFS_TX_SUMMARY_XML.replace(">1</wfs:totalDeleted>", ">0</wfs:totalDeleted>");
  await using client = createHonua({ fetch: async () => xmlResponse(xml) });
  const source = await client.open("https://geo.example.org/wfs/parcels");
  await expect(source.applyEdits(WFS_SAMPLE_EDITS)).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
  await expect(source.applyEdits(WFS_SAMPLE_EDITS, { rollbackOnFailure: false })).resolves.toMatchObject({
    committed: true,
    adds: [{ success: true }],
    updates: [{ success: true }],
    deletes: [{ success: false }],
  });
});
