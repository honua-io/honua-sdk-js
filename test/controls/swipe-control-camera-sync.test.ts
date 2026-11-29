// @vitest-environment jsdom

import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, expectTypeOf, test } from "vitest";

import { type HonuaSwipeControlElement, defineHonuaSwipeControl } from "../../src/controls/swipe-control.js";
import type { HonuaSwipeCamera, HonuaSwipeMap } from "../../src/controls/types.js";

interface CameraMap extends HonuaSwipeMap {
  camera: HonuaSwipeCamera;
  readonly jumps: HonuaSwipeCamera[];
  listenerCount(): number;
  /** Simulates the user moving this map: updates the camera and fires `move`. */
  moveTo(camera: Partial<HonuaSwipeCamera>): void;
}

/** MapLibre fires `move` synchronously from inside `jumpTo`, which is what makes echo loops possible. */
function cameraMap(camera: HonuaSwipeCamera): CameraMap {
  const listeners = new Set<() => void>();
  const container = document.createElement("div");
  const map: CameraMap = {
    camera,
    jumps: [],
    getContainer: () => container,
    on: (_type, listener) => listeners.add(listener),
    off: (_type, listener) => listeners.delete(listener),
    getCenter: () => ({ lng: map.camera.center[0], lat: map.camera.center[1] }),
    getZoom: () => map.camera.zoom,
    getBearing: () => map.camera.bearing,
    getPitch: () => map.camera.pitch,
    jumpTo(next) {
      map.jumps.push(next);
      map.camera = next;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
    moveTo(next) {
      map.camera = { ...map.camera, ...next };
      for (const listener of [...listeners]) listener();
    },
  };
  return map;
}

const HARBOR: HonuaSwipeCamera = { center: [-157.87, 21.31], zoom: 12, bearing: 0, pitch: 0 };
const COAST: HonuaSwipeCamera = { center: [-157.8, 21.27], zoom: 10, bearing: 15, pitch: 30 };

function mountSwipe(attributes: Record<string, string> = {}): HonuaSwipeControlElement {
  defineHonuaSwipeControl();
  const element = document.createElement("honua-swipe-control") as HonuaSwipeControlElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function divider(element: HonuaSwipeControlElement): HTMLElement {
  const node = element.shadowRoot?.querySelector<HTMLElement>(".divider");
  if (!node) throw new Error("missing divider");
  return node;
}

function sideLabel(element: HonuaSwipeControlElement, side: "top" | "bottom"): HTMLElement {
  const node = element.shadowRoot?.querySelector<HTMLElement>(`.side-label-${side}`);
  if (!node) throw new Error(`missing ${side} label`);
  return node;
}

function press(element: HonuaSwipeControlElement, key: string): void {
  divider(element).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

describe("<honua-swipe-control> camera sync", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  test("leaves cameras independent without sync-cameras", () => {
    const element = mountSwipe();
    const top = cameraMap(HARBOR);
    const bottom = cameraMap(COAST);
    element.connect(top, bottom);
    top.moveTo({ zoom: 14 });
    expect(bottom.jumps).toHaveLength(0);
    expect(top.listenerCount()).toBe(0);
  });

  test("aligns the bottom map on enable, then mirrors both directions without echoing", () => {
    const element = mountSwipe({ "sync-cameras": "" });
    const top = cameraMap(HARBOR);
    const bottom = cameraMap(COAST);
    element.connect(top, bottom);
    expect(element.syncCameras).toBe(true);
    expect(bottom.camera).toEqual(HARBOR);
    expect(top.jumps).toHaveLength(0);

    top.moveTo({ zoom: 13, bearing: 45, pitch: 20 });
    expect(bottom.camera).toEqual({ center: HARBOR.center, zoom: 13, bearing: 45, pitch: 20 });
    // One copy per user move: the jump's own `move` does not bounce back.
    expect(bottom.jumps).toHaveLength(2);
    expect(top.jumps).toHaveLength(0);

    bottom.moveTo({ center: [-157.9, 21.35] });
    expect(top.camera.center).toEqual([-157.9, 21.35]);
    expect(top.jumps).toHaveLength(1);
    expect(bottom.jumps).toHaveLength(2);
  });

  test("stops mirroring when the attribute is removed, a map is replaced, or the control disconnects", () => {
    const element = mountSwipe({ "sync-cameras": "" });
    const top = cameraMap(HARBOR);
    const bottom = cameraMap(COAST);
    element.connect(top, bottom);
    expect(top.listenerCount()).toBe(1);

    element.syncCameras = false;
    expect(top.listenerCount()).toBe(0);
    expect(bottom.listenerCount()).toBe(0);
    top.moveTo({ zoom: 3 });
    expect(bottom.camera.zoom).toBe(HARBOR.zoom);

    element.syncCameras = true;
    const replacement = cameraMap(COAST);
    element.bottomMap = replacement;
    expect(bottom.listenerCount()).toBe(0);
    expect(replacement.camera.zoom).toBe(3);

    element.remove();
    expect(top.listenerCount()).toBe(0);
    expect(replacement.listenerCount()).toBe(0);
  });

  test("skips sync for maps without camera methods instead of throwing", () => {
    const element = mountSwipe({ "sync-cameras": "" });
    const top = cameraMap(HARBOR);
    const plain: HonuaSwipeMap = { getContainer: () => document.createElement("div") };
    expect(() => element.connect(top, plain)).not.toThrow();
    expect(top.listenerCount()).toBe(0);
  });

  test("skips sync for maps whose move listener cannot be removed", () => {
    const element = mountSwipe({ "sync-cameras": "" });
    const top = cameraMap(HARBOR);
    const unremovable = { ...cameraMap(COAST), off: undefined };
    element.connect(top, unremovable);
    expect(top.listenerCount()).toBe(0);
    expect(unremovable.jumps).toHaveLength(0);
  });

  test("replacing both maps with connect never moves the outgoing maps", () => {
    const element = mountSwipe({ "sync-cameras": "" });
    const oldTop = cameraMap(HARBOR);
    const oldBottom = cameraMap(COAST);
    element.connect(oldTop, oldBottom);
    const jumpsBefore = oldBottom.jumps.length;

    const newTop = cameraMap(COAST);
    const newBottom = cameraMap(HARBOR);
    element.connect(newTop, newBottom);
    expect(oldBottom.jumps).toHaveLength(jumpsBefore);
    expect(oldTop.listenerCount()).toBe(0);
    expect(oldBottom.listenerCount()).toBe(0);
    expect(newBottom.camera).toEqual(COAST);
  });

  test("accepts a MapLibre map as a swipe map", () => {
    expectTypeOf<MapLibreMap>().toMatchTypeOf<HonuaSwipeMap>();
  });
});

describe("<honua-swipe-control> side labels and keyboard", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  test("renders labels for each side and names each map's share in aria-valuetext", () => {
    const element = mountSwipe({ "bottom-label": "2020", "top-label": "2025" });
    expect(sideLabel(element, "bottom").textContent).toBe("2020");
    expect(sideLabel(element, "bottom").hidden).toBe(false);
    expect(sideLabel(element, "top").textContent).toBe("2025");
    expect(divider(element).getAttribute("aria-valuetext")).toBe("2020 50%, 2025 50%");

    element.position = 30;
    expect(divider(element).getAttribute("aria-valuetext")).toBe("2020 30%, 2025 70%");

    element.topLabel = null;
    expect(sideLabel(element, "top").hidden).toBe(true);
    expect(divider(element).getAttribute("aria-valuetext")).toBe("2020 30%");
    element.bottomLabel = null;
    expect(divider(element).hasAttribute("aria-valuetext")).toBe(false);
  });

  test("hides both labels and sets no aria-valuetext by default", () => {
    const element = mountSwipe();
    expect(sideLabel(element, "bottom").hidden).toBe(true);
    expect(sideLabel(element, "top").hidden).toBe(true);
    expect(divider(element).hasAttribute("aria-valuetext")).toBe(false);
  });

  test("moves ten steps with PageUp and PageDown, in the ArrowUp and ArrowDown directions", () => {
    const element = mountSwipe();
    press(element, "PageUp");
    expect(element.position).toBe(40);
    press(element, "PageDown");
    press(element, "PageDown");
    expect(element.position).toBe(60);
    element.orientation = "horizontal";
    press(element, "PageDown");
    expect(element.position).toBe(70);
    press(element, "ArrowUp");
    expect(element.position).toBe(69);
  });

  test("stacks above map overlays through an overridable z-index", () => {
    const element = mountSwipe();
    const css = [...(element.shadowRoot?.adoptedStyleSheets ?? [])]
      .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
      .join("\n");
    const markup = element.shadowRoot?.innerHTML ?? "";
    expect(`${css}\n${markup}`).toContain("z-index: var(--honua-swipe-z-index, 10)");
  });
});
