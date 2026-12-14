// @vitest-environment jsdom
import {
  type HonuaExplorationElement,
  type HonuaSearchElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const POINTS: Feature<Point>[] = [
  {
    type: "Feature",
    id: "p-1",
    geometry: { type: "Point", coordinates: [-156.45, 20.88] },
    properties: { name: "Wailuku" },
  },
  {
    type: "Feature",
    id: "p-2",
    geometry: { type: "Point", coordinates: [-156.68, 20.87] },
    properties: { name: "Lahaina" },
  },
];

beforeEach(() => {
  defineHonuaElements();
  registerHonuaSource("search-src", { features: POINTS });
});

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("search-src");
  vi.restoreAllMocks();
});

function typeQuery(search: HonuaSearchElement, text: string): HTMLInputElement {
  const input = search.querySelector<HTMLInputElement>("input")!;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input;
}

describe("<honua-search> custom geocoder property", () => {
  it("queries custom geocoder property alongside feature search and flies camera on select", async () => {
    document.body.innerHTML = `<honua-exploration source="search-src"><honua-search id="s"></honua-search></honua-exploration>`;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const search = document.querySelector<HonuaSearchElement>("#s")!;

    const geocode = vi.fn(async (q: string) => [
      { label: `${q} Harbor, HI`, lng: -156.47, lat: 20.89, bbox: [-156.5, 20.85, -156.44, 20.92] as const },
      { label: `${q} Town`, lng: -156.46, lat: 20.88 },
    ]);
    search.geocoder = { geocode };

    const selected: CustomEvent[] = [];
    search.addEventListener("honua:geocode-select", (ev) => selected.push(ev as CustomEvent));

    typeQuery(search, "Wailuku");
    await vi.waitFor(() => {
      expect(geocode).toHaveBeenCalledWith("Wailuku");
      expect(search.querySelectorAll(".honua-search-result")).toHaveLength(2);
    });
    expect(exp.context.getSnapshot().features).toHaveLength(1);
    const opts = search.querySelectorAll<HTMLButtonElement>(".honua-search-result");
    expect(opts[0].textContent).toBe("Wailuku Harbor, HI");

    opts[0].click();
    await flush();
    expect(exp.context.getSnapshot().camera).toMatchObject({ bounds: [-156.5, 20.85, -156.44, 20.92] });
    expect(exp.context.getSnapshot().searchText).toBe("");
    expect(exp.context.getSnapshot().features).toHaveLength(2);
    expect(selected).toHaveLength(1);
    expect(search.querySelector(".honua-search-results")?.hasAttribute("hidden")).toBe(true);
  });
});

describe("<honua-search> remote vs local-only filtering", () => {
  it("does not wipe local features when a remote place query has zero local matches, while preserving local-only search", async () => {
    document.body.innerHTML = `<honua-exploration source="search-src"><honua-search id="geo"></honua-search><honua-search id="local"></honua-search></honua-exploration>`;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const geoSearch = document.querySelector<HonuaSearchElement>("#geo")!;
    const localSearch = document.querySelector<HonuaSearchElement>("#local")!;

    geoSearch.geocoder = {
      geocode: vi.fn(async () => [{ label: "Haleakalā National Park, HI", lng: -156.17, lat: 20.72 }]),
    };

    typeQuery(geoSearch, "Haleakalā");
    await vi.waitFor(() => {
      expect(geoSearch.querySelectorAll(".honua-search-result")).toHaveLength(1);
    });
    expect(exp.context.getSnapshot().searchText).toBe("");
    expect(exp.context.getSnapshot().features).toHaveLength(2);

    typeQuery(localSearch, "Haleakalā");
    await flush();
    expect(exp.context.getSnapshot().features).toHaveLength(0);
  });
});

describe("<honua-search> geocode-url fetch support", () => {
  it("queries geocode-url attribute via fetch and zooms to point result on Enter", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [-157.858, 21.307] },
            properties: { label: "Honolulu, HI" },
          },
        ],
      }),
    } as Response);

    document.body.innerHTML = `<honua-exploration source="search-src"><honua-search id="s" geocode-url="https://geo.example/find?text={query}"></honua-search></honua-exploration>`;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const search = document.querySelector<HonuaSearchElement>("#s")!;
    const input = typeQuery(search, "Honolulu");
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith("https://geo.example/find?text=Honolulu");
      expect(search.querySelectorAll(".honua-search-result")).toHaveLength(1);
    });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush();
    expect(exp.context.getSnapshot().camera).toMatchObject({ center: [-157.858, 21.307], zoom: 14 });
  });
});
