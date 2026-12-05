import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_DEFAULT_CAPABILITIES, type SourceDescriptor } from "../src/contract/types.js";
import { createHonuaKernel } from "../src/kernel/index.js";
import { maplibreRenderer } from "../src/runtime/index.js";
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

async function disposeAfterNativeReplacement() {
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
}

async function reportBlockedSourceRemoval() {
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
}

async function rejectReplacedNativeSource() {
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
}

async function mountAtStyleBoundary(kind: string) {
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
  const { StyleBoundaryMap, currentMap, checkLoaded, snapshot } = styleBoundaryFixture(kind);
  const renderer = maplibreRenderer({ Map: StyleBoundaryMap });
  const mounting = connection.mount(kind === "owned MapLibre" ? "#map" : new StyleBoundaryMap(), { renderer });
  void mounting.catch(() => {});
  await vi.waitFor(() => expect(currentMap()?.listeners.get("style.load")?.size).toBe(1));
  const map = currentMap()!;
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
}

function styleBoundaryFixture(kind: string) {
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
  return { StyleBoundaryMap, currentMap: () => created, checkLoaded, snapshot };
}

async function observeBorrowedStyleRace() {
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
}

async function stopSubscribingAfterSynchronousReadiness() {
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
}

async function observeOwnedStyleRace() {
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
}

describe("connection MapLibre mount", () => {
  it("preserves same-ID replacements when disposing a borrowed native mount", disposeAfterNativeReplacement);
  it("reports a blocked source removal when a replacement layer still uses it", reportBlockedSourceRemoval);
  it("rejects native readiness when a host replaces its source between add calls", rejectReplacedNativeSource);
  it.each(["borrowed MapLibre", "owned MapLibre", "structural host"])(
    "uses the correct style boundary for %s",
    mountAtStyleBoundary,
  );
  it("closes the borrowed style-ready check-to-subscribe race", observeBorrowedStyleRace);
  it(
    "does not register later readiness events after a synchronous host settles",
    stopSubscribingAfterSynchronousReadiness,
  );
  it("closes the owned initial-load check-to-subscribe race", observeOwnedStyleRace);
});
