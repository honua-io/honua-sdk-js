import { HonuaValidationError, createHonua, escapeHtml } from "@honua/sdk";
import type { Feature } from "geojson";
import { expect, it, vi } from "vitest";

interface FakeMapConfig {
  readonly layers?: readonly Record<string, unknown>[];
  readonly failInitialLoad?: boolean;
}

type FakeListener = (...args: unknown[]) => void;

const handlerKey = (event: string, layerOrFn: unknown, fn?: FakeListener) =>
  fn ? `${event}:${[layerOrFn].flat()}` : event;

function createPopupClass(onHtml: (html: string) => void) {
  return class FakePopup {
    setLngLat() {
      return this;
    }
    setHTML(html: string) {
      onHtml(html);
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  };
}

function createFakeMapState(config: FakeMapConfig) {
  return {
    handlers: new Map<string, Set<FakeListener>>(),
    style: undefined as unknown,
    constructed: undefined as Record<string, unknown> | undefined,
    fitted: undefined as unknown[] | undefined,
    lastPopupHtml: "",
    failPending: Boolean(config.failInitialLoad),
  };
}

function dispatchClick(handlers: Map<string, Set<FakeListener>>, layerId: string, feature: Feature): void {
  for (const [key, listeners] of handlers) {
    const [event, layerIds = ""] = key.split(":");
    if (event !== "click" || !layerIds.split(",").includes(layerId)) continue;
    for (const fn of listeners) fn({ features: [feature], lngLat: { lng: -156.3, lat: 20.8 } });
  }
}

function createMapClass(config: FakeMapConfig, state: ReturnType<typeof createFakeMapState>) {
  const emit = (event: string, payload?: unknown) => {
    for (const fn of state.handlers.get(event) ?? []) fn(payload);
  };
  return class FakeMap {
    constructor(opts: Record<string, unknown>) {
      state.constructed = opts;
      state.style = opts.style;
      if (state.failPending) queueMicrotask(() => emit("error", { error: new Error("style failed") }));
    }
    loaded = () => !state.failPending;
    isStyleLoaded = () => !state.failPending;
    getStyle = () => ({ layers: config.layers ?? [] });
    setStyle(next: unknown) {
      state.style = next;
      state.failPending = false;
      queueMicrotask(() => emit("style.load"));
    }
    fitBounds(...args: unknown[]) {
      state.fitted = args;
    }
    on(event: string, layerOrFn: unknown, fn?: FakeListener) {
      const key = handlerKey(event, layerOrFn, fn);
      const set = state.handlers.get(key) ?? new Set();
      set.add((fn ?? layerOrFn) as FakeListener);
      state.handlers.set(key, set);
    }
    off(event: string, layerOrFn: unknown, fn?: FakeListener) {
      state.handlers.get(handlerKey(event, layerOrFn, fn))?.delete((fn ?? layerOrFn) as FakeListener);
    }
    emitClick = (layerId: string, feature: Feature) => dispatchClick(state.handlers, layerId, feature);
    remove() {}
  };
}

function createFakePreviewMapLibre(config: FakeMapConfig = {}) {
  const state = createFakeMapState(config);
  const Popup = createPopupClass((html) => {
    state.lastPopupHtml = html;
  });
  return {
    peer: { Map: createMapClass(config, state), Popup },
    constructed: () => state.constructed,
    style: () => state.style,
    fitted: () => state.fitted,
    lastPopupHtml: () => state.lastPopupHtml,
    handlerKeys: () => [...state.handlers.keys()],
  };
}

const sampleFeature: Feature = {
  type: "Feature",
  id: 42,
  geometry: { type: "Point", coordinates: [-156.3, 20.8] },
  properties: {
    NAME: "<script>bad()</script>",
    zone: "R-1",
    secret: "hidden",
  },
};

it("requires either source or styleUrl when mounting", async () => {
  const fake = createFakePreviewMapLibre();
  await using honua = createHonua();
  await expect(honua.mount({} as HTMLElement, { maplibre: fake.peer })).rejects.toBeInstanceOf(HonuaValidationError);
});

it("mounts a styleUrl, frames bounds, and invokes beforeMapCreate and transformRequest", async () => {
  const fake = createFakePreviewMapLibre({
    layers: [
      { id: "bg", type: "background" },
      { id: "raster-base", type: "raster" },
      { id: "hill", type: "hillshade" },
      { id: "parcels-fill", type: "fill" },
      { id: "parcels-line", type: "line" },
    ],
  });
  const transformRequest = vi.fn((url: string) => ({ url, credentials: "same-origin" as const }));
  const beforeMapCreate = vi.fn();
  await using honua = createHonua();
  const mounted = await honua.mount({} as HTMLElement, {
    styleUrl: "https://example.test/style.json",
    bounds: [-156.7, 20.6, -156.0, 21.0],
    transformRequest,
    beforeMapCreate,
    popup: "auto",
    maplibre: fake.peer,
  });
  expect(beforeMapCreate).toHaveBeenCalledWith(fake.peer);
  expect(fake.constructed()?.style).toBe("https://example.test/style.json");
  expect(fake.constructed()?.transformRequest).toBe(transformRequest);
  expect(fake.fitted()?.[0]).toEqual([
    [-156.7, 20.6],
    [-156.0, 21.0],
  ]);
  expect(fake.handlerKeys()).toContain("click:parcels-fill,parcels-line");
  await mounted.dispose();
});

it("falls back to basemap when styleUrl fails to load", async () => {
  const fake = createFakePreviewMapLibre({ failInitialLoad: true });
  await using honua = createHonua();
  const mounted = await honua.mount({} as HTMLElement, {
    styleUrl: "https://example.test/missing-style.json",
    basemap: "daylight",
    maplibre: fake.peer,
  });
  expect(fake.style()).not.toBe("https://example.test/missing-style.json");
  expect(mounted.sourceId).toBe("style");
  await mounted.dispose();
});

it("does not fall back to basemap when aborted", async () => {
  const fake = createFakePreviewMapLibre({ failInitialLoad: true });
  const ac = new AbortController();
  ac.abort();
  await using honua = createHonua();
  await expect(
    honua.mount({} as HTMLElement, {
      styleUrl: "https://example.test/style.json",
      basemap: "daylight",
      signal: ac.signal,
      maplibre: fake.peer,
    }),
  ).rejects.toBeInstanceOf(HonuaValidationError);
  expect(fake.style()).toBe("https://example.test/style.json");
});

it("renders fieldInfos labels, hides invisible fields, interpolates case-insensitively, and escapes HTML", async () => {
  const fake = createFakePreviewMapLibre({ layers: [{ id: "parcels", type: "fill" }] });
  await using honua = createHonua();
  const mounted = await honua.mount({} as HTMLElement, {
    styleUrl: "https://example.test/style.json",
    popup: {
      title: "<b>{name}</b>",
      descriptionTemplate: "Zone <tag>: {ZONE} (#{ID})",
      fieldInfos: [
        { fieldName: "name", label: "Parcel Name", visible: true },
        { fieldName: "zone", label: "Zoning" },
        { fieldName: "secret", label: "Secret", visible: false },
      ],
    },
    maplibre: fake.peer,
  });
  mounted.map.emitClick("parcels", sampleFeature);
  const html = fake.lastPopupHtml();
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<b>");
  expect(html).not.toContain("<tag>");
  expect(html).not.toContain("hidden");
  expect(html).toContain(escapeHtml("<b><script>bad()</script></b>"));
  expect(html).toContain("Zone &lt;tag&gt;: R-1 (#42)");
  expect(html).toContain("<dt>Parcel Name</dt>");
  expect(html).toContain("<dt>Zoning</dt>");
  await mounted.dispose();
});

it("falls back to feature attributes for popup auto and unconfigured popup objects", async () => {
  const fake = createFakePreviewMapLibre({ layers: [{ id: "parcels", type: "fill" }] });
  await using honua = createHonua();
  const autoMounted = await honua.mount({} as HTMLElement, {
    styleUrl: "https://example.test/style.json",
    popup: "auto",
    maplibre: fake.peer,
  });
  autoMounted.map.emitClick("parcels", sampleFeature);
  const autoHtml = fake.lastPopupHtml();
  expect(autoHtml).not.toContain('<strong class="honua-popup-title">');
  expect(autoHtml).toContain("<dt>NAME</dt>");
  expect(autoHtml).toContain(escapeHtml("<script>bad()</script>"));
  await autoMounted.dispose();

  const descMounted = await honua.mount({} as HTMLElement, {
    styleUrl: "https://example.test/style.json",
    popup: { descriptionTemplate: "Zone: {zone}" },
    maplibre: fake.peer,
  });
  descMounted.map.emitClick("parcels", sampleFeature);
  const descHtml = fake.lastPopupHtml();
  expect(descHtml).toContain("Zone: R-1");
  expect(descHtml).toContain("<dt>zone</dt><dd>R-1</dd>");
  expect(descHtml).toContain("<dt>secret</dt><dd>hidden</dd>");
  await descMounted.dispose();
});
