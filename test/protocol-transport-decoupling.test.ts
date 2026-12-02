import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createContractTemporalClient, createTemporalClient } from "../src/contract/index.js";
import { HonuaClient } from "../src/core/client.js";
import { createProtocolTransport } from "../src/core/http-transport.js";
import { HonuaOgcRecords } from "../src/core/ogc-records.js";
import { HonuaOgcTiles } from "../src/core/ogc-tiles.js";
import { PrintingClient } from "../src/core/printing.js";
import {
  geoServices,
  odata,
  ogcFeatures,
  ogcMaps,
  ogcProcesses,
  stac,
  wfs,
  wms,
  wmts,
} from "../src/core/protocol-modules.js";
import {
  isHonuaProtocolTransport,
  resolveProtocolTransport,
  resolveTransportBaseUrl,
} from "../src/core/protocol-transport.js";
import { StaticMapClient } from "../src/core/static-map.js";
import { HonuaTemporalClient, createTemporalHistoryClient } from "../src/core/temporal.js";

function jsonFetch(body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
}

describe("HonuaProtocolTransport decoupling (#2900)", () => {
  it("resolves bare HonuaHttpTransport and HonuaClient carrier identically", () => {
    const fetchFn = jsonFetch({});
    const transport = createProtocolTransport({ baseUrl: "https://api.example/", fetchFn });
    const client = new HonuaClient({ baseUrl: "https://api.example/", fetchFn });

    expect(isHonuaProtocolTransport(transport)).toBe(true);
    expect(resolveProtocolTransport(transport)).toBe(transport);
    expect(resolveProtocolTransport(client)).toBe(client.protocolTransport);
    expect(resolveTransportBaseUrl(transport)).toBe("https://api.example");
    expect(resolveTransportBaseUrl(client)).toBe("https://api.example");
  });

  it("runs functional protocol modules strictly over createProtocolTransport without HonuaClient", async () => {
    const fetchFn = jsonFetch({ collections: [], links: [], value: [], features: [] });
    const transport = createProtocolTransport({ baseUrl: "https://api.example", fetchFn });

    await ogcFeatures(transport).collections();
    await ogcMaps(transport).landing();
    await ogcProcesses(transport).landing();
    await stac(transport).collections();
    await odata(transport, "Parcels").query();
    await geoServices(transport).featureLayer("parcels", 0).queryFeatures({ where: "1=1" });
    await new HonuaOgcTiles({ client: transport }).landing();
    await new HonuaOgcRecords({ client: transport }).landing();

    expect(fetchFn.mock.calls.length).toBeGreaterThanOrEqual(8);
  });

  it("constructs WMS, WMTS, and WFS surfaces over bare HonuaProtocolTransport", () => {
    const transport = createProtocolTransport({ baseUrl: "https://api.example", fetchFn: jsonFetch({}) });
    expect(wms(transport, "imagery").serviceId).toBe("imagery");
    expect(wmts(transport, "tiles").serviceId).toBe("tiles");
    expect(wfs(transport, "/wfs").endpointUrl).toBe("/wfs");
  });

  it("runs StaticMapClient, PrintingClient, and both Temporal clients over bare transport", async () => {
    const fetchFn = jsonFetch({ supportsHistory: true, deferred: {}, jobId: "job-1", status: "queued" });
    const transport = createProtocolTransport({ baseUrl: "https://api.example", fetchFn });

    const staticMap = new StaticMapClient({ baseUrl: "https://api.example", fetchFn });
    const printing = new PrintingClient({ baseUrl: "https://api.example", fetchFn });
    const historyClient = createTemporalHistoryClient(transport);
    const contractTemporal = createContractTemporalClient(transport);

    expect(staticMap).toBeInstanceOf(StaticMapClient);
    expect(printing).toBeInstanceOf(PrintingClient);
    expect(historyClient).toBeInstanceOf(HonuaTemporalClient);
    expect(createContractTemporalClient).toBe(createTemporalClient);

    await historyClient.capabilities({ serviceId: "parcels", layerId: 0 });
    await contractTemporal.capabilities("layer:0");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("keeps zero HonuaClient imports in decoupled protocol and companion modules", () => {
    const files = [
      "src/core/protocol-modules.ts",
      "src/core/static-map.ts",
      "src/core/printing.ts",
      "src/core/temporal.ts",
      "src/core/wms.ts",
      "src/core/wmts.ts",
      "src/core/ogc-maps.ts",
      "src/core/ogc-tiles.ts",
      "src/core/ogc-records.ts",
      "src/core/ogc-processes.ts",
      "src/core/stac.ts",
      "src/core/wfs.ts",
      "src/core/odata.ts",
      "src/core/surfaces/ogc-features.ts",
      "src/core/surfaces/services.ts",
    ];
    for (const rel of files) {
      const content = readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(content, `${rel} must not import ./client.js`).not.toMatch(/from\s+["']\.\/client\.js["']/);
    }
  });
});
