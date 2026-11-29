// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type HonuaAddDataChangeDetail,
  type HonuaSessionFile,
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const pmtiles = vi.hoisted(() => ({
  ensurePmtilesProtocol: vi.fn(async () => undefined),
  describePmtilesArchive: vi.fn(async (url: string) => ({
    url,
    tileKind: "mvt",
    vectorLayers: [{ id: "roads" }],
    bounds: [0, 0, 1, 1],
    minZoom: 0,
    maxZoom: 14,
    center: [0, 0, 1],
  })),
}));

vi.mock("../src/runtime/pmtiles-protocol.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ensurePmtilesProtocol: pmtiles.ensurePmtilesProtocol,
}));
vi.mock("../src/contract/pmtiles.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  describePmtilesArchive: pmtiles.describePmtilesArchive,
}));

const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties: {} }],
});

function file(name: string, text: string): HonuaSessionFile {
  return {
    name,
    size: text.length,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, Record<string, unknown>>();
  return {
    sources,
    layers,
    addSource: vi.fn((id: string, source: unknown) => sources.set(id, source)),
    getSource: vi.fn((id: string) => sources.get(id)),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    addLayer: vi.fn((layer: Record<string, unknown>) => layers.set(String(layer.id), layer)),
    getLayer: vi.fn((id: string) => layers.get(id)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
  };
}

function shadow(element: HTMLElement): ShadowRoot {
  if (!element.shadowRoot) throw new Error("missing shadow root");
  return element.shadowRoot;
}

describe("<honua-add-data>", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  let consoleWarn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.body.replaceChildren();
    defineHonuaWebComponents();
    consoleError = vi.spyOn(console, "error");
    consoleWarn = vi.spyOn(console, "warn");
  });

  afterEach(() => {
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  function mount() {
    const map = fakeMap();
    const controller = createHonuaWebComponentController({ layers: [{ id: "roads", title: "Roads", visible: true }] });
    const element = document.createElement("honua-add-data");
    element.map = map;
    element.controller = controller;
    const changes: HonuaAddDataChangeDetail[] = [];
    element.addEventListener("honua-add-data-change", (event) => changes.push(event.detail));
    document.body.append(element);
    return { element, map, controller, changes };
  }

  it("adds a GeoJSON file to the map and the layer list for the session", async () => {
    const { element, map, controller, changes } = mount();
    const layer = await element.addFile(file("parks.geojson", POINTS));
    expect(layer).toMatchObject({ name: "parks.geojson", format: "geojson", featureCount: 1 });
    expect(map.addSource).toHaveBeenCalledWith(layer?.id, expect.objectContaining({ type: "geojson" }));
    expect(map.layers.has(layer?.id ?? "")).toBe(true);
    expect(controller.getState().layers.map((model) => model.id)).toEqual(["roads", layer?.id]);
    expect(controller.getState().layers[1]?.metadata).toEqual({ session: true, format: "geojson" });
    expect(changes.at(-1)).toMatchObject({ status: "added" });
    expect(shadow(element).querySelector("[part=status]")?.textContent).toBe(
      "Added parks.geojson (1 feature) for this session.",
    );
  });

  it("mirrors layer-list visibility and opacity onto every style layer it drew", async () => {
    const { element, map, controller } = mount();
    const layer = await element.addFile(file("parks.geojson", POINTS));
    const id = layer?.id ?? "";
    controller.setLayerVisibility(id, false);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(`${id}:circle`, "visibility", "none");
    controller.setLayerOpacity?.(id, 0.5);
    expect(map.setPaintProperty).toHaveBeenCalledWith(`${id}:circle`, "circle-opacity", 0.5);
    expect(map.setPaintProperty).toHaveBeenCalledWith(id, "fill-opacity", 0.175);
    controller.moveLayer?.(id, "roads");
    expect(controller.getState().layers.map((model) => model.id)).toEqual(["roads", id]);
  });

  it("removes a layer from the map and the layer list", async () => {
    const { element, map, controller, changes } = mount();
    const layer = await element.addFile(file("parks.geojson", POINTS));
    shadow(element).querySelector<HTMLButtonElement>("button[data-remove]")?.click();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(controller.getState().layers.map((model) => model.id)).toEqual(["roads"]);
    expect(changes.at(-1)).toMatchObject({ status: "removed", layer: { id: layer?.id } });
    expect(element.layers).toEqual([]);
  });

  it("adds a PMTiles URL as a vector tile layer per source layer", async () => {
    const { element, map } = mount();
    const layer = await element.addUrl("https://tiles.example.test/roads.pmtiles");
    expect(pmtiles.ensurePmtilesProtocol).toHaveBeenCalled();
    expect(pmtiles.describePmtilesArchive).toHaveBeenCalledWith("https://tiles.example.test/roads.pmtiles", {});
    expect(map.addSource).toHaveBeenCalledWith(layer?.id, {
      type: "vector",
      url: "pmtiles://https://tiles.example.test/roads.pmtiles",
    });
    expect(map.layers.get(layer?.id ?? "")).toMatchObject({ "source-layer": "roads", type: "fill" });
  });

  it("submits a pasted URL from the form", async () => {
    const { element, changes } = mount();
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(POINTS));
    const input = shadow(element).querySelector<HTMLInputElement>("input[type=url]");
    if (!input) throw new Error("missing url input");
    input.value = "https://example.test/parks.geojson";
    shadow(element)
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(changes.at(-1)?.status).toBe("added"));
    expect(fetch).toHaveBeenCalledWith(
      "https://example.test/parks.geojson",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("reports bad input, over-limit files and a missing map without throwing", async () => {
    const { element, changes } = mount();
    await expect(element.addFile(file("broken.geojson", "{"))).resolves.toBeUndefined();
    expect(shadow(element).querySelector("[role=alert]")?.textContent).toBe('"broken.geojson" is not valid JSON.');

    element.limits = { maxBytes: 10 };
    await element.addFile(file("parks.geojson", POINTS));
    expect(changes.at(-1)?.error?.code).toBe("too-large");

    await element.addUrl("ftp://example.test/parks.geojson");
    expect(changes.at(-1)?.error?.code).toBe("invalid-url");

    pmtiles.describePmtilesArchive.mockRejectedValueOnce(new Error("not an archive"));
    element.limits = undefined;
    await element.addUrl("https://example.test/fake.pmtiles");
    expect(changes.at(-1)?.error?.message).toBe('"fake.pmtiles" could not be opened as a PMTiles archive.');

    element.map = undefined;
    await element.addFile(file("parks.geojson", POINTS));
    expect(changes.at(-1)?.error?.code).toBe("map-unavailable");
    expect(element.layers).toEqual([]);
  });

  it("renders caller messages in German", async () => {
    const { element } = mount();
    element.messages = {
      label: "Daten hinzufügen",
      fileLabel: "Datei wählen",
      urlLabel: "Daten-URL",
      addUrl: "Hinzufügen",
      idle: "GeoJSON-, CSV-, GeoParquet- oder PMTiles-Datei ablegen.",
      reading: "Wird gelesen …",
      added: (layer) => `${layer.name} hinzugefügt.`,
      remove: (name) => `${name} entfernen`,
      removed: (name) => `${name} entfernt.`,
      error: () => "Daten konnten nicht gelesen werden.",
    };
    const root = shadow(element);
    expect(root.querySelector("h3")?.textContent).toBe("Daten hinzufügen");
    expect(root.querySelector("label")?.textContent?.trim()).toBe("Datei wählen");
    expect(root.querySelector("form label")?.textContent).toBe("Daten-URL");
    expect(root.querySelector("form button")?.textContent).toBe("Hinzufügen");
    expect(root.querySelector("[part=status]")?.textContent).toBe(
      "GeoJSON-, CSV-, GeoParquet- oder PMTiles-Datei ablegen.",
    );
    const pending = element.addFile(file("parks.geojson", POINTS));
    expect(root.querySelector("[part=status]")?.textContent).toBe("Wird gelesen …");
    await pending;
    expect(root.querySelector("[part=status]")?.textContent).toBe("parks.geojson hinzugefügt.");
    expect(root.querySelector("button[data-remove]")?.textContent).toBe("parks.geojson entfernen");
    root.querySelector<HTMLButtonElement>("button[data-remove]")?.click();
    expect(root.querySelector("[part=status]")?.textContent).toBe("parks.geojson entfernt.");
    await element.addFile(file("broken.geojson", "{"));
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Daten konnten nicht gelesen werden.");
  });

  it("exposes a labelled region, labelled controls and a live status", () => {
    const { element } = mount();
    const root = shadow(element);
    expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("Add data");
    expect(root.querySelector("input[type=file]")?.closest("label")?.textContent?.trim()).toBe("Choose a file");
    expect(root.querySelector("label[for=honua-add-data-url]")?.textContent).toBe("Data URL");
    expect(root.querySelector("[part=status]")?.getAttribute("aria-live")).toBe("polite");
  });

  it("removes its layers from the map it drew on and releases its controller subscription on disconnect", async () => {
    const { element, map, controller } = mount();
    const removals = vi.fn();
    const subscribe = controller.subscribe.bind(controller);
    const counted = {
      ...controller,
      subscribe: (listener: Parameters<typeof subscribe>[0]) => {
        const subscription = subscribe(listener);
        return {
          remove: () => {
            removals();
            subscription.remove();
          },
        };
      },
    };
    element.controller = counted;
    await element.addFile(file("parks.geojson", POINTS));
    element.map = fakeMap();
    element.remove();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
    expect(controller.getState().layers.map((model) => model.id)).toEqual(["roads"]);
    expect(removals).toHaveBeenCalledTimes(1);
  });

  it("draws nothing for an add that finishes after the panel was removed", async () => {
    const { element, map, changes } = mount();
    let release: (text: string) => void = () => undefined;
    const slow: HonuaSessionFile = {
      ...file("parks.geojson", POINTS),
      text: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    };
    const pending = element.addFile(slow);
    element.remove();
    release(POINTS);
    await expect(pending).resolves.toBeUndefined();
    expect(map.addSource).not.toHaveBeenCalled();
    expect(changes.at(-1)?.error?.code).toBe("map-unavailable");
  });

  it("binds to the for target's map when it becomes ready after the panel connected", async () => {
    const host = document.createElement("div") as HTMLDivElement & { map?: unknown; controller?: unknown };
    host.id = "late-map";
    document.body.append(host);
    const element = document.createElement("honua-add-data");
    element.setAttribute("for", "late-map");
    document.body.append(element);
    const map = fakeMap();
    host.map = map;
    host.controller = createHonuaWebComponentController();
    await expect(element.addFile(file("parks.geojson", POINTS))).resolves.toMatchObject({ name: "parks.geojson" });
    expect(map.addSource).toHaveBeenCalledTimes(1);
  });

  it("passes the configured PMTiles class to the archive reader and refuses a vector archive without layers", async () => {
    const { element, map, changes } = mount();
    const PMTiles = vi.fn();
    element.pmtiles = PMTiles as never;
    pmtiles.describePmtilesArchive.mockResolvedValueOnce({
      url: "https://e.test/empty.pmtiles",
      tileKind: "mvt",
      vectorLayers: [],
      bounds: [0, 0, 1, 1],
      minZoom: 0,
      maxZoom: 1,
      center: [0, 0, 0],
    });
    await element.addUrl("https://e.test/empty.pmtiles");
    expect(pmtiles.describePmtilesArchive).toHaveBeenLastCalledWith("https://e.test/empty.pmtiles", { PMTiles });
    expect(changes.at(-1)?.error?.code).toBe("invalid-content");
    expect(map.sources.size).toBe(0);
    expect(element.layers).toEqual([]);
  });

  it("removes a partly drawn overlay when the map rejects a style layer", async () => {
    const { element, map, controller, changes } = mount();
    map.addLayer.mockImplementationOnce(() => {
      throw new Error("style not loaded");
    });
    await element.addFile(file("parks.geojson", POINTS));
    expect(changes.at(-1)?.status).toBe("error");
    expect(map.sources.size).toBe(0);
    expect(controller.getState().layers.map((model) => model.id)).toEqual(["roads"]);
  });

  it("adds exactly one layer per drop after repeated renders", async () => {
    const { element, map } = mount();
    for (let index = 0; index < 5; index += 1) element.setAttribute("label", `Add data ${index}`);
    const drop = new Event("drop", { cancelable: true }) as Event & { dataTransfer?: unknown };
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file("parks.geojson", POINTS)] } });
    shadow(element).querySelector("[data-dropzone]")?.dispatchEvent(drop);
    await vi.waitFor(() => expect(element.layers).toHaveLength(1));
    expect(map.addSource).toHaveBeenCalledTimes(1);
  });
});
