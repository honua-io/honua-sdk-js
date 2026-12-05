import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_DEFAULT_CAPABILITIES, type SourceDescriptor } from "../src/contract/types.js";
import type { RendererMountRequest } from "../src/kernel/renderer.js";
import { type MapLibreRendererOptions, maplibreRenderer } from "../src/runtime/index.js";
import { FakeMap, connectMountFixture, emptyResult, fixture } from "./helpers/kernel-mount-fixtures.js";

class StyleReloadMap extends FakeMap {
  override addLayer(layer: unknown, beforeId?: string): void {
    if (beforeId && !this.layers.has(beforeId)) return;
    super.addLayer(layer);
  }
}

function styleReloadFixture(kind: string) {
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
  const finishLoading = () => {
    mutationReady = true;
  };
  if (kind === "forwarded with an early event") installEarlyStyleEvent(map, () => mutationReady, finishLoading);

  const result = emptyResult<Record<string, unknown>>();
  const query = vi
    .fn(async () => result)
    .mockImplementationOnce(async () => {
      map.styleLoaded = false;
      mutationReady = false;
      return result;
    });
  return {
    map,
    query,
    finishStyleReload: (mountingFailed: () => boolean) =>
      finishStyleReload(map, kind, { mountingFailed, finishLoading }),
  };
}

function installEarlyStyleEvent(map: FakeMap, styleReady: () => boolean, finishLoading: () => void) {
  const once = map.once.bind(map);
  vi.spyOn(map, "once").mockImplementation((event, listener) => {
    if (event === "style.load" && !styleReady()) {
      finishLoading();
      map.emit(event);
    }
    once(event, listener);
  });
}

async function finishStyleReload(
  map: FakeMap,
  kind: string,
  { mountingFailed, finishLoading }: { mountingFailed: () => boolean; finishLoading: () => void },
) {
  if (kind === "forwarded with an early event") {
    await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
    return;
  }
  const styleEvent = kind === "forwarded data events" ? "data" : "style.load";
  await vi.waitFor(() => expect(mountingFailed() || map.listeners.get(styleEvent)?.size === 1).toBe(true));
  expect(mountingFailed()).toBe(false);
  expect(map.sources.size).toBe(0);
  finishLoading();
  if (kind === "missing layer anchor") map.layers.delete("labels");
  map.emit(styleEvent);
}

async function mountAfterStyleReload(kind: string) {
  const descriptor: SourceDescriptor = {
    id: "reloading",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test/ogc", collectionId: "reloading" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const { map, query, finishStyleReload } = styleReloadFixture(kind);
  const losesAnchor = kind === "missing layer anchor";
  const { connection, kernel } = await connectMountFixture(descriptor, query);
  const mounting = connection.mount(map, {
    renderer: maplibreRenderer({}),
    ...(losesAnchor ? { rendererOptions: { beforeId: "labels" } } : {}),
  });
  let mountingFailed = false;
  void mounting.catch(() => {
    mountingFailed = true;
  });
  try {
    await finishStyleReload(() => mountingFailed);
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
}

async function preserveInterleavedLayer(duplicate: string) {
  const descriptor: SourceDescriptor = {
    id: "stations",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test/ogc", collectionId: "stations" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const { connection, kernel } = await connectMountFixture(descriptor, async () =>
    emptyResult<Record<string, unknown>>(),
  );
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
}

function mountBorrowedRaster(map: FakeMap, signal: AbortSignal, rendererOptions?: MapLibreRendererOptions) {
  return maplibreRenderer({}).mount(map, borrowedRasterRequest(signal, rendererOptions));
}

function borrowedRasterRequest(
  signal: AbortSignal,
  rendererOptions?: MapLibreRendererOptions,
): RendererMountRequest<Record<string, unknown>, MapLibreRendererOptions> {
  const descriptor: SourceDescriptor = {
    id: "imagery",
    protocol: "maplibre-raster",
    locator: { url: "https://tiles.example.test/imagery/{z}/{x}/{y}.png" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["maplibre-raster"],
  };
  const { source } = fixture(descriptor, async () => emptyResult<Record<string, unknown>>());
  return {
    source,
    ownership: "borrowed",
    signal,
    queryIntent: "default",
    execution: {},
    planQuery: async () => {
      throw new Error("Unexpected query plan");
    },
    ...(rendererOptions ? { rendererOptions } : {}),
  };
}

async function mutateNativeSourceBeforeQueuedStyleReload() {
  const map = new FakeMap();
  const addSource = map.addSource.bind(map);
  vi.spyOn(map, "addSource").mockImplementation((id, spec) => {
    if (!map.styleLoaded) throw new Error("Style is not done loading.");
    addSource(id, spec);
  });
  const mounted = await maplibreRenderer({}).mount(map, {
    ...borrowedRasterRequest(new AbortController().signal),
    get queryIntent() {
      queueMicrotask(() => {
        map.styleLoaded = false;
      });
      return "default" as const;
    },
  });
  try {
    expect(map.styleLoaded).toBe(false);
    expect(map.sources.has("honua-imagery")).toBe(true);
    map.emit("render");
    await mounted.ready;
  } finally {
    await mounted.dispose();
  }
}

async function captureRendererOptionsBeforeMount() {
  const map = new FakeMap();
  const readOptions = vi
    .fn<() => MapLibreRendererOptions>(() => {
      throw new Error("Renderer options were read again");
    })
    .mockReturnValueOnce({ sourceId: "captured-source", firstFrameEvent: "idle" });
  const mounted = await maplibreRenderer({}).mount(map, {
    ...borrowedRasterRequest(new AbortController().signal),
    get rendererOptions() {
      return readOptions();
    },
  });
  try {
    expect(readOptions).toHaveBeenCalledOnce();
    expect(map.sources.has("captured-source")).toBe(true);
    map.emit("idle");
    await mounted.ready;
  } finally {
    await mounted.dispose();
  }
  expect(map.sources.size).toBe(0);
  expect(map.layers.size).toBe(0);
}

async function rollbackAfterFrameUnsubscribeFailure() {
  const map = new FakeMap();
  const error = new Error("Frame unsubscription failed");
  const off = map.off.bind(map);
  vi.spyOn(map, "off").mockImplementation((event, listener) => {
    off(event, listener);
    if (event === "render") throw error;
  });
  const mounted = await mountBorrowedRaster(map, new AbortController().signal);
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
}

async function rollbackAfterOverlayFailure(phase: string) {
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
  const mounting = mountBorrowedRaster(map, new AbortController().signal, { popup: () => null });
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
}

async function disposePendingFrame(phase: string) {
  const map = new FakeMap();
  const controller = new AbortController();
  const direct = await mountBorrowedRaster(map, controller.signal);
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
}

describe("connection MapLibre mount", () => {
  it("mutates a native source before a style reload queued during planning", mutateNativeSourceBeforeQueuedStyleReload);
  it("captures renderer options once before modifying the map", captureRendererOptionsBeforeMount);
  it.each(["direct", "forwarded", "forwarded with an early event", "forwarded data events", "missing layer anchor"])(
    "mounts GeoJSON after a style reload on a %s host",
    mountAfterStyleReload,
  );
  it.each(["throws", "returns"])(
    "preserves a layer added by the host between SDK mutations when addLayer %s",
    preserveInterleavedLayer,
  );
  it(
    "rejects readiness and removes borrowed artifacts when frame unsubscription throws",
    rollbackAfterFrameUnsubscribeFailure,
  );
  it.each(["setup", "teardown"])("removes borrowed artifacts when overlay %s fails", rollbackAfterOverlayFailure);
  it.each(["mount", "refresh"])("settles a direct renderer's pending %s frame on disposal", disposePendingFrame);
});
