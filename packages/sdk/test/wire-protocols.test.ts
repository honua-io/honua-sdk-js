import type { Feature, Geometry } from "geojson";
import { describe, expect, it, vi } from "vitest";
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

describe("GeoServices REST wire protocol", () => {
  it("emits standard FeatureServer query params for defaults, filters, bbox, time, orderBy, and pagination", async () => {
    const urls: URL[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new URL(String(input)));
      return jsonResponse({ type: "FeatureCollection", features: [] });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0");

    // Defaults: where=1=1, outFields=*, outSR=4326, f=geojson
    const defRes = await layer.query();
    expect(defRes.receipt.pushdown).toEqual([]);
    expect(urls[0].pathname).toBe("/rest/services/Maui/FeatureServer/0/query");
    expect(urls[0].searchParams.get("where")).toBe("1=1");
    expect(urls[0].searchParams.get("outFields")).toBe("*");
    expect(urls[0].searchParams.get("outSR")).toBe("4326");
    expect(urls[0].searchParams.get("f")).toBe("geojson");
    expect(urls[0].searchParams.get("geometry")).toBeNull();

    // Full query with filter, fields, bbox, time, orderBy, limit, offset, includeGeometry
    const t0 = new Date("2025-01-01T00:00:00.000Z");
    const t1 = "2025-02-01T00:00:00.000Z";
    const fullRes = await layer.query({
      filter: filter.eq("zone", "R-1"),
      fields: ["OBJECTID", "tmk"],
      bbox: [-156.7, 20.6, -156.2, 21.0],
      time: [t0, t1],
      orderBy: [{ field: "assessed_value", dir: "desc" }, { field: "tmk" }],
      limit: 25,
      offset: 50,
      includeGeometry: false,
    });

    expect(fullRes.receipt.pushdown).toEqual(
      expect.arrayContaining(["filter", "fields", "bbox", "time", "orderBy", "limit", "offset"]),
    );
    const sp = urls[1].searchParams;
    expect(sp.get("where")).toBe(`"zone" = 'R-1'`);
    expect(sp.get("outFields")).toBe("OBJECTID,tmk");
    expect(sp.get("resultRecordCount")).toBe("25");
    expect(sp.get("resultOffset")).toBe("50");
    expect(JSON.parse(sp.get("geometry") ?? "{}")).toEqual({
      xmin: -156.7,
      ymin: 20.6,
      xmax: -156.2,
      ymax: 21.0,
    });
    expect(sp.get("geometryType")).toBe("esriGeometryEnvelope");
    expect(sp.get("inSR")).toBe("4326");
    expect(sp.get("outSR")).toBe("4326");
    expect(sp.get("spatialRel")).toBe("esriSpatialRelIntersects");
    expect(sp.get("returnGeometry")).toBe("false");
    expect(sp.get("time")).toBe(`${t0.getTime()},${Date.parse(t1)}`);
    expect(sp.get("orderByFields")).toBe("assessed_value DESC,tmk ASC");
    expect(sp.get("f")).toBe("geojson");
  });

  it("serializes Point, LineString, and Polygon intersects geometries to FeatureServer geometryType", async () => {
    const urls: URL[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new URL(String(input)));
      return jsonResponse({ type: "FeatureCollection", features: [] });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0");

    const geometries: Array<{ geom: Geometry; expectedType: string; expectedShape: Record<string, unknown> }> = [
      {
        geom: { type: "Point", coordinates: [-156.4, 20.8] },
        expectedType: "esriGeometryPoint",
        expectedShape: { x: -156.4, y: 20.8, spatialReference: { wkid: 4326 } },
      },
      {
        geom: {
          type: "LineString",
          coordinates: [
            [-156.5, 20.8],
            [-156.4, 20.9],
          ],
        },
        expectedType: "esriGeometryPolyline",
        expectedShape: {
          paths: [
            [
              [-156.5, 20.8],
              [-156.4, 20.9],
            ],
          ],
          spatialReference: { wkid: 4326 },
        },
      },
      {
        geom: {
          type: "Polygon",
          coordinates: [
            [
              [-156.5, 20.7],
              [-156.3, 20.7],
              [-156.3, 20.9],
              [-156.5, 20.9],
              [-156.5, 20.7],
            ],
          ],
        },
        expectedType: "esriGeometryPolygon",
        expectedShape: {
          rings: [
            [
              [-156.5, 20.7],
              [-156.3, 20.7],
              [-156.3, 20.9],
              [-156.5, 20.9],
              [-156.5, 20.7],
            ],
          ],
          spatialReference: { wkid: 4326 },
        },
      },
    ];

    for (const [idx, item] of geometries.entries()) {
      await layer.query({ intersects: item.geom });
      const sp = urls[idx].searchParams;
      expect(sp.get("geometryType")).toBe(item.expectedType);
      expect(JSON.parse(sp.get("geometry") ?? "{}")).toEqual(item.expectedShape);
      expect(sp.get("inSR")).toBe("4326");
      expect(sp.get("spatialRel")).toBe("esriSpatialRelIntersects");
    }
  });

  it("falls back to parsing FeatureServer JSON responses when server ignores f=geojson", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({
        objectIdFieldName: "OBJECTID",
        exceededTransferLimit: true,
        features: [
          { attributes: { OBJECTID: 10, name: "Point A" }, geometry: { x: -156.4, y: 20.8 } },
          {
            attributes: { OBJECTID: 11, name: "Line B" },
            geometry: {
              paths: [
                [
                  [-156.5, 20.8],
                  [-156.4, 20.9],
                ],
              ],
            },
          },
          {
            attributes: { OBJECTID: 12, name: "Poly C" },
            geometry: {
              rings: [
                [
                  [-156.5, 20.7],
                  [-156.3, 20.7],
                  [-156.3, 20.9],
                  [-156.5, 20.7],
                ],
              ],
            },
          },
        ],
      }),
    );

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0");
    const res = await layer.query();

    expect(res.truncated).toBe(true);
    expect(res.features).toHaveLength(3);
    expect(res.features[0]).toEqual({
      type: "Feature",
      id: 10,
      geometry: { type: "Point", coordinates: [-156.4, 20.8] },
      properties: { OBJECTID: 10, name: "Point A" },
    });
    expect(res.features[1].geometry).toEqual({
      type: "LineString",
      coordinates: [
        [-156.5, 20.8],
        [-156.4, 20.9],
      ],
    });
    expect(res.features[2].geometry).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [-156.5, 20.7],
          [-156.3, 20.7],
          [-156.3, 20.9],
          [-156.5, 20.7],
        ],
      ],
    });
  });

  it("sends form-urlencoded applyEdits with GeoServices JSON features and parses both FeatureServer and Honua responses", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    let callIdx = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) ?? {},
        body: String(init?.body ?? ""),
      });
      callIdx += 1;
      if (callIdx === 1) {
        return jsonResponse({
          addResults: [{ objectId: 101, success: true }],
          updateResults: [{ objectId: 5, success: true }],
          deleteResults: [{ objectId: 9, success: false, error: { code: 1019, description: "Row locked" } }],
        });
      }
      return jsonResponse({
        committed: true,
        adds: [{ id: 201, success: true }],
        updates: [],
        deletes: [],
      });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0");

    const addFeat: Feature = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-156.4, 20.8] },
      properties: { name: "New Parcel" },
    };
    const updateFeat: Feature = {
      type: "Feature",
      id: 5,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-156.5, 20.7],
            [-156.3, 20.7],
            [-156.3, 20.9],
            [-156.5, 20.7],
          ],
        ],
      },
      properties: { name: "Updated Parcel" },
    };

    const res1 = await layer.applyEdits({ adds: [addFeat], updates: [updateFeat], deletes: [9, 10] });
    expect(calls[0].url).toBe("https://services.example.org/rest/services/Maui/FeatureServer/0/applyEdits");
    expect(calls[0].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");

    const form = new URLSearchParams(calls[0].body);
    expect(form.get("f")).toBe("json");
    expect(form.get("rollbackOnFailure")).toBe("true");
    expect(form.get("deletes")).toBe("9,10");
    expect(JSON.parse(form.get("adds") ?? "[]")).toEqual([
      { attributes: { name: "New Parcel" }, geometry: { x: -156.4, y: 20.8, spatialReference: { wkid: 4326 } } },
    ]);
    expect(JSON.parse(form.get("updates") ?? "[]")).toEqual([
      {
        attributes: { OBJECTID: 5, name: "Updated Parcel" },
        geometry: {
          rings: [
            [
              [-156.5, 20.7],
              [-156.3, 20.7],
              [-156.3, 20.9],
              [-156.5, 20.7],
            ],
          ],
          spatialReference: { wkid: 4326 },
        },
      },
    ]);

    expect(res1.committed).toBe(false);
    expect(res1.adds).toEqual([{ id: 101, success: true }]);
    expect(res1.updates).toEqual([{ id: 5, success: true }]);
    expect(res1.deletes).toEqual([{ id: 9, success: false, error: "Row locked" }]);

    // Honua-native response compatibility
    const res2 = await layer.applyEdits({ adds: [addFeat] }, { rollbackOnFailure: false });
    expect(res2.committed).toBe(true);
    expect(res2.rollbackOnFailure).toBe(false);
    expect(res2.adds).toEqual([{ id: 201, success: true }]);
  });

  it("inspect() appends f=json preserving query params, maps GeoServices field types, and extracts extent bbox", async () => {
    const urls: URL[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new URL(String(input)));
      return jsonResponse({
        name: "Maui Parcels",
        extent: { xmin: -156.7, ymin: 20.6, xmax: -156.2, ymax: 21.0 },
        fields: [
          { name: "OBJECTID", type: "esriFieldTypeOID", nullable: false },
          { name: "floors", type: "esriFieldTypeSmallInteger" },
          { name: "units", type: "esriFieldTypeInteger" },
          { name: "ratio", type: "esriFieldTypeSingle" },
          { name: "area", type: "esriFieldTypeDouble" },
          { name: "tmk", type: "esriFieldTypeString", alias: "Tax Map Key" },
          { name: "guid", type: "esriFieldTypeGUID" },
          { name: "globalid", type: "esriFieldTypeGlobalID" },
          { name: "updated_at", type: "esriFieldTypeDate" },
          { name: "thumb", type: "esriFieldTypeBlob" },
        ],
      });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0?token=sec-123");
    const meta = await layer.inspect();

    expect(urls[0].searchParams.get("f")).toBe("json");
    expect(urls[0].searchParams.get("token")).toBe("sec-123");
    expect(meta.name).toBe("Maui Parcels");
    expect(meta.bbox).toEqual([-156.7, 20.6, -156.2, 21.0]);
    expect(meta.fields.map((f) => [f.name, f.type])).toEqual([
      ["OBJECTID", "number"],
      ["floors", "number"],
      ["units", "number"],
      ["ratio", "number"],
      ["area", "number"],
      ["tmk", "string"],
      ["guid", "string"],
      ["globalid", "string"],
      ["updated_at", "date"],
      ["thumb", "unknown"],
    ]);
  });

  it("count() sends returnCountOnly=true&f=json and falls back cleanly to FeatureCollection when count is absent", async () => {
    const urls: URL[] = [];
    let call = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new URL(String(input)));
      call += 1;
      if (call === 1) return jsonResponse({ count: 314 });
      return jsonResponse({
        type: "FeatureCollection",
        features: [
          { type: "Feature", id: 1, geometry: null, properties: {} },
          { type: "Feature", id: 2, geometry: null, properties: {} },
        ],
      });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const layer = await honua.open("https://services.example.org/rest/services/Maui/FeatureServer/0");

    expect(await layer.count({ where: "zone = 'R-1'" })).toBe(314);
    expect(urls[0].pathname).toBe("/rest/services/Maui/FeatureServer/0/query");
    expect(urls[0].searchParams.get("returnCountOnly")).toBe("true");
    expect(urls[0].searchParams.get("f")).toBe("json");
    expect(urls[0].searchParams.get("where")).toBe("(zone = 'R-1')");

    expect(await layer.count()).toBe(2);
    expect(urls[1].searchParams.get("returnCountOnly")).toBe("true");
    expect(urls[1].searchParams.get("f")).toBe("json");
  });
});

describe("OGC WFS / WFS-T 2.0 wire protocol", () => {
  it("emits standard WFS 2.0 GetFeature params and omits cql_filter unless where/filter is set", async () => {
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
    expect(sp0.get("bbox")).toBe("-156.7,20.6,-156.2,21");
    expect(sp0.get("count")).toBe("20");
    expect(sp0.get("startIndex")).toBe("40");
    expect(sp0.get("cql_filter")).toBeNull();

    await wfs.query({ where: "zone = 'R-1'" });
    expect(urls[1].searchParams.get("cql_filter")).toBe("(zone = 'R-1')");
  });

  it("serializes XML-escaped OGC WFS-T 2.0 Transaction with GML 3.2 geometries and parses TransactionSummary", async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) ?? {},
        body: String(init?.body ?? ""),
      });
      return xmlResponse(`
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
      `);
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const wfs = await honua.open("https://geo.example.org/wfs/parcels");

    const res = await wfs.applyEdits({
      adds: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-156.4, 20.8] },
          properties: { owner: `A & B <Corp> "East" 'Lot'` },
        },
      ],
      updates: [
        {
          type: "Feature",
          id: "parcels.12",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [-156.5, 20.7],
                [-156.3, 20.7],
                [-156.3, 20.9],
                [-156.5, 20.7],
              ],
            ],
          },
          properties: { status: "active & verified" },
        },
      ],
      deletes: ["parcels.99"],
    });

    expect(requests[0].url).toBe("https://geo.example.org/wfs/parcels");
    expect(requests[0].headers["Content-Type"]).toBe("application/xml");

    const xml = requests[0].body;
    expect(xml).toContain('<wfs:Transaction service="WFS" version="2.0.0" releaseAction="ALL"');
    expect(xml).toContain('xmlns:wfs="http://www.opengis.net/wfs/2.0"');
    expect(xml).toContain('xmlns:fes="http://www.opengis.net/fes/2.0"');
    expect(xml).toContain('xmlns:gml="http://www.opengis.net/gml/3.2"');
    expect(xml).toContain("<owner>A &amp; B &lt;Corp&gt; &quot;East&quot; &#39;Lot&#39;</owner>");
    expect(xml).toContain('<gml:Point srsName="EPSG:4326"><gml:pos>-156.4 20.8</gml:pos></gml:Point>');
    expect(xml).toContain('<wfs:Update typeName="parcels">');
    expect(xml).toContain("<wfs:Value>active &amp; verified</wfs:Value>");
    expect(xml).toContain(
      '<gml:Polygon srsName="EPSG:4326"><gml:exterior><gml:LinearRing><gml:posList>-156.5 20.7 -156.3 20.7 -156.3 20.9 -156.5 20.7</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>',
    );
    expect(xml).toContain('<fes:Filter><fes:ResourceId rid="parcels.12"/></fes:Filter>');
    expect(xml).toContain(
      '<wfs:Delete typeName="parcels"><fes:Filter><fes:ResourceId rid="parcels.99"/></fes:Filter></wfs:Delete>',
    );

    expect(res.committed).toBe(true);
    expect(res.adds).toEqual([{ id: "parcels.501", success: true }]);
    expect(res.updates).toEqual([{ id: "parcels.12", success: true }]);
    expect(res.deletes).toEqual([{ id: "parcels.99", success: true }]);
  });

  it("throws HonuaCapabilityNotSupportedError for unsupported WFS-T geometries and HonuaValidationError on OWS exceptions or invalid XML names", async () => {
    const mockFetch = vi.fn(async () =>
      xmlResponse(`
        <ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1">
          <ows:Exception exceptionCode="InvalidParameterValue">
            <ows:ExceptionText>Feature lock conflict</ows:ExceptionText>
          </ows:Exception>
        </ows:ExceptionReport>
      `),
    );

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const wfs = await honua.open("https://geo.example.org/wfs/parcels");

    await expect(
      wfs.applyEdits({
        adds: [
          {
            type: "Feature",
            geometry: {
              type: "GeometryCollection",
              geometries: [{ type: "Point", coordinates: [-156.4, 20.8] }],
            },
            properties: { name: "bad" },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);

    await expect(
      wfs.applyEdits({
        adds: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [-156.4, 20.8] },
            properties: { "bad<tag>": "x" },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(HonuaValidationError);

    await expect(wfs.applyEdits({ deletes: ["parcels.1"] })).rejects.toThrow("Feature lock conflict");
  });

  it("declares xmlns:<prefix> for prefixed WFS-T typeNames and supports custom namespaceUri and geometryProperty", async () => {
    const { serializeWfsTransaction } = await import("../src/protocols-wfs-t.js");
    const defaultXml = serializeWfsTransaction(
      "topp:parcels",
      {
        adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [-156.4, 20.8] }, properties: { k: "v" } }],
      },
      true,
      "parcels",
    );
    expect(defaultXml).toContain('xmlns:topp="http://honua.io/wfs"');
    expect(defaultXml).toContain("<topp:parcels>");
    expect(defaultXml).toContain("<geometry><gml:Point");

    const customXml = serializeWfsTransaction(
      "topp:parcels",
      {
        adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [-156.4, 20.8] }, properties: { k: "v" } }],
        updates: [
          {
            type: "Feature",
            id: "parcels.7",
            geometry: { type: "Point", coordinates: [-156.5, 20.9] },
            properties: { k: "v2" },
          },
        ],
      },
      true,
      "parcels",
      { namespaceUri: "https://example.org/topp", geometryProperty: "the_geom" },
    );
    expect(customXml).toContain('xmlns:topp="https://example.org/topp"');
    expect(customXml).toContain("<the_geom><gml:Point");
    expect(customXml).toContain("<wfs:ValueReference>the_geom</wfs:ValueReference>");

    // Also verify end-to-end via honua.open with prefixed typeName
    let postedBody = "";
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      postedBody = String(init?.body ?? "");
      return xmlResponse(
        "<wfs:TransactionResponse><wfs:TransactionSummary><wfs:totalInserted>1</wfs:totalInserted></wfs:TransactionSummary></wfs:TransactionResponse>",
      );
    });
    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const wfs = await honua.open("https://geo.example.org/wfs?typeName=topp:parcels");
    await wfs.applyEdits({
      adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [-156.4, 20.8] }, properties: {} }],
    });
    expect(postedBody).toContain('xmlns:topp="http://honua.io/wfs"');
  });
});
