import { describe, expect, it, vi } from "vitest";
import {
  HonuaClient,
  PrintingClient,
  StaticMapClient,
  buildStaticMapUrl,
  createPrintingClient,
  createStaticMapClient,
} from "../src/honua.js";
import type { PrintMapDefinition } from "../src/honua.js";

const SAMPLE_MAP: PrintMapDefinition = {
  mapOptions: {
    extent: { xmin: -122.5, ymin: 37.7, xmax: -122.3, ymax: 37.85, spatialReference: { wkid: 4326 } },
  },
  operationalLayers: [{ id: "parcels", url: "/rest/services/parcels/FeatureServer/0" }],
  exportOptions: { dpi: 150, outputSize: [800, 600] },
  layoutOptions: { titleText: "Parcels Overview", showLegend: true },
};

function makeJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

describe("StaticMapClient", () => {
  it("builds center+zoom URL with markers, path, layers, dpi, and filter", () => {
    const client = createStaticMapClient({ baseUrl: "https://maps.honua.example/" });
    const url = client.buildUrl({
      serviceId: "city parcels",
      center: [-122.4194, 37.7749],
      zoom: 12,
      width: 800,
      height: 600,
      format: "webp",
      dpi: 144,
      layers: [0, 2],
      markers: [
        { lon: -122.42, lat: 37.77, color: "#00AAFF" },
        { lon: -122.41, lat: 37.78 },
      ],
      path: {
        color: "#FF0000",
        strokeWidth: 3,
        vertices: [
          [-122.42, 37.77],
          [-122.41, 37.78],
        ],
      },
      filter: "status = 'open'",
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/static/city%20parcels/-122.4194,37.7749,12/800x600.webp");
    expect(parsed.searchParams.get("dpi")).toBe("144");
    expect(parsed.searchParams.get("layers")).toBe("0,2");
    expect(parsed.searchParams.get("markers")).toBe("-122.42,37.77,#00AAFF|-122.41,37.78");
    expect(parsed.searchParams.get("path")).toBe("#FF0000:3|-122.42,37.77|-122.41,37.78");
    expect(parsed.searchParams.get("filter")).toBe("status = 'open'");
  });

  it("builds bbox URL via standalone buildStaticMapUrl helper", () => {
    const url = buildStaticMapUrl("https://maps.honua.example", {
      serviceId: "parcels",
      bbox: [-122.5, 37.7, -122.3, 37.85],
      width: 600,
      height: 400,
      format: "jpeg",
    });
    expect(url).toBe("https://maps.honua.example/static/parcels/bbox/-122.5,37.7,-122.3,37.85/600x400.jpeg");
  });

  it("validates dimensions, coordinates, zoom, dpi, and path vertex count", () => {
    const client = new StaticMapClient({ baseUrl: "https://maps.honua.example" });
    expect(() => client.buildUrl({ serviceId: "p", center: [200, 10], zoom: 5, width: 400, height: 300 })).toThrow(
      /lon/,
    );
    expect(() => client.buildUrl({ serviceId: "p", center: [0, 0], zoom: 25, width: 400, height: 300 })).toThrow(
      /zoom/,
    );
    expect(() => client.buildUrl({ serviceId: "p", center: [0, 0], zoom: 5, width: 5000, height: 300 })).toThrow(
      /width/,
    );
    expect(() =>
      client.buildUrl({ serviceId: "p", center: [0, 0], zoom: 5, width: 400, height: 300, dpi: 600 }),
    ).toThrow(/dpi/);
    expect(() =>
      client.buildUrl({
        serviceId: "p",
        center: [0, 0],
        zoom: 5,
        width: 400,
        height: 300,
        path: { vertices: [[0, 0]] },
      }),
    ).toThrow(/at least 2/);
  });

  it("fetches bounded static map bytes and enforces maxResponseBytes", async () => {
    const payload = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(payload, {
          status: 200,
          headers: { "Content-Type": "image/png", ETag: '"v1"', "Content-Length": String(payload.byteLength) },
        }),
    );
    const client = createStaticMapClient({ baseUrl: "https://maps.honua.example", fetchFn });
    const image = await client.fetchImage({ serviceId: "parcels", center: [0, 0], zoom: 4, width: 256, height: 256 });
    expect(image.bytes).toEqual(payload);
    expect(image.etag).toBe('"v1"');
    expect(image.contentType).toBe("image/png");
    await expect(
      client.fetchImage({
        serviceId: "parcels",
        center: [0, 0],
        zoom: 4,
        width: 256,
        height: 256,
        maxResponseBytes: 4,
      }),
    ).rejects.toThrow(/limit/);
  });
});

describe("PrintingClient", () => {
  it("lists layout templates and reads service info", async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("Get%20Layout%20Templates%20Info%20Task/execute")) {
        return makeJsonResponse({
          results: [
            {
              paramName: "Output_JSON",
              dataType: "GPString",
              value: [
                {
                  layoutTemplate: "Letter ANSI A Landscape",
                  pageSize: [11, 8.5],
                  pageUnits: "inches",
                  webMapFrameSize: [10, 6.5],
                  layoutOptions: { titleText: { type: "esriLayoutTextElement", isVisible: true } },
                },
              ],
            },
          ],
          messages: [],
        });
      }
      return makeJsonResponse({ name: "Export Web Map Task", displayName: "Export Web Map", parameters: [] });
    });
    const printing = createPrintingClient(new HonuaClient({ baseUrl: "https://maps.honua.example", fetchFn }));
    const templates = await printing.listTemplates();
    expect(templates).toHaveLength(1);
    expect(templates[0]?.layoutTemplate).toBe("Letter ANSI A Landscape");
    expect(templates[0]?.frameSize).toEqual([10, 6.5]);
    const info = await printing.getServiceInfo();
    expect(info.name).toBe("Export Web Map Task");
  });

  it("executes synchronous URL and binary exports", async () => {
    const bodies: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
      const bodyText = String(init?.body ?? "");
      bodies.push(bodyText);
      if (bodyText.includes("f=json")) {
        return makeJsonResponse({
          results: [{ paramName: "Output_File", dataType: "GPDataFile", value: { url: "/tmp/out.pdf" } }],
          messages: [{ type: "esriJobMessageTypeWarning", description: "baseMap omitted" }],
        });
      }
      return new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="map.pdf"' },
      });
    });
    const printing = new PrintingClient({ baseUrl: "https://maps.honua.example", fetchFn });
    const urlResult = await printing.exportWebMap({
      map: SAMPLE_MAP,
      format: "PDF",
      layoutTemplate: "Letter ANSI A Landscape",
    });
    expect(urlResult.mode).toBe("sync-url");
    if (urlResult.mode === "sync-url") {
      expect(urlResult.url).toBe("/tmp/out.pdf");
      expect(urlResult.messages).toHaveLength(1);
    }
    const bytesResult = await printing.exportWebMap({ map: SAMPLE_MAP, format: "PDF", responseMode: "bytes" });
    expect(bytesResult.mode).toBe("sync-bytes");
    if (bytesResult.mode === "sync-bytes") {
      expect(bytesResult.filename).toBe("map.pdf");
      expect(bytesResult.bytes.byteLength).toBe(4);
    }
    expect(bodies[0]).toContain("Web_Map_as_JSON=");
    expect(bodies[0]).toContain("Format=PDF");
  });

  it("runs async submitJob, polls status, fetches Output_File, and downloads bounded bytes", async () => {
    let statusCalls = 0;
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/submitJob")) return makeJsonResponse({ jobId: "pj-1", jobStatus: "esriJobSubmitted" }, 202);
      if (url.includes("/results/Output_File")) {
        return makeJsonResponse({
          paramName: "Output_File",
          dataType: "GPDataFile",
          value: { url: "/files/pj-1.pdf" },
        });
      }
      if (url.includes("/jobs/pj-1")) {
        statusCalls += 1;
        const jobStatus = statusCalls === 1 ? "esriJobExecuting" : "esriJobSucceeded";
        return makeJsonResponse({ jobId: "pj-1", jobStatus, messages: [] });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "application/pdf" } });
    });
    const printing = createPrintingClient({ baseUrl: "https://maps.honua.example", fetchFn });
    const res = await printing.exportWebMap({
      map: SAMPLE_MAP,
      format: "PDF",
      mode: "async",
      poll: { pollIntervalMs: 1, maxWaitMs: 5_000 },
    });
    expect(res.mode).toBe("async");
    if (res.mode === "async") {
      expect(res.jobStatus).toBe("esriJobSucceeded");
      expect(res.url).toBe("/files/pj-1.pdf");
      const file = await printing.downloadOutput(res.url!);
      expect(file.bytes).toEqual(new Uint8Array([1, 2, 3]));
    }
  });

  it("throws HonuaHttpError on HTTP 200 GeoServices error envelopes across sync url, sync bytes, and submitJob", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      makeJsonResponse({ error: { code: 400, message: "Invalid map extent", details: ["xmin >= xmax"] } }),
    );
    const printing = createPrintingClient({ baseUrl: "https://maps.honua.example", fetchFn });
    await expect(printing.exportWebMap({ map: SAMPLE_MAP, format: "PDF" })).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 400,
      message: expect.stringContaining("Invalid map extent"),
    });
    await expect(
      printing.exportWebMap({ map: SAMPLE_MAP, format: "PDF", responseMode: "bytes" }),
    ).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 400,
    });
    await expect(printing.submitPrintJob({ map: SAMPLE_MAP, format: "PDF" })).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 400,
    });
  });
});
