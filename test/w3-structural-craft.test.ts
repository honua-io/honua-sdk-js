import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION, connect } from "../src/connect.js";
import * as contractSource from "../src/contract/source.js";
import { HonuaClient } from "../src/core/client.js";
import { geoServices, odata, ogcFeatures, ogcMaps, ogcProcesses, stac, wfs, wms, wmts } from "../src/honua.js";
import {
  classifyProtocolMountKind,
  findMapLibreArtifactConflict,
  mountMapLibreArtifactsTransactional,
  unmountMapLibreArtifacts,
} from "../src/map/strategy-engine.js";
import { registerHonuaWebComponents } from "../src/web-components/elements.js";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function makeFakeMap(options?: { readonly failOnLayer?: string; readonly failRemoveSource?: boolean }) {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  const removals: string[] = [];
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, src: unknown) => {
      sources.set(id, src);
    },
    removeSource: (id: string) => {
      removals.push(`source:${id}`);
      if (options?.failRemoveSource) throw new Error("remove-source-failed");
      sources.delete(id);
    },
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: { readonly id: string }) => {
      if (layer.id === options?.failOnLayer) throw new Error("add-layer-failed");
      layers.set(layer.id, layer);
    },
    removeLayer: (id: string) => {
      removals.push(`layer:${id}`);
      layers.delete(id);
    },
  };
  return { map, sources, layers, removals };
}

function makeFakeRegistry() {
  const entries = new Map<string, CustomElementConstructor>();
  const registry = {
    get: (name: string) => entries.get(name),
    define: (name: string, ctor: CustomElementConstructor) => {
      entries.set(name, ctor);
    },
  } as unknown as CustomElementRegistry;
  return { registry, entries };
}

it("Wave 3 functional protocol modules bind every protocol family over HonuaClient", () => {
  const client = new HonuaClient({ baseUrl: "https://gis.example" });
  const gs = geoServices(client);
  expect(gs.service("parcels")).toBeDefined();
  expect(gs.featureLayer("parcels", 0)).toBeDefined();
  expect(gs.mapService("basemap")).toBeDefined();
  expect(gs.imageService("imagery")).toBeDefined();
  expect(gs.geometryService()).toBeDefined();
  expect(gs.gpService("analytics")).toBeDefined();
  expect(ogcFeatures(client)).toBeDefined();
  expect(ogcProcesses(client)).toBeDefined();
  expect(ogcMaps(client)).toBeDefined();
  expect(stac(client)).toBeDefined();
  expect(wms(client, "ortho")).toBeDefined();
  expect(wmts(client, "tiles")).toBeDefined();
  expect(wfs(client)).toBeDefined();
  expect(odata(client, "Parcels")).toBeDefined();
});

it("Wave 3 connect() dispatches to pluggable protocolLoaders for matching protocol", async () => {
  const loader = vi.fn(async (ctx) => ({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: ctx.identity.key,
    endpoint: ctx.endpoint,
    protocol: ctx.protocol,
    retrievedAt: "2026-01-01T00:00:00Z",
    evidence: [{ kind: "declared" as const, capabilities: ["query" as const] }],
    sources: [
      {
        id: "parcels",
        locator: { url: ctx.endpoint, collectionId: "parcels" },
      },
    ],
  }));
  const connection = await connect({
    endpoint: "https://gis.example/ogc/features",
    protocol: "ogc-features",
    authorizationScopeFingerprint: "public",
    protocolLoaders: { "ogc-features": loader },
  });
  expect(loader).toHaveBeenCalledTimes(1);
  expect(connection.source("parcels")?.descriptor.protocol).toBe("ogc-features");
});

it("Wave 3 MapLibre strategy-engine classifies protocols and detects artifact conflicts", () => {
  expect(classifyProtocolMountKind("pmtiles")).toBe("vector-tiles");
  expect(classifyProtocolMountKind("ogc-tiles")).toBe("vector-tiles");
  expect(classifyProtocolMountKind("wms")).toBe("raster-tiles");
  expect(classifyProtocolMountKind("wmts")).toBe("raster-tiles");
  expect(classifyProtocolMountKind("stac")).toBe("cog-raster");
  expect(classifyProtocolMountKind("grpc")).toBe("geojson");

  const { map } = makeFakeMap();
  expect(findMapLibreArtifactConflict(map, "s1", ["l1"])).toBeUndefined();
  map.addSource("s1", {});
  expect(findMapLibreArtifactConflict(map, "s1", ["l1"])).toEqual({ kind: "source", id: "s1" });
  map.addLayer({ id: "l1" });
  expect(findMapLibreArtifactConflict(map, "s2", ["l1"])).toEqual({ kind: "layer", id: "l1" });
});

it("Wave 3 MapLibre strategy-engine mounts transactionally, rolls back on failure, and unmounts in reverse order", () => {
  const ok = makeFakeMap();
  const mounted = mountMapLibreArtifactsTransactional(ok.map, {
    sourceId: "src-1",
    source: { type: "geojson" },
    layers: [{ id: "layer-a" }, { id: "layer-b" }],
  });
  expect(mounted).toEqual({ ok: true, layerIds: ["layer-a", "layer-b"] });
  expect(unmountMapLibreArtifacts(ok.map, "src-1", ["layer-a", "layer-b"])).toEqual([]);
  expect(ok.removals).toEqual(["layer:layer-b", "layer:layer-a", "source:src-1"]);

  const failing = makeFakeMap({ failOnLayer: "layer-b" });
  const rolledBack = mountMapLibreArtifactsTransactional(failing.map, {
    sourceId: "src-2",
    source: { type: "geojson" },
    layers: [{ id: "layer-a" }, { id: "layer-b" }],
  });
  expect(rolledBack.ok).toBe(false);
  expect(failing.sources.size).toBe(0);
  expect(failing.layers.size).toBe(0);
});

it("Wave 3 SDK boundary severing keeps scenes, react, and portal decoupled from app-platform and compat", () => {
  const root = path.resolve(process.cwd(), "src");
  const checks: ReadonlyArray<readonly [string, RegExp]> = [
    ["scenes", /from\s+["'][^"']*scene-workspace/],
    ["react", /from\s+["'][^"']*app-controller/],
    ["portal", /from\s+["'][^"']*client-compat/],
  ];
  for (const [subdir, forbidden] of checks) {
    for (const file of collectSourceFiles(path.join(root, subdir))) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} must not match ${forbidden}`).not.toMatch(forbidden);
    }
  }
});

it("Wave 3 mega-file splits preserve contract/source barrel exports and opt-in web-component registration", () => {
  const requiredExports = [
    "ALL_CAPABILITIES",
    "FIRST_PARTY_PROTOCOLS",
    "createDataset",
    "geoServicesFeatureSource",
    "geoServicesMapServiceSource",
    "geoServicesImageSource",
    "ogcFeaturesSource",
    "ogcRecordsSource",
    "ogcTilesSource",
    "ogcMapsSource",
    "pmtilesSource",
    "stacSearchSource",
    "wfsSource",
    "wmsSource",
    "wmtsSource",
    "odataSource",
  ] as const;
  for (const key of requiredExports) {
    expect(contractSource).toHaveProperty(key);
  }

  const subset = makeFakeRegistry();
  registerHonuaWebComponents({ registry: subset.registry, tags: ["honua-map", "honua-legend"] });
  expect([...subset.entries.keys()]).toEqual(["honua-map", "honua-legend"]);

  const full = makeFakeRegistry();
  registerHonuaWebComponents(full.registry);
  expect(full.entries.size).toBeGreaterThanOrEqual(35);
});
