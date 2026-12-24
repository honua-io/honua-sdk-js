// @vitest-environment jsdom
import {
  type HonuaExplorationElement,
  type HonuaLayerListElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flush = () => new Promise((r) => setTimeout(r, 0));

const PT: Feature<Point> = {
  type: "Feature",
  id: "pt-1",
  geometry: { type: "Point", coordinates: [-156.45, 20.85] },
  properties: { name: "Station" },
};

const NESTED_LAYERS = [
  {
    id: "flood",
    label: "Coastal Flood",
    visible: true,
    kind: "zone" as const,
    group: "Hazards / Coastal",
    features: [PT],
  },
  {
    id: "tsunami",
    label: "Tsunami Zone",
    visible: true,
    kind: "overlay" as const,
    parentGroup: "Hazards",
    group: "Coastal",
    features: [PT],
  },
  {
    id: "wildfire",
    label: "Wildfire Risk",
    visible: true,
    kind: "overlay" as const,
    group: "Hazards / Inland",
    features: [PT],
  },
  {
    id: "pipes",
    label: "Water Mains",
    visible: true,
    kind: "overlay" as const,
    group: "Utilities.Water",
    features: [PT],
  },
];

beforeEach(() => {
  defineHonuaElements();
  registerHonuaSource("nested-src", { features: [PT], layers: NESTED_LAYERS });
});

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("nested-src");
  vi.restoreAllMocks();
});

describe("<honua-layer-list> nested groups", () => {
  it("renders nested groups from slash-path, dot-path, and parentGroup, and toggles parent groups recursively", async () => {
    document.body.innerHTML = `<honua-exploration source="nested-src"><honua-layer-list id="toc" searchable></honua-layer-list></honua-exploration>`;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const toc = document.querySelector<HonuaLayerListElement>("#toc")!;

    const hazards = toc.querySelector<HTMLElement>('[data-layer-group="Hazards"]')!;
    expect(hazards).not.toBeNull();
    expect(hazards.dataset.groupDepth).toBe("0");
    expect(hazards.textContent).toContain("3/3");

    const coastal = toc.querySelector<HTMLElement>('[data-layer-group="Hazards / Coastal"]')!;
    expect(coastal).not.toBeNull();
    expect(coastal.dataset.groupDepth).toBe("1");
    expect(coastal.textContent).toContain("2/2");
    expect(toc.querySelector('[data-layer-group="Utilities / Water"]')).not.toBeNull();

    // Toggling parent group Hazards hides all 3 descendant layers
    hazards.querySelector<HTMLButtonElement>('[data-group-toggle="Hazards"]')!.click();
    await flush();
    const snap = exp.context.getSnapshot();
    for (const id of ["flood", "tsunami", "wildfire"]) {
      expect(snap.layers.find((l) => l.id === id)?.visible).toBe(false);
    }
    expect(snap.layers.find((l) => l.id === "pipes")?.visible).toBe(true);

    // Search filters nested tree
    const searchIn = toc.querySelector<HTMLInputElement>("[data-toc-search]")!;
    searchIn.value = "Water";
    searchIn.dispatchEvent(new Event("input", { bubbles: true }));
    expect(toc.querySelector('[data-toc-layer="pipes"]')).not.toBeNull();
    expect(toc.querySelector('[data-toc-layer="flood"]')).toBeNull();
  });
});

describe("<honua-layer-list> custom layerActions", () => {
  it("supports per-layer layerActions callback and emits honua:layer-action", async () => {
    document.body.innerHTML = `<honua-exploration source="nested-src"><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
    await flush();
    const toc = document.querySelector<HonuaLayerListElement>("#toc")!;
    const onInspect = vi.fn();
    const events: CustomEvent[] = [];
    toc.addEventListener("honua:layer-action", (ev) => events.push(ev as CustomEvent));

    toc.layerActions = (layer) => [{ id: "meta", label: `Info ${layer.label}`, onClick: onInspect }];

    const btn = toc.querySelector<HTMLButtonElement>('[data-layer-action="meta"][data-layer-action-for="flood"]')!;
    expect(btn).not.toBeNull();
    btn.click();

    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(onInspect.mock.calls[0][0].id).toBe("flood");
    expect(events).toHaveLength(1);
    expect(events[0].detail).toMatchObject({ actionId: "meta", layerId: "flood" });
  });
});

describe("<honua-layer-list> with the HTML of the page in every row", () => {
  const ACTIONS = '<details><summary>More</summary><input type="checkbox"><input type="text" value=""></details>';

  it.each([
    ["the callback", "", () => ACTIONS],
    ["a template", `<template data-layer-actions>${ACTIONS}</template>`, null],
  ])("keeps what the user did in the HTML of %s when the data refreshes", async (_from, content, callback) => {
    document.body.innerHTML = `<honua-exploration source="nested-src"><honua-layer-list>${content}</honua-layer-list></honua-exploration>`;
    await flush();
    const toc = document.querySelector<HonuaLayerListElement>("honua-layer-list")!;
    if (callback) toc.layerActions = callback;
    const inRow = <Part extends Element>(selector: string) =>
      toc.querySelector<Part>(`[data-toc-layer="flood"] ${selector}`)!;
    const details = inRow<HTMLDetailsElement>("details");
    details.open = true;
    inRow<HTMLInputElement>("details [type=checkbox]").checked = true;
    inRow<HTMLInputElement>("details [type=text]").value = "note";
    inRow("summary").textContent = "Fewer";

    const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    context.setSearch("nothing");
    context.toggleLayer("flood", false);
    await flush();
    expect(inRow("details")).toBe(details);
    expect(details.open).toBe(true);
    expect(inRow<HTMLInputElement>("details [type=checkbox]").checked).toBe(true);
    expect(inRow<HTMLInputElement>("details [type=text]").value).toBe("note");
    expect(inRow("summary").textContent).toBe("Fewer");
  });

  it("shows the new HTML when the callback gives another one", async () => {
    document.body.innerHTML = `<honua-exploration source="nested-src"><honua-layer-list></honua-layer-list></honua-exploration>`;
    await flush();
    const toc = document.querySelector<HonuaLayerListElement>("honua-layer-list")!;
    toc.layerActions = ({ visible }) => `<b>${visible ? "on" : "off"}</b>`;
    document.querySelector<HonuaExplorationElement>("honua-exploration")!.context.toggleLayer("flood", false);
    await flush();
    expect(toc.querySelector('[data-toc-layer="flood"] b')?.textContent).toBe("off");
  });
});
