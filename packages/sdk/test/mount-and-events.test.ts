import { HonuaCapabilityNotSupportedError, createEventBus, createHonua, escapeHtml, filter } from "@honua/sdk";
import type { Feature, FeatureCollection, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";

function createFakeMapLibre() {
  const sources = new Map<string, any>();
  const layers: any[] = [];
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  let lastPopupHtml = "";
  let removed = false;
  let constructedOptions: Record<string, unknown> | undefined;

  class FakePopup {
    setLngLat() {
      return this;
    }
    setHTML(html: string) {
      lastPopupHtml = html;
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }

  class FakeMap {
    constructor(opts: Record<string, unknown>) {
      constructedOptions = opts;
    }
    loaded() {
      return true;
    }
    isStyleLoaded() {
      return true;
    }
    addSource(id: string, def: any) {
      const dataObj = {
        ...def,
        setData(next: any) {
          dataObj.data = next;
        },
      };
      sources.set(id, dataObj);
    }
    getSource(id: string) {
      return sources.get(id);
    }
    addLayer(layer: any) {
      layers.push(layer);
    }
    fitBounds() {}
    on(event: string, layerOrFn: any, fn?: any) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      const cb = typeof layerOrFn === "string" ? fn : layerOrFn;
      let set = handlers.get(key);
      if (!set) {
        set = new Set();
        handlers.set(key, set);
      }
      set.add(cb);
    }
    off(event: string, layerOrFn: any, fn?: any) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      const cb = typeof layerOrFn === "string" ? fn : layerOrFn;
      handlers.get(key)?.delete(cb);
    }
    emitClick(layerId: string, feature: Feature) {
      for (const fn of handlers.get(`click:${layerId}`) ?? []) {
        fn({ features: [feature], lngLat: { lng: -156.33, lat: 20.8 } });
      }
    }
    remove() {
      removed = true;
    }
  }

  return {
    peer: { Map: FakeMap, Popup: FakePopup },
    getConstructedOptions: () => constructedOptions,
    getSources: () => sources,
    getLayers: () => layers,
    getLastPopupHtml: () => lastPopupHtml,
    isRemoved: () => removed,
  };
}

it("supports HonuaSubscription callable, Symbol.dispose, and AbortSignal cleanup", () => {
  const bus = createEventBus();
  const received: string[] = [];

  const ac = new AbortController();
  bus.on("map.ready", (e) => received.push(`abort:${e.sourceId}`), { signal: ac.signal });

  {
    using _sub = bus.on("map.ready", (e) => received.push(`using:${e.sourceId}`));
    bus.emit("map.ready", { sourceId: "s1" }, { sourceId: "s1" });
  }

  ac.abort();
  bus.emit("map.ready", { sourceId: "s2" }, { sourceId: "s2" });

  expect(received).toEqual(["abort:s1", "using:s1"]);
  expect(bus.listenerCount).toBe(0);
});

describe("honua.mount() source handling", () => {
  it("removes the map when its initial source fails to load", async () => {
    const fake = createFakeMapLibre();
    await using honua = createHonua();
    const source = await honua.open({ id: "parcels", features: [] });
    vi.spyOn(source, "query").mockRejectedValue(new Error("load failed"));
    await expect(honua.mount({} as HTMLElement, { source, maplibre: fake.peer })).rejects.toThrow("load failed");
    expect(fake.isRemoved()).toBe(true);
  });

  it("refuses a source id that is on the map", async () => {
    const fake = createFakeMapLibre();
    await using honua = createHonua();
    const source = await honua.open({ id: "parcels", features: [] });
    const mounted = await honua.mount({} as HTMLElement, { source, maplibre: fake.peer });
    await expect(mounted.addLayer(source)).rejects.toThrow("already on the map");
    await mounted.dispose();
  });

  it("narrows the filter of the mount options and returns to it", async () => {
    const fake = createFakeMapLibre();
    await using honua = createHonua();
    const places = [
      ["a", 1],
      ["a", 2],
      ["b", 2],
    ].map(([zone, rank], id) => ({
      type: "Feature" as const,
      id,
      geometry: { type: "Point" as const, coordinates: [0, 0] },
      properties: { zone, rank },
    }));
    const source = await honua.open({ id: "places", features: places });
    const query = { filter: filter.eq("zone", "a") };
    const mounted = await honua.mount({} as HTMLElement, { source, query, maplibre: fake.peer });
    const drawn = () =>
      fake
        .getSources()
        .get("places")
        .data.features.map(({ id }: Feature) => id);
    await mounted.setFilter(filter.eq("rank", 2));
    expect(drawn()).toEqual([1]);
    await mounted.setFilter(null);
    expect(drawn()).toEqual([0, 1]);
    await mounted.dispose();
  });

  it("retains rows without geometry for queries and skips them on map load and refresh", async () => {
    const fake = createFakeMapLibre();
    await using honua = createHonua({
      baseUrl: "https://example.test",
      fetch: async () =>
        Response.json({
          features: [{ attributes: { OBJECTID: 1 } }, { attributes: { OBJECTID: 2 }, geometry: { x: 0, y: 0 } }],
        }),
    });
    const source = honua.layer("parcels", 0);
    const rows = (await source.query()).features;
    expect(rows.map((row) => row.id)).toEqual([1, 2]);
    expect(rows[0]?.geometry).toBeNull();
    const memory = await honua.open({ features: rows });
    expect((await memory.query()).features).toEqual(rows);
    const mounted = await honua.mount({} as HTMLElement, { source, maplibre: fake.peer });
    const layer = fake.getSources().get(source.id);
    expect(layer.data.features).toEqual([rows[1]]);
    mounted.setFeatures(rows);
    expect(layer.data.features).toEqual([rows[1]]);
    await mounted.setFilter(null);
    expect(layer.data.features).toEqual([rows[1]]);
    await mounted.dispose();
  });
});

describe("honua.mount() and realtime geofence streams", () => {
  it("mounts with top-level center/zoom/basemap/visualization/limit, HTML-escaped popup, and mounted.map getter", async () => {
    const fake = createFakeMapLibre();
    const xssFeature: Feature = {
      type: "Feature",
      id: "p1",
      geometry: { type: "Point", coordinates: [-156.33, 20.8] },
      properties: { tmk: "<script>alert(1)</script>", zone: "R-1", value: 420_000 },
    };

    await using honua = createHonua();
    const ready = vi.fn();
    const selectedByClient = vi.fn();
    honua.on("map.ready", ready);
    honua.on("feature.selected", selectedByClient);
    const mounted = await honua.mount({} as HTMLElement, {
      source: { id: "parcels", features: [xssFeature] },
      center: [-156.33, 20.8],
      zoom: 11,
      basemap: "dark",
      limit: 500,
      visualization: { kind: "choropleth", field: "value", breaks: [250_000, 500_000] },
      popup: { title: "Parcel {tmk}", fields: ["zone", "value"] },
      tooltip: "{tmk} ({zone})",
      maplibre: fake.peer,
    });

    expect(mounted.map).toBeDefined();
    expect(fake.getConstructedOptions()?.center).toEqual([-156.33, 20.8]);
    expect(fake.getConstructedOptions()?.zoom).toBe(11);
    expect(fake.getLayers().map((l) => l.id)).toContain("parcels-choropleth-fill");

    const selected: Feature[] = [];
    const sub = mounted.on("feature.selected", (ev) => {
      if (ev.data.feature) selected.push(ev.data.feature);
    });

    mounted.map.emitClick("parcels-choropleth-fill", xssFeature);
    expect(selected).toHaveLength(1);
    expect(ready).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "parcels" }));
    expect(selectedByClient).toHaveBeenCalledWith(
      expect.objectContaining({ data: { feature: xssFeature, sourceId: "parcels" } }),
    );
    expect(selectedByClient).toHaveBeenCalledTimes(1);
    expect(fake.getLastPopupHtml()).not.toContain("<script>");
    expect(fake.getLastPopupHtml()).toContain(escapeHtml("<script>alert(1)</script>"));
    expect(fake.getLastPopupHtml()).toContain("R-1");

    // setFilter updates mounted source data
    await mounted.setFilter(filter.eq("zone", "COMMERCIAL"));
    expect(fake.getSources().get("parcels").data.features).toHaveLength(0);

    sub();
    await mounted.dispose();
    expect(fake.isRemoved()).toBe(true);
  });

  it("supports callback popup and tooltip renderers alongside declarative templates", async () => {
    const fake = createFakeMapLibre();
    const feat: Feature = {
      type: "Feature",
      id: "p2",
      geometry: { type: "Point", coordinates: [-156.33, 20.8] },
      properties: { tmk: "2-1-002", zone: "AG" },
    };

    await using honua = createHonua();
    const mounted = await honua.mount({} as HTMLElement, {
      source: { id: "parcels", features: [feat] },
      popup: (f) => `<b>Custom ${String(f.properties?.tmk)}</b>`,
      tooltip: (f) => `Tip: ${String(f.properties?.zone)}`,
      maplibre: fake.peer,
    });

    mounted.map.emitClick("parcels-circle", feat);
    expect(fake.getLastPopupHtml()).toBe("<b>Custom 2-1-002</b>");
    await mounted.dispose();
  });

  it("streams SSE deltas and fires onZoneEnter / onZoneExit spatial geofence triggers", async () => {
    const sseBody = [
      `id: c1\ndata: ${JSON.stringify({ type: "Feature", id: "unit-7", geometry: { type: "Point", coordinates: [-156.5, 20.8] }, properties: { unitId: "U7" } })}\n\n`,
      `id: c2\ndata: ${JSON.stringify({ type: "Feature", id: "unit-7", geometry: { type: "Point", coordinates: [-156.33, 20.85] }, properties: { unitId: "U7" } })}\n\n`,
      `id: c3\ndata: ${JSON.stringify({ type: "Feature", id: "unit-7", geometry: { type: "Point", coordinates: [-156.1, 20.85] }, properties: { unitId: "U7" } })}\n\n`,
    ].join("");

    const mockFetch = vi.fn(
      async () => new Response(sseBody, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );

    const restrictedZone: Feature<Polygon, { name: string }> = {
      type: "Feature",
      id: "hazard-1",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-156.4, 20.8],
            [-156.25, 20.8],
            [-156.25, 20.9],
            [-156.4, 20.9],
            [-156.4, 20.8],
          ],
        ],
      },
      properties: { name: "Lahaina Restricted Zone" },
    };

    const entered: string[] = [];
    const exited: string[] = [];

    await using honua = createHonua({ baseUrl: "https://ops.honua.io", fetch: mockFetch as typeof fetch });
    const fleet = honua.layer<{ unitId: string }>("fleet", "vehicles", { protocol: "honua" });
    const stream = await honua.stream(fleet, { reconnect: false });

    const enterSub = stream.onZoneEnter(restrictedZone, (e) => {
      entered.push(`${e.data.feature.properties.unitId}->${e.data.zoneId}`);
    });
    const exitSub = stream.onZoneExit(restrictedZone, (e) => {
      exited.push(`${e.data.feature.properties.unitId}<-${e.data.zoneId}`);
    });

    // Wait briefly for SSE body stream to drain
    await new Promise((r) => setTimeout(r, 40));

    expect(entered).toEqual(["U7->hazard-1"]);
    expect(exited).toEqual(["U7<-hazard-1"]);

    // Also verify push + AsyncIterable consumption
    const iter = stream[Symbol.asyncIterator]();
    const first = await iter.next();
    expect(first.done).toBe(false);
    expect(first.value.topic).toBe("realtime.delta");

    enterSub();
    exitSub();
    await stream.close();
  });

  it("supports HonuaSource as dynamic geofence zone input on stream.onZoneEnter", async () => {
    const zonesFc: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "z-port",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [-156.48, 20.88],
                [-156.45, 20.88],
                [-156.45, 20.91],
                [-156.48, 20.91],
                [-156.48, 20.88],
              ],
            ],
          },
          properties: { name: "Kahului Harbor" },
        },
      ],
    };

    await using honua = createHonua();
    const zones = await honua.open({ id: "zones", features: zonesFc });
    const units = await honua.open({ id: "units", features: [] });
    await using stream = units.stream();

    const alerts: string[] = [];
    stream.onZoneEnter(zones, (ev) => alerts.push(`${ev.data.featureId}@${ev.data.zone.properties.name}`));

    // Allow zones.query() microtask to resolve
    await Promise.resolve();
    await Promise.resolve();

    stream.push({
      kind: "upsert",
      id: "truck-1",
      feature: {
        type: "Feature",
        id: "truck-1",
        geometry: { type: "Point", coordinates: [-156.465, 20.895] },
        properties: {},
      },
    });

    expect(alerts).toEqual(["truck-1@Kahului Harbor"]);
  });
});

it("mounts COG raster tile templates directly on MapLibre", async () => {
  const fakeTemplate = createFakeMapLibre();
  await using honua = createHonua();
  const templateSrc = await honua.open({
    id: "dem-tiles",
    url: "https://tiles.example.com/dem/{z}/{x}/{y}.png",
    protocol: "cog",
  });
  const mountedTemplate = await honua.mount({} as HTMLElement, {
    source: templateSrc,
    maplibre: fakeTemplate.peer,
  });
  expect(fakeTemplate.getSources().get("dem-tiles")).toMatchObject({
    type: "raster",
    tiles: ["https://tiles.example.com/dem/{z}/{x}/{y}.png"],
    tileSize: 256,
  });
  await mountedTemplate.dispose();
});

it("wires direct .tif COG URLs via lazy cog:// protocol and rejects hosts missing addProtocol", async () => {
  const fakeWithoutProtocol = createFakeMapLibre();
  await using honua = createHonua();
  const tifSrc = await honua.open({
    id: "maui-dem",
    url: "https://cdn.example.com/dem/maui.tif",
    protocol: "cog",
  });
  await expect(honua.mount({} as HTMLElement, { source: tifSrc, maplibre: fakeWithoutProtocol.peer })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );

  const fakeWithProtocol = createFakeMapLibre();
  const addProtocol = vi.fn();
  const mountedCog = await honua.mount({} as HTMLElement, {
    source: tifSrc,
    maplibre: { ...fakeWithProtocol.peer, addProtocol },
  });
  expect(addProtocol).toHaveBeenCalledWith("honua-cog", expect.any(Function));
  expect(fakeWithProtocol.getSources().get("maui-dem")).toMatchObject({
    type: "raster",
    tiles: [`honua-cog://${encodeURIComponent("https://cdn.example.com/dem/maui.tif")}/{z}/{x}/{y}`],
    tileSize: 256,
  });
  await mountedCog.dispose();
});
