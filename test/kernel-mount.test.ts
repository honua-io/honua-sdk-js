import { runInNewContext } from "node:vm";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import type { HonuaConnection } from "../src/connect.js";
import { normalizeDiscoveryEndpoint } from "../src/contract/discovery.js";
import type { Dataset, Query, Result, Source, SourceDescriptor, SourceId } from "../src/contract/types.js";
import { PROTOCOL_DEFAULT_CAPABILITIES } from "../src/contract/types.js";
import { createHonuaKernel } from "../src/kernel/index.js";
import type { RendererAdapter, RendererMountRequest } from "../src/kernel/index.js";
import { canonicalStringify, sha256, toJsonValue } from "../src/query-planner/canonical.js";
import { queryIrSourceIdentity } from "../src/query-planner/ir.js";
import { explainQuery, hashQueryPlanV1 } from "../src/query-planner/planner.js";
import type { QueryExecutionPlanV1 } from "../src/query-planner/types.js";
import type { MapLibreRendererMap, MapLibreRendererOptions } from "../src/runtime/index.js";
import { maplibreRenderer, resetPmtilesProtocol } from "../src/runtime/index.js";
import { FakeMap, emptyResult, fixture } from "./helpers/kernel-mount-fixtures.js";

class ReadinessRaceMap extends FakeMap {
  readonly #readinessEvent: "load" | "style.load";
  #pendingRace = true;

  constructor(readinessEvent: "load" | "style.load") {
    super();
    this.#readinessEvent = readinessEvent;
    this.fullyLoaded = false;
    this.styleLoaded = false;
  }

  override once(event: string, listener: () => void): void {
    if (this.#pendingRace && event === this.#readinessEvent) {
      this.#pendingRace = false;
      this.fullyLoaded = true;
      this.styleLoaded = true;
      // Reproduce readiness flipping and the event firing after the false
      // predicate check but before the listener is installed.
      this.emit(event);
    }
    super.once(event, listener);
  }
}

class SynchronousReadyMap extends FakeMap {
  constructor() {
    super();
    this.fullyLoaded = false;
    this.styleLoaded = false;
  }

  override once(event: string, listener: () => void): void {
    if (event === "style.load" && !this.styleLoaded) {
      this.fullyLoaded = true;
      this.styleLoaded = true;
      listener();
      return;
    }
    super.once(event, listener);
  }
}

class RemoveAfterCallbackMap extends FakeMap {
  override emit(event: string): void {
    const registered = this.listeners.get(event);
    for (const listener of [...(registered ?? [])]) {
      listener();
      registered?.delete(listener);
    }
  }
}

function multiFixture<T>(
  entries: readonly {
    readonly descriptor: SourceDescriptor;
    readonly query: Source<T>["query"];
  }[],
): HonuaConnection {
  const fixtures = entries.map((entry) => fixture(entry.descriptor, entry.query));
  const sources = new Map(fixtures.map((entry) => [entry.source.descriptor.id, entry.source]));
  const descriptors = fixtures.map((entry) => entry.source.descriptor);
  const inspections = fixtures.flatMap((entry) => entry.connection.inspection.sources);
  const endpoint = descriptors[0]?.locator.url ?? "https://features.example.test/ogc";
  const protocol = descriptors[0]?.protocol ?? "ogc-features";
  const dataset = {
    id: "multi-mount-fixture",
    sourceDescriptors: descriptors,
    sourceIds: () => [...sources.keys()],
    source: (id: SourceId) => sources.get(id),
  } as unknown as Dataset;
  return {
    id: "multi-mount-fixture",
    dataset,
    inspection: {
      id: "multi-mount-fixture",
      endpoint,
      protocol,
      sources: inspections,
      diagnostics: [],
      cacheIdentity: {
        version: 1,
        endpoint,
        protocol,
        authorizationScopeDigest: `sha256:${"0".repeat(64)}`,
        key: "multi-mount-fixture",
      },
      cacheStatus: "miss",
    },
    source: (id?: SourceId) => {
      const source = id === undefined ? undefined : sources.get(id);
      if (source === undefined) throw new Error("explicit fixture source required");
      return source;
    },
  } as unknown as HonuaConnection;
}

function fabricatedFeaturePlanBoundToNativeFixture(descriptor: SourceDescriptor): QueryExecutionPlanV1 {
  const authorizationScope = Object.freeze([`scope:${sha256("honua.kernel.authorization-scope.v1\0anonymous")}`]);
  const template = explainQuery({
    descriptor: {
      id: descriptor.id,
      protocol: "ogc-features",
      locator: { url: "https://planner.example.test/ogc", collectionId: descriptor.id },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    },
    query: { where: "status = 'open'", pagination: { limit: 25 }, includeGeometry: true },
    sourceVersion: "template-source-version",
    authorizationScope,
  });
  const endpoint = normalizeDiscoveryEndpoint(descriptor.locator.url);
  const { url: _url, geoparquet: _geoparquet, ...locatorCoordinates } = descriptor.locator;
  const sourceVersion = `connection-source:${sha256(
    canonicalStringify(
      toJsonValue({
        version: 3,
        connectionId: "mount-fixture",
        endpoint,
        protocol: descriptor.protocol,
        source: {
          id: descriptor.id,
          protocol: descriptor.protocol,
          locator: { ...locatorCoordinates, url: endpoint },
        },
      }),
    ),
  )}`;
  const rebound = {
    ...template,
    ir: {
      ...template.ir,
      source: queryIrSourceIdentity(descriptor, { sourceVersion, authorizationScope }),
    },
  };
  const fingerprint = hashQueryPlanV1(rebound);
  if (fingerprint === undefined) throw new Error("native fixture plan could not be hashed");
  return Object.freeze({ ...rebound, fingerprint });
}

describe("connection MapLibre mount", () => {
  it("accepts the actual MapLibre v5 Map type as a borrowed renderer host", () => {
    expectTypeOf<MapLibreMap>().toMatchTypeOf<MapLibreRendererMap>();
  });

  it("borrows an existing map, exposes first-frame readiness/raw diagnostics, and removes only Honua resources", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect("https://tiles.example.test/imagery/{z}/{x}/{y}.png", {
      protocol: "maplibre-raster",
    });
    const map = new FakeMap();

    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    let ready = false;
    void mounted.ready.then(() => {
      ready = true;
    });
    await Promise.resolve();

    expect(ready).toBe(false);
    expect(mounted.raw("maplibre")).toBe(map);
    expect(mounted.diagnostics).toContainEqual(
      expect.objectContaining({ strategy: "native-raster-tiles", code: "selected", severity: "info" }),
    );
    expect(map.sources.size).toBe(1);
    expect(map.layers.size).toBe(1);

    map.emit("render");
    await mounted.ready;
    expect(ready).toBe(true);

    const disposal = mounted.dispose();
    expect(mounted.dispose()).toBe(disposal);
    await disposal;
    expect(mounted.raw("maplibre")).toBeUndefined();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(map.removeCount).toBe(0);

    await kernel.dispose();
  });

  it("preserves same-ID replacements when disposing a borrowed native mount", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/native/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
    const map = new FakeMap();
    try {
      const mounted = await connection.mount(map, {
        renderer: maplibreRenderer({}),
        rendererOptions: { sourceId: "imagery-source", layerId: "imagery-layer" },
      });
      map.emit("render");
      await mounted.ready;
      const source = { type: "raster" };
      const layer = { id: "imagery-layer", source: "imagery-source" };
      expect(map.sources.has("imagery-source")).toBe(true);
      expect(map.layers.has(layer.id)).toBe(true);
      map.sources.set("imagery-source", source);
      map.layers.set(layer.id, layer);
      await mounted.dispose();
      expect(map.sources.get("imagery-source")).toBe(source);
      expect(map.layers.get(layer.id)).toBe(layer);
      expect(map.removeCount).toBe(0);
    } finally {
      await kernel.dispose();
    }
  });

  it("reports a blocked source removal when a replacement layer still uses it", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/native/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const { source } = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    class DependentLayerMap extends FakeMap {
      override removeSource(id: string): void {
        if ([...this.layers.values()].some((layer) => (layer as { source?: string }).source === id)) return;
        super.removeSource(id);
      }
    }
    const map = new DependentLayerMap();
    const sourceId = "imagery-source";
    const layerId = "imagery-layer";
    const mounted = await maplibreRenderer({}).mount(map, {
      source,
      ownership: "borrowed",
      signal: new AbortController().signal,
      queryIntent: "default",
      execution: {},
      planQuery: async () => {
        throw new Error("Unexpected query plan");
      },
      rendererOptions: { sourceId, layerId },
    });
    map.emit("render");
    await mounted.ready;
    const original = map.sources.get(sourceId);
    const replacement = { id: layerId, source: sourceId, type: "raster" };
    map.layers.set(layerId, replacement);
    await expect(mounted.dispose()).rejects.toThrow('MapLibre did not remove source "imagery-source".');
    expect(map.layers.get(layerId)).toBe(replacement);
    expect(map.sources.get(sourceId)).toBe(original);
  });

  it("rejects native readiness when a host replaces its source between add calls", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/native/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
    const replacement = { type: "raster" };
    class ReplacingMap extends FakeMap {
      override addLayer(layer: unknown): void {
        this.sources.set("imagery-source", replacement);
        super.addLayer(layer);
      }
    }
    const map = new ReplacingMap();
    try {
      const mounted = await connection.mount(map, {
        renderer: maplibreRenderer({}),
        rendererOptions: { sourceId: "imagery-source", layerId: "imagery-layer" },
      });
      map.emit("render");
      await expect(mounted.ready).rejects.toThrow('Mounted source "imagery-source" changed before rendering.');
      expect(map.sources.get("imagery-source")).toBe(replacement);
      expect(map.layers.size).toBe(0);
    } finally {
      await kernel.dispose();
    }
  });

  it.each(["borrowed MapLibre", "owned MapLibre", "structural host"])(
    "uses the correct style boundary for %s",
    async (kind) => {
      const descriptor: SourceDescriptor = {
        id: "imagery",
        protocol: "maplibre-raster",
        locator: { url: "https://tiles.example.test/reloading/{z}/{x}/{y}.png" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
      };
      const data = fixture<Record<string, unknown>>(
        descriptor,
        vi.fn(async () => emptyResult<Record<string, unknown>>()),
      );
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
      const style = new FakeMap().getStyle();
      const snapshot = vi.fn<() => unknown>(() => style);
      const loadingError: unknown = runInNewContext('new Error("Style is not done loading.")');
      const checkLoaded = vi.fn<() => void>(() => {
        throw loadingError;
      });
      let created: StyleBoundaryMap | undefined;
      class StyleBoundaryMap extends FakeMap {
        readonly style =
          kind === "structural host" ? { map: this, serialize: snapshot } : { map: this, _checkLoaded: checkLoaded };

        constructor() {
          super();
          this.fullyLoaded = false;
          this.styleLoaded = false;
          created = this;
        }

        override getStyle(): unknown {
          return snapshot();
        }

        getCanvasContainer(): undefined {
          return undefined;
        }

        isSourceLoaded(): boolean {
          return false;
        }
      }
      const renderer = maplibreRenderer({ Map: StyleBoundaryMap });
      const mounting = connection.mount(kind === "owned MapLibre" ? "#map" : new StyleBoundaryMap(), { renderer });
      void mounting.catch(() => {});
      await vi.waitFor(() => expect(created?.listeners.get("style.load")?.size).toBe(1));
      const map = created!;
      expect(map.calls).toEqual([]);

      map.emit("data");
      await vi.waitFor(() => expect(map.listeners.get("style.load")?.size).toBe(1));
      expect(map.calls).toEqual([]);

      snapshot.mockReturnValue(undefined);
      checkLoaded.mockImplementation(() => {});
      map.styleLoaded = kind === "structural host";
      map.emit("style.load");
      const mounted = await mounting;
      expect(map.calls).toContain("addSource:honua-imagery");

      map.emit("render");
      await mounted.ready;
      await kernel.dispose();
    },
  );

  it("closes the borrowed style-ready check-to-subscribe race", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/borrowed-race/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const map = new ReadinessRaceMap("style.load");

    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    expect(map.calls).toContain("addSource:honua-imagery");
    map.emit("render");
    await mounted.ready;
    await kernel.dispose();
  });

  it("does not register later readiness events after a synchronous host settles", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/synchronous-ready/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const map = new SynchronousReadyMap();

    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    expect(map.listeners.get("data")?.size ?? 0).toBe(0);
    map.emit("render");
    await mounted.ready;
    await kernel.dispose();
  });

  it("closes the owned initial-load check-to-subscribe race", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/owned-race/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const created: OwnedReadinessRaceMap[] = [];
    class OwnedReadinessRaceMap extends ReadinessRaceMap {
      constructor(readonly options: Readonly<Record<string, unknown>>) {
        super("load");
        created.push(this);
      }
    }

    const mounted = await connection.mount("#map", {
      renderer: maplibreRenderer({ Map: OwnedReadinessRaceMap }),
      style: "auto",
    });
    const map = created[0]!;
    expect(map.calls).toContain("addSource:honua-imagery");
    map.emit("render");
    await mounted.ready;
    await kernel.dispose();
    expect(map.removeCount).toBe(1);
  });

  it("creates and owns a map for a selector target, then cascades cleanup from the connection", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/owned/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const created: FakeMap[] = [];
    class InjectedMap extends FakeMap {
      constructor(readonly options: Readonly<Record<string, unknown>>) {
        super();
        created.push(this);
      }
    }

    const mounted = await connection.mount("#map", {
      renderer: maplibreRenderer({ Map: InjectedMap }),
      style: "auto",
    });
    const map = created[0]!;
    expect((map as InjectedMap).options).toMatchObject({ container: "#map", style: { version: 8 } });
    map.emit("render");
    await mounted.ready;

    await connection.dispose();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(map.removeCount).toBe(1);
    await expect(mounted.dispose()).resolves.toBeUndefined();
    await kernel.dispose();
  });

  it("lazily plans and executes one bounded feature query, then refreshes through the same handle", async () => {
    interface Incident {
      readonly id: number;
      readonly status: string;
    }
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
      schema: {
        primaryKey: "id",
        fields: [
          { name: "id", type: "esriFieldTypeInteger" },
          { name: "status", type: "esriFieldTypeString" },
        ],
      },
    };
    let status = "open";
    let releaseQuery!: () => void;
    const queryGate = new Promise<void>((resolve) => {
      releaseQuery = resolve;
    });
    const query = vi.fn(async (request?: Query<Incident>) => {
      expect(request?.pagination?.limit).toBe(10_000);
      expect(request?.includeGeometry).toBe(true);
      if (status === "closed") await queryGate;
      return {
        features: [
          {
            attributes: { id: 1, status },
            geometry: { type: "Point", coordinates: [-157.8, 21.3] },
          },
        ],
        exceededTransferLimit: false,
      } satisfies Result<Incident>;
    });
    const data = fixture<Incident>(descriptor, query);
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect<Incident>(descriptor.locator.url, { protocol: "ogc-features" });
    const isSourceLoaded = vi.fn<() => boolean | void>(() => undefined);
    const map = new RemoveAfterCallbackMap();
    Object.assign(map, { isSourceLoaded, style: { map, _checkLoaded: () => undefined } });

    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    expect(query).toHaveBeenCalledOnce();
    expect(mounted.diagnostics).toContainEqual(
      expect.objectContaining({ strategy: "geojson-query", code: "selected", severity: "info" }),
    );
    const reportedReady = vi.fn();
    void mounted.ready.then(reportedReady);
    map.once("render", () => isSourceLoaded.mockReturnValue(true));
    map.emit("render");
    await vi.waitFor(() => expect(isSourceLoaded).toHaveBeenCalledWith("honua-incidents"));
    expect(map.listeners.get("render")?.size).toBe(1);
    await Promise.resolve();
    expect(reportedReady).not.toHaveBeenCalled();
    map.emit("render");
    await mounted.ready;

    status = "closed";
    const refreshed = mounted.refresh();
    const reportedRefresh = vi.fn();
    void refreshed.then(reportedRefresh);
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(map.listeners.get("render")?.size ?? 0).toBe(0);
    map.emit("render");
    expect(reportedRefresh).not.toHaveBeenCalled();

    isSourceLoaded.mockReset().mockReturnValue(false);
    releaseQuery();
    const refreshedPayload = { data: { features: [{ properties: { id: 1, status: "closed" } }] } };
    await vi.waitFor(() => expect(map.getSource("honua-incidents")).toMatchObject(refreshedPayload));
    map.emit("render");
    await vi.waitFor(() => expect(isSourceLoaded).toHaveBeenCalledWith("honua-incidents"));
    expect(map.listeners.get("render")?.size).toBe(1);
    await Promise.resolve();
    expect(reportedRefresh).not.toHaveBeenCalled();
    map.once("render", () => isSourceLoaded.mockReturnValue(true));
    map.emit("render");
    map.emit("render");
    await refreshed;
    expect(query).toHaveBeenCalledTimes(2);

    const repaint = vi.spyOn(map, "triggerRepaint").mockImplementationOnce(() => {
      throw new Error("Repaint failed");
    });
    await expect(mounted.refresh()).rejects.toThrow("Repaint failed");
    expect(map.listeners.get("render")?.size ?? 0).toBe(0);
    repaint.mockRestore();

    const finalRefresh = mounted.refresh();
    const rejectedRefresh = expect(finalRefresh).rejects.toThrow('Mounted source "honua-incidents" changed');
    await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
    const replacement = {};
    map.sources.set("honua-incidents", replacement);
    map.emit("render");
    await rejectedRefresh;

    await kernel.dispose();
    expect(map.getSource("honua-incidents")).toBe(replacement);
    expect(map.layers.size).toBe(0);
    expect(map.removeCount).toBe(0);
  });

  it.each([undefined, () => true])("accepts fresh source facades with readiness probe %s", async (isSourceLoaded) => {
    const descriptor: SourceDescriptor = {
      id: "facades",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "facades" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    let reading = 1;
    const query = vi.fn(
      async () =>
        ({
          features: [{ attributes: { reading }, geometry: { type: "Point", coordinates: [0, 0] } }],
          exceededTransferLimit: false,
        }) satisfies Result<Record<string, unknown>>,
    );
    const data = fixture(descriptor, query);
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
    const map = new FakeMap();
    Object.assign(map, { isSourceLoaded, style: { map, _checkLoaded: () => undefined } });
    const facade = (handle: unknown) => (handle ? { ...(handle as object) } : null);
    vi.spyOn(map, "getSource").mockImplementation((id) => facade(map.sources.get(id)));
    vi.spyOn(map, "getLayer").mockImplementation((id) => facade(map.layers.get(id)));
    try {
      const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
      map.emit("render");
      await mounted.ready;
      reading = 2;
      const refresh = mounted.refresh();
      // Keep the original rejection observed while waiting for a frame subscription.
      void refresh.catch(() => undefined);
      await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
      map.emit("render");
      await refresh;
      expect(query).toHaveBeenCalledTimes(2);
      expect(map.sources.get("honua-facades")).toMatchObject({
        data: { features: [{ properties: { reading: 2 } }] },
      });
    } finally {
      await kernel.dispose();
    }
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });

  it("does not write a query response to a replacement source or remove a replacement layer", async () => {
    const descriptor: SourceDescriptor = {
      id: "replaced",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "replaced" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const result = emptyResult<Record<string, unknown>>();
    let finishQuery!: (value: typeof result) => void;
    const response = new Promise<typeof result>((resolve) => {
      finishQuery = resolve;
    });
    const query = vi
      .fn(async () => result)
      .mockImplementationOnce(async () => result)
      .mockImplementationOnce(() => response);
    const data = fixture(descriptor, query);
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
    const map = new FakeMap();
    Object.assign(map, { isSourceLoaded: () => true, style: { map: new FakeMap(), _checkLoaded: () => undefined } });
    const replacement = { setData: vi.fn() };
    const sourceId = "honua-replaced";
    const replacementLayer = { id: `${sourceId}-features-point`, source: sourceId };
    try {
      const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
      map.emit("render");
      await mounted.ready;
      const refresh = mounted.refresh();
      let refreshSettled = false;
      void refresh.then(
        () => {
          refreshSettled = true;
        },
        () => {
          refreshSettled = true;
        },
      );
      await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2));
      expect(map.layers.has(replacementLayer.id)).toBe(true);
      map.sources.set(sourceId, replacement);
      map.layers.set(replacementLayer.id, replacementLayer);
      finishQuery(result);
      await vi.waitFor(() => expect(refreshSettled || map.listeners.get("render")?.size === 1).toBe(true));
      map.emit("render");
      await expect(refresh).rejects.toThrow(/Mounted source "honua-replaced"/);
      expect(replacement.setData).not.toHaveBeenCalled();
    } finally {
      finishQuery(result);
      await kernel.dispose();
    }
    expect(map.getSource(sourceId)).toBe(replacement);
    expect([...map.layers.values()]).toEqual([replacementLayer]);
  });

  it.each(["direct", "forwarded", "forwarded with an early event", "forwarded data events", "missing layer anchor"])(
    "mounts GeoJSON after a style reload on a %s host",
    async (kind) => {
      const descriptor: SourceDescriptor = {
        id: "reloading",
        protocol: "ogc-features",
        locator: { url: "https://features.example.test/ogc", collectionId: "reloading" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
      };
      class StyleReloadMap extends FakeMap {
        override addLayer(layer: unknown, beforeId?: string): void {
          if (beforeId && !this.layers.has(beforeId)) return;
          super.addLayer(layer);
        }
      }
      const map = new StyleReloadMap();
      const losesAnchor = kind === "missing layer anchor";
      if (losesAnchor) map.layers.set("labels", { id: "labels" });
      let mutationReady = true;
      const checkLoaded = () => {
        if (!mutationReady) throw new Error("Style is not done loading.");
      };
      Object.assign(map, { style: { map: kind === "direct" ? map : new FakeMap(), _checkLoaded: checkLoaded } });
      const addSource = map.addSource.bind(map);
      vi.spyOn(map, "addSource").mockImplementation((id, spec) => {
        checkLoaded();
        addSource(id, spec);
      });
      const earlyEvent = kind === "forwarded with an early event";
      const styleEvent = kind === "forwarded data events" ? "data" : "style.load";
      if (earlyEvent) {
        const once = map.once.bind(map);
        vi.spyOn(map, "once").mockImplementation((event, listener) => {
          if (event === "style.load" && !mutationReady) {
            mutationReady = true;
            map.emit(event);
          }
          once(event, listener);
        });
      }
      const result = emptyResult<Record<string, unknown>>();
      const query = vi
        .fn(async () => result)
        .mockImplementationOnce(async () => {
          map.styleLoaded = false;
          mutationReady = false;
          return result;
        });
      const data = fixture(descriptor, query);
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
      const mounting = connection.mount(map, {
        renderer: maplibreRenderer({}),
        ...(losesAnchor ? { rendererOptions: { beforeId: "labels" } } : {}),
      });
      let mountingFailed = false;
      void mounting.catch(() => {
        mountingFailed = true;
      });
      try {
        if (earlyEvent) {
          await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
        } else {
          await vi.waitFor(() => expect(mountingFailed || map.listeners.get(styleEvent)?.size === 1).toBe(true));
          expect(mountingFailed).toBe(false);
          expect(map.sources.size).toBe(0);
          mutationReady = true;
          if (losesAnchor) map.layers.delete("labels");
          map.emit(styleEvent);
        }
        if (losesAnchor) {
          await expect(mounting).rejects.toThrow("Failed to mount source");
          expect(map.sources.size).toBe(0);
          expect(map.layers.size).toBe(0);
          return;
        }
        const mounted = await mounting;
        map.emit("render");
        await mounted.ready;
        expect(map.sources.size).toBe(1);
        expect(query).toHaveBeenCalledOnce();
      } finally {
        await kernel.dispose();
      }
    },
  );

  it.each(["throws", "returns"])(
    "preserves a layer added by the host between SDK mutations when addLayer %s",
    async (duplicate) => {
      const descriptor: SourceDescriptor = {
        id: "stations",
        protocol: "ogc-features",
        locator: { url: "https://features.example.test/ogc", collectionId: "stations" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
      };
      const data = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(descriptor.locator.url, { protocol: descriptor.protocol });
      const callerLayer = { id: "stations-layer", type: "background" };
      class InterleavedMap extends FakeMap {
        override addSource(id: string, specification: unknown): void {
          super.addSource(id, specification);
          this.layers.set(callerLayer.id, callerLayer);
        }

        override addLayer(layer: unknown): void {
          if (this.layers.has(callerLayer.id)) {
            if (duplicate === "throws") throw new Error("Layer already exists");
            return;
          }
          super.addLayer(layer);
        }
      }
      const map = new InterleavedMap();
      try {
        await expect(
          connection.mount(map, {
            renderer: maplibreRenderer({}),
            rendererOptions: { sourceId: "stations-source", layerId: callerLayer.id, geometry: "point" },
          }),
        ).rejects.toThrow("Failed to mount source");
        expect(map.sources.size).toBe(0);
        expect(map.layers.get(callerLayer.id)).toBe(callerLayer);
      } finally {
        await kernel.dispose();
      }
    },
  );

  it("does not wait for host-wide loading to finish after a structural GeoJSON query", async () => {
    const descriptor: SourceDescriptor = {
      id: "stations",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "stations" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const map = new FakeMap();
    Object.assign(map, { isStyleLoaded: undefined });
    const { source } = fixture(descriptor, async () => {
      map.fullyLoaded = false;
      return emptyResult<Record<string, unknown>>();
    });
    const controller = new AbortController();
    const mounting = maplibreRenderer({}).mount(map, {
      source,
      ownership: "borrowed",
      signal: controller.signal,
      queryIntent: "default",
      execution: {},
      planQuery: async () =>
        explainQuery({
          descriptor,
          query: { pagination: { limit: 100 } },
        }),
    });
    void mounting.catch(() => undefined);
    try {
      await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
      const mounted = await mounting;
      map.emit("render");
      await mounted.ready;
      expect(map.fullyLoaded).toBe(false);
      await mounted.dispose();
    } finally {
      controller.abort();
    }
  });

  it("rejects readiness and removes borrowed artifacts when frame unsubscription throws", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const { source } = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    const map = new FakeMap();
    const error = new Error("Frame unsubscription failed");
    const off = map.off.bind(map);
    vi.spyOn(map, "off").mockImplementation((event, listener) => {
      off(event, listener);
      if (event === "render") throw error;
    });
    const mounted = await maplibreRenderer({}).mount(map, {
      source,
      ownership: "borrowed",
      signal: new AbortController().signal,
      queryIntent: "default",
      execution: {},
      planQuery: async () => {
        throw new Error("Unexpected query plan");
      },
    });
    try {
      const rejected = vi.fn();
      void mounted.ready.catch(rejected);
      map.emit("render");
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith(error));
      expect(map.sources.size).toBe(0);
      expect(map.layers.size).toBe(0);
    } finally {
      await mounted.dispose();
    }
  });

  it.each(["setup", "teardown"])("removes borrowed artifacts when overlay %s fails", async (phase) => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const { source } = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    const map = new FakeMap();
    const error = new Error(`Overlay ${phase} failed`);
    Object.assign(map, { on: vi.fn() });
    if (phase === "setup") {
      Object.assign(map, {
        getContainer: () => {
          throw error;
        },
      });
    } else {
      const off = map.off.bind(map);
      vi.spyOn(map, "off").mockImplementation((event, listener) => {
        if (event === "click") throw error;
        off(event, listener);
      });
    }
    const mounting = maplibreRenderer({}).mount(map, {
      source,
      ownership: "borrowed",
      signal: new AbortController().signal,
      queryIntent: "default",
      execution: {},
      planQuery: async () => {
        throw new Error("Unexpected query plan");
      },
      rendererOptions: { popup: () => null },
    });
    if (phase === "setup") {
      await expect(mounting).rejects.toThrow(error.message);
    } else {
      const mounted = await mounting;
      map.emit("render");
      await mounted.ready;
      await expect(mounted.dispose()).rejects.toThrow(error.message);
    }
    expect(map.layers.size).toBe(0);
    expect(map.sources.size).toBe(0);
    expect(map.removeCount).toBe(0);
  });

  it.each(["mount", "refresh"])("settles a direct renderer's pending %s frame on disposal", async (phase) => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const { source } = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
    const map = new FakeMap();
    const controller = new AbortController();
    const direct = await maplibreRenderer({}).mount(map, {
      source,
      ownership: "borrowed",
      signal: controller.signal,
      queryIntent: "default",
      execution: {},
      planQuery: async () => {
        throw new Error("Unexpected query plan");
      },
    });
    try {
      if (phase === "refresh") {
        map.emit("render");
        await direct.ready;
      }
      const pending = phase === "mount" ? direct.ready : direct.refresh();
      const outcome = vi.fn();
      void pending.then(outcome, outcome);
      await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
      await direct.dispose();
      await vi.waitFor(() => expect(outcome).toHaveBeenCalledWith(expect.any(Error)));
      expect(map.listeners.get("render")?.size ?? 0).toBe(0);
      expect(map.sources.size).toBe(0);
      expect(map.layers.size).toBe(0);
    } finally {
      controller.abort();
      await direct.dispose();
    }
  });

  it("mounts an accepted plan against its bound source on an otherwise ambiguous connection", async () => {
    interface Road {
      readonly id: number;
    }
    const endpoint = "https://features.example.test/ogc";
    const incidentsQuery = vi.fn(async () => emptyResult<Road>());
    const roadsQuery = vi.fn(async () => emptyResult<Road>());
    const connectionFixture = multiFixture<Road>([
      {
        descriptor: {
          id: "incidents",
          protocol: "ogc-features",
          locator: { url: endpoint, collectionId: "incidents" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
        },
        query: incidentsQuery,
      },
      {
        descriptor: {
          id: "roads",
          protocol: "ogc-features",
          locator: { url: endpoint, collectionId: "roads" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
        },
        query: roadsQuery,
      },
    ]);
    const kernel = createHonuaKernel({ connectDelegate: async () => connectionFixture });
    const connection = await kernel.connect<Road>(endpoint, { protocol: "ogc-features" });
    const plan = await connection.explain({ pagination: { limit: 25 } }, { sourceId: "roads" });
    const map = new FakeMap();

    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}), query: plan });
    map.emit("render");
    await mounted.ready;

    expect(roadsQuery).toHaveBeenCalledOnce();
    expect(incidentsQuery).not.toHaveBeenCalled();
    await kernel.dispose();
  });

  it("rejects an accepted plan when an explicit mount source selects a foreign binding", async () => {
    interface Road {
      readonly id: number;
    }
    const endpoint = "https://features.example.test/ogc";
    const incidentsQuery = vi.fn(async () => emptyResult<Road>());
    const roadsQuery = vi.fn(async () => emptyResult<Road>());
    const connectionFixture = multiFixture<Road>([
      {
        descriptor: {
          id: "incidents",
          protocol: "ogc-features",
          locator: { url: endpoint, collectionId: "incidents" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
        },
        query: incidentsQuery,
      },
      {
        descriptor: {
          id: "roads",
          protocol: "ogc-features",
          locator: { url: endpoint, collectionId: "roads" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
        },
        query: roadsQuery,
      },
    ]);
    const kernel = createHonuaKernel({ connectDelegate: async () => connectionFixture });
    const connection = await kernel.connect<Road>(endpoint, { protocol: "ogc-features" });
    const plan = await connection.explain({ pagination: { limit: 25 } }, { sourceId: "roads" });
    const map = new FakeMap();

    await expect(
      connection.mount(map, {
        renderer: maplibreRenderer({}),
        sourceId: "incidents",
        query: plan,
      }),
    ).rejects.toMatchObject({ reason: "foreign-plan", failureReason: "source-identity-changed" });
    expect(map.calls).toEqual([]);
    expect(roadsQuery).not.toHaveBeenCalled();
    expect(incidentsQuery).not.toHaveBeenCalled();
    await kernel.dispose();
  });

  it("uses one lifecycle for vector tiles, vector/raster PMTiles, and raster tiles", async () => {
    const scenarios: readonly {
      readonly descriptor: SourceDescriptor;
      readonly rendererOptions: MapLibreRendererOptions;
      readonly strategy: string;
    }[] = [
      {
        descriptor: {
          id: "roads",
          protocol: "maplibre-vector",
          locator: { url: "https://tiles.example.test/roads/{z}/{x}/{y}.pbf" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-vector"],
        },
        rendererOptions: { sourceLayer: "roads" },
        strategy: "vector-tiles",
      },
      {
        descriptor: {
          id: "basemap",
          protocol: "pmtiles",
          locator: { url: "https://tiles.example.test/basemap.pmtiles" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES.pmtiles,
        },
        rendererOptions: { pmtilesType: "vector", sourceLayer: "land" },
        strategy: "pmtiles-vector",
      },
      {
        descriptor: {
          id: "imagery-archive",
          protocol: "pmtiles",
          locator: { url: "https://tiles.example.test/imagery.pmtiles" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES.pmtiles,
        },
        rendererOptions: { pmtilesType: "raster" },
        strategy: "pmtiles-raster",
      },
      {
        descriptor: {
          id: "imagery",
          protocol: "maplibre-raster",
          locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
        },
        rendererOptions: {},
        strategy: "native-raster-tiles",
      },
    ];

    for (const scenario of scenarios) {
      resetPmtilesProtocol();
      const query = vi.fn(async () => emptyResult<Record<string, unknown>>());
      const data = fixture(scenario.descriptor, query);
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(scenario.descriptor.locator.url, {
        protocol: scenario.descriptor.protocol,
      });
      const map = new FakeMap();
      const addProtocol = vi.fn();
      const removeProtocol = vi.fn();
      const mounted = await connection.mount(map, {
        renderer: maplibreRenderer(
          { addProtocol, removeProtocol },
          {
            pmtiles: {
              Protocol: class {
                readonly tile = () => undefined;
              },
            },
          },
        ),
        rendererOptions: scenario.rendererOptions,
      });
      map.emit("render");
      await mounted.ready;

      expect(mounted.diagnostics).toContainEqual(
        expect.objectContaining({ strategy: scenario.strategy, code: "selected", severity: "info" }),
      );
      expect(query).not.toHaveBeenCalled();
      await mounted.dispose();
      expect(map.sources.size).toBe(0);
      expect(map.layers.size).toBe(0);
      expect(map.removeCount).toBe(0);
      await kernel.dispose();
      resetPmtilesProtocol();
    }
  });

  it("fails closed instead of ignoring explicit query intent on native strategies", async () => {
    const scenarios: readonly {
      readonly descriptor: SourceDescriptor;
      readonly rendererOptions: MapLibreRendererOptions;
    }[] = [
      {
        descriptor: {
          id: "roads",
          protocol: "maplibre-vector",
          locator: { url: "https://tiles.example.test/roads/{z}/{x}/{y}.pbf" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-vector"],
        },
        rendererOptions: { sourceLayer: "roads" },
      },
      {
        descriptor: {
          id: "basemap",
          protocol: "pmtiles",
          locator: { url: "https://tiles.example.test/basemap.pmtiles" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES.pmtiles,
        },
        rendererOptions: { pmtilesType: "vector", sourceLayer: "land" },
      },
      {
        descriptor: {
          id: "imagery",
          protocol: "maplibre-raster",
          locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
        },
        rendererOptions: {},
      },
    ];

    for (const scenario of scenarios) {
      resetPmtilesProtocol();
      const query = vi.fn(async () => emptyResult<Record<string, unknown>>());
      const data = fixture(scenario.descriptor, query);
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(scenario.descriptor.locator.url, {
        protocol: scenario.descriptor.protocol,
      });
      const map = new FakeMap();
      const addProtocol = vi.fn();

      await expect(
        connection.mount(map, {
          renderer: maplibreRenderer(
            { addProtocol },
            {
              pmtiles: {
                Protocol: class {
                  readonly tile = () => undefined;
                },
              },
            },
          ),
          rendererOptions: scenario.rendererOptions,
          query: { where: "status = 'open'" },
        }),
      ).rejects.toMatchObject({ reason: "no-eligible-strategy" });
      expect(map.calls).toEqual([]);
      expect(addProtocol).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
      await kernel.dispose();
    }
  });

  it("rejects fabricated feature plans before native vector, PMTiles, or raster mutation", async () => {
    const scenarios: readonly {
      readonly descriptor: SourceDescriptor;
      readonly rendererOptions: MapLibreRendererOptions;
    }[] = [
      {
        descriptor: {
          id: "roads",
          protocol: "maplibre-vector",
          locator: { url: "https://tiles.example.test/roads.json" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-vector"],
        },
        rendererOptions: { sourceLayer: "roads" },
      },
      {
        descriptor: {
          id: "basemap",
          protocol: "pmtiles",
          locator: { url: "https://tiles.example.test/basemap.pmtiles" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES.pmtiles,
        },
        rendererOptions: { pmtilesType: "vector", sourceLayer: "land" },
      },
      {
        descriptor: {
          id: "imagery",
          protocol: "maplibre-raster",
          locator: { url: "https://tiles.example.test/imagery.png" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
        },
        rendererOptions: {},
      },
    ];

    for (const scenario of scenarios) {
      resetPmtilesProtocol();
      const query = vi.fn(async () => emptyResult<Record<string, unknown>>());
      const data = fixture(scenario.descriptor, query);
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(scenario.descriptor.locator.url, {
        protocol: scenario.descriptor.protocol,
      });
      const map = new FakeMap();
      const addProtocol = vi.fn();
      const plan = fabricatedFeaturePlanBoundToNativeFixture(scenario.descriptor);

      await expect(
        connection.mount(map, {
          renderer: maplibreRenderer(
            { addProtocol },
            {
              pmtiles: {
                Protocol: class {
                  readonly tile = () => undefined;
                },
              },
            },
          ),
          rendererOptions: scenario.rendererOptions,
          query: plan,
        }),
      ).rejects.toMatchObject({ reason: "invalid-plan" });
      expect(map.calls).toEqual([]);
      expect(addProtocol).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
      await kernel.dispose();
    }
  });

  it("rolls back a partial borrowed-map mutation without removing the host", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const map = new FakeMap();
    map.failLayerAfterMutation = true;

    await expect(connection.mount(map, { renderer: maplibreRenderer({}) })).rejects.toMatchObject({
      reason: "map-mutation-failed",
    });
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(map.removeCount).toBe(0);
    await kernel.dispose();
  });

  it("rejects duplicate renderer IDs without disturbing the adopted mount", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const map = new FakeMap();
    const first = await connection.mount(map, { renderer: maplibreRenderer({}) });

    await expect(connection.mount(map, { renderer: maplibreRenderer({}) })).rejects.toMatchObject({
      reason: "source-conflict",
    });
    expect(map.sources.size).toBe(1);
    expect(map.layers.size).toBe(1);
    map.emit("render");
    await first.ready;
    await first.dispose();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    await kernel.dispose();
  });

  it.each(["maplibre-raster", "ogc-features"] as const)(
    "aborts pending %s frame readiness and rolls back",
    async (protocol) => {
      const descriptor: SourceDescriptor = {
        id: "imagery",
        protocol,
        locator:
          protocol === "maplibre-raster"
            ? { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" }
            : { url: "https://features.example.test/ogc", collectionId: "imagery" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES[protocol],
      };
      const data = fixture<Record<string, unknown>>(
        descriptor,
        vi.fn(async () => emptyResult<Record<string, unknown>>()),
      );
      const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
      const connection = await kernel.connect(descriptor.locator.url, { protocol });
      const isSourceLoaded = vi.fn(() => false);
      const map = Object.assign(new FakeMap(), { isSourceLoaded });
      const controller = new AbortController();
      const mounted = await connection.mount(map, {
        renderer: maplibreRenderer({}),
        signal: controller.signal,
      });
      const readiness = expect(mounted.ready).rejects.toBeInstanceOf(Error);

      if (protocol === "ogc-features") {
        map.emit("render");
        await vi.waitFor(() => expect(isSourceLoaded).toHaveBeenCalledWith("honua-imagery"));
      }
      controller.abort();
      await readiness;
      expect(map.sources.size).toBe(0);
      expect(map.layers.size).toBe(0);
      expect(map.removeCount).toBe(0);
      expect(map.listeners.get("render")?.size ?? 0).toBe(0);
      await expect(mounted.dispose()).resolves.toBeUndefined();
      await kernel.dispose();
    },
  );

  it("observes readiness rejection when connection disposal precedes the first frame", async () => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/unobserved-ready/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const unhandled: unknown[] = [];
    const recordUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", recordUnhandled);
    try {
      await connection.mount(new FakeMap(), { renderer: maplibreRenderer({}) });
      await connection.dispose();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", recordUnhandled);
      await kernel.dispose();
    }
  });

  it("rejects a discovery-stale accepted plan before renderer mutation", async () => {
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const first = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const refreshedQuery = vi.fn(async () => emptyResult<Record<string, unknown>>());
    const refreshed = fixture(descriptor, refreshedQuery);
    const refreshedInspection = refreshed.connection.inspection.sources[0]!;
    const refreshedConnection = {
      ...refreshed.connection,
      inspection: {
        ...refreshed.connection.inspection,
        cacheStatus: "refreshed",
        sources: [
          {
            ...refreshedInspection,
            provenance: [
              {
                source: `${descriptor.locator.url}/metadata`,
                retrievedAt: "2026-07-16T01:00:00.000Z",
                validator: '"revision-2"',
              },
            ],
          },
        ],
      },
    } as unknown as HonuaConnection;
    const queue = [first.connection, refreshedConnection];
    const kernel = createHonuaKernel({
      connectDelegate: async () => {
        const next = queue.shift();
        if (next === undefined) throw new Error("fixture queue exhausted");
        return next;
      },
    });
    const connection = await kernel.connect<Record<string, unknown>>(descriptor.locator.url, {
      protocol: "ogc-features",
    });
    const plan = await connection.explain({ pagination: { limit: 25 } });
    await connection.inspect({ refresh: true });
    const map = new FakeMap();

    await expect(connection.mount(map, { renderer: maplibreRenderer({}), query: plan })).rejects.toMatchObject({
      reason: "stale-plan",
      failureReason: "discovery-changed",
    });
    expect(map.calls).toEqual([]);
    expect(refreshedQuery).not.toHaveBeenCalled();
    await kernel.dispose();
  });

  it("continues native cleanup after a renderer failure and preserves the borrowed map", async () => {
    const descriptor: SourceDescriptor = {
      id: "roads",
      protocol: "maplibre-vector",
      locator: { url: "https://tiles.example.test/roads/{z}/{x}/{y}.pbf" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-vector"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-vector" });
    const map = new FakeMap();
    const mounted = await connection.mount(map, {
      renderer: maplibreRenderer({}),
      rendererOptions: { sourceLayer: "roads" },
    });
    map.emit("render");
    await mounted.ready;
    map.failRemoveLayer = true;

    const disposal = mounted.dispose();
    expect(mounted.dispose()).toBe(disposal);
    await expect(disposal).rejects.toThrow("host failure after layer cleanup");
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(map.removeCount).toBe(0);
    await expect(kernel.dispose()).rejects.toBeInstanceOf(AggregateError);
  });

  it.each([
    {
      intent: "style",
      options: { style: "auto" as const },
      message: "MapLibre style is an owned-host construction option",
    },
    {
      intent: "mapOptions",
      options: { rendererOptions: { mapOptions: { zoom: 4 } } },
      message: "MapLibre mapOptions are owned-host construction options",
    },
  ])("rejects borrowed-host $intent intent instead of silently ignoring it", async ({ options, message }) => {
    const descriptor: SourceDescriptor = {
      id: "imagery",
      protocol: "maplibre-raster",
      locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "maplibre-raster" });
    const map = new FakeMap();

    await expect(connection.mount(map, { renderer: maplibreRenderer({}), ...options })).rejects.toThrow(message);
    expect(map.calls).toEqual([]);
    await kernel.dispose();
  });

  it("rolls back a renderer session when first-frame readiness rejects", async () => {
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "ogc-features" });
    let rejectReady!: (reason: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      rejectReady = reject;
    });
    const dispose = vi.fn(async () => undefined);
    const adapter = {
      kind: "test.renderer" as const,
      environments: ["browser" as const],
      peer: Object.freeze({}),
      defaultOwnership: () => "borrowed" as const,
      async mount() {
        return {
          raw: Object.freeze({ fixture: true }),
          ready,
          diagnostics: [],
          refresh: async () => undefined,
          dispose,
        };
      },
    } satisfies RendererAdapter<"test.renderer", Readonly<{ fixture: true }>>;

    const mounted = await connection.mount({}, { renderer: adapter });
    const rejected = expect(mounted.ready).rejects.toThrow("first frame failed");
    rejectReady(new Error("first frame failed"));

    await rejected;
    expect(dispose).toHaveBeenCalledOnce();
    await expect(mounted.dispose()).resolves.toBeUndefined();
    await connection.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    await kernel.dispose();
  });

  it("invalidates a renderer-retained plan callback when its mount lifecycle ends", async () => {
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "ogc-features" });
    let retainedPlanQuery: RendererMountRequest["planQuery"] | undefined;
    const adapter = {
      kind: "test.retained-planner" as const,
      environments: ["browser" as const],
      peer: Object.freeze({}),
      defaultOwnership: () => "borrowed" as const,
      async mount<T>(_target: string | object, request: RendererMountRequest<T>) {
        retainedPlanQuery = request.planQuery;
        return {
          raw: Object.freeze({ fixture: true }),
          ready: Promise.resolve(),
          diagnostics: [],
          refresh: async () => undefined,
          dispose: async () => undefined,
        };
      },
    } satisfies RendererAdapter<"test.retained-planner", Readonly<{ fixture: true }>>;

    const mounted = await connection.mount({}, { renderer: adapter });
    const planQuery = retainedPlanQuery;
    expect(planQuery).toBeTypeOf("function");
    await expect(planQuery?.()).resolves.toMatchObject({ version: "1.0" });

    await mounted.dispose();
    const rejected = planQuery?.();
    expect(rejected).toBeInstanceOf(Promise);
    await expect(rejected).rejects.toMatchObject({ name: "HonuaAbortError" });
    await kernel.dispose();
  });

  it("does not deadlock when renderer cleanup synchronously acknowledges connection disposal", async () => {
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "ogc-features" });
    let cleanupAcknowledgement: Promise<void> | undefined;
    const dispose = vi.fn(async () => {
      cleanupAcknowledgement = connection.dispose();
      await cleanupAcknowledgement;
    });
    const adapter = {
      kind: "test.reentrant-cleanup" as const,
      environments: ["browser" as const],
      peer: Object.freeze({}),
      defaultOwnership: () => "borrowed" as const,
      async mount() {
        return {
          raw: Object.freeze({ fixture: true }),
          ready: Promise.resolve(),
          diagnostics: [],
          refresh: async () => undefined,
          dispose,
        };
      },
    } satisfies RendererAdapter<"test.reentrant-cleanup", Readonly<{ fixture: true }>>;
    await connection.mount({}, { renderer: adapter });

    const ownerDisposal = connection.dispose();
    await ownerDisposal;

    expect(cleanupAcknowledgement).toBeDefined();
    expect(cleanupAcknowledgement).not.toBe(ownerDisposal);
    await expect(cleanupAcknowledgement).resolves.toBeUndefined();
    expect(dispose).toHaveBeenCalledOnce();
    await kernel.dispose();
  });

  it("disposes a returned renderer candidate when session validation rejects it", async () => {
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, { protocol: "ogc-features" });
    const dispose = vi.fn(async () => undefined);
    const adapter = {
      kind: "test.invalid-session" as const,
      environments: ["browser" as const],
      peer: Object.freeze({}),
      defaultOwnership: () => "borrowed" as const,
      async mount() {
        return {
          raw: Object.freeze({ fixture: true }),
          diagnostics: [],
          refresh: async () => undefined,
          dispose,
        } as never;
      },
    } satisfies RendererAdapter<"test.invalid-session", Readonly<{ fixture: true }>>;

    await expect(connection.mount({}, { renderer: adapter })).rejects.toThrow(
      "Renderer session ready must be a promise.",
    );
    expect(dispose).toHaveBeenCalledOnce();
    await kernel.dispose();
  });

  it("redacts credential-bearing default-ownership failures before invoking the renderer", async () => {
    const secret = "MOUNT-ADAPTER-SECRET";
    const descriptor: SourceDescriptor = {
      id: "incidents",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    };
    const data = fixture<Record<string, unknown>>(
      descriptor,
      vi.fn(async () => emptyResult<Record<string, unknown>>()),
    );
    const kernel = createHonuaKernel({ connectDelegate: async () => data.connection });
    const connection = await kernel.connect(descriptor.locator.url, {
      protocol: "ogc-features",
      authorizationScopeFingerprint: "tenant:mount-test",
      clientOptions: { apiKey: secret },
    });
    const mount = vi.fn(async () => {
      throw new Error("renderer mount must not run");
    });
    const adapter = {
      kind: "test.throwing-ownership" as const,
      environments: ["browser" as const],
      peer: Object.freeze({}),
      defaultOwnership: () => {
        throw new Error(`ownership exposed ${secret}`);
      },
      mount,
    } satisfies RendererAdapter<"test.throwing-ownership", Readonly<{ fixture: true }>>;

    const failure = await connection.mount({}, { renderer: adapter }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(`${(failure as Error).message} ${JSON.stringify(failure)}`).not.toContain(secret);
    expect(mount).not.toHaveBeenCalled();
    await kernel.dispose();
  });
});
