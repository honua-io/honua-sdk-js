// @vitest-environment jsdom
import { type HonuaSwipeElement, type MapLibreLike, defineHonuaElements } from "@honua/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flush = () => new Promise((r) => setTimeout(r, 0));

function createCurtainMap(layerIds: string[]) {
  const container = document.createElement("div");
  const handlers = new Map<string, Set<() => void>>();
  const setLayoutProperty = vi.fn();
  const jumpTo = vi.fn();
  const map: MapLibreLike = {
    getCanvasContainer: () => container,
    getLayer: (id) => (layerIds.includes(id) ? { id } : undefined),
    setLayoutProperty,
    getCenter: () => ({ lng: -156.5, lat: 20.8 }),
    getZoom: () => 11,
    getPitch: () => 0,
    getBearing: () => 0,
    jumpTo,
    on: (ev, fn) => {
      if (typeof fn === "function") {
        if (!handlers.has(ev)) handlers.set(ev, new Set());
        handlers.get(ev)!.add(fn as () => void);
      }
    },
    off: (ev, fn) => {
      if (typeof fn === "function") handlers.get(ev)?.delete(fn as () => void);
    },
  };
  return { map, container, setLayoutProperty, jumpTo, emitMove: () => handlers.get("move")?.forEach((f) => f()) };
}

beforeEach(() => {
  defineHonuaElements();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("<honua-swipe> map curtain clipping and camera sync", () => {
  it("clips left/right map canvas containers, toggles layer visibility, and syncs camera moves", async () => {
    document.body.innerHTML = `<honua-swipe id="sw" left-layer="cog-2015" right-layer="cog-2025" position="35"></honua-swipe>`;
    await flush();
    const swipe = document.querySelector<HonuaSwipeElement>("#sw")!;
    const left = createCurtainMap(["cog-2015", "cog-2025"]);
    const right = createCurtainMap(["cog-2015", "cog-2025"]);

    swipe.attachMaps(left.map, right.map);

    expect(left.container.style.clipPath).toBe("inset(0 65% 0 0)");
    expect(right.container.style.clipPath).toBe("inset(0 0 0 35%)");
    expect(left.setLayoutProperty).toHaveBeenCalledWith("cog-2015", "visibility", "visible");
    expect(left.setLayoutProperty).toHaveBeenCalledWith("cog-2025", "visibility", "none");
    expect(right.setLayoutProperty).toHaveBeenCalledWith("cog-2025", "visibility", "visible");
    expect(right.setLayoutProperty).toHaveBeenCalledWith("cog-2015", "visibility", "none");

    left.emitMove();
    expect(right.jumpTo).toHaveBeenCalledWith({ center: [-156.5, 20.8], zoom: 11, pitch: 0, bearing: 0 });

    const range = swipe.querySelector<HTMLInputElement>("[data-swipe-range]")!;
    range.value = "70";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    expect(left.container.style.clipPath).toBe("inset(0 30% 0 0)");
    expect(right.container.style.clipPath).toBe("inset(0 0 0 70%)");

    swipe.querySelector<HTMLButtonElement>("[data-swipe-toggle]")!.click();
    expect(left.container.style.clipPath).toBe("");
    expect(right.container.style.clipPath).toBe("");
    expect(left.setLayoutProperty).toHaveBeenLastCalledWith("cog-2025", "visibility", "visible");
  });
});

describe("<honua-swipe> reconnect map sync lifecycle", () => {
  it("restores two-way map camera sync cleanly across DOM disconnect and reconnect without duplicates", async () => {
    document.body.innerHTML = `<honua-swipe id="sw" left-layer="cog-2015" right-layer="cog-2025" position="45"></honua-swipe>`;
    await flush();
    const swipe = document.querySelector<HonuaSwipeElement>("#sw")!;
    const left = createCurtainMap(["cog-2015", "cog-2025"]);
    const right = createCurtainMap(["cog-2015", "cog-2025"]);

    swipe.attachMaps(left.map, right.map);
    left.emitMove();
    expect(right.jumpTo).toHaveBeenCalledTimes(1);

    swipe.remove();
    right.jumpTo.mockClear();
    left.emitMove();
    expect(right.jumpTo).not.toHaveBeenCalled();

    document.body.appendChild(swipe);
    await flush();
    expect(left.container.style.clipPath).toBe("inset(0 55% 0 0)");
    expect(right.container.style.clipPath).toBe("inset(0 0 0 45%)");

    left.emitMove();
    expect(right.jumpTo).toHaveBeenCalledTimes(1);
    right.emitMove();
    expect(left.jumpTo).toHaveBeenCalledTimes(1);
  });
});

describe("<honua-swipe> direct CSS split containers", () => {
  it("supports direct CSS split containers via attachMaps(leftDiv, rightDiv)", async () => {
    document.body.innerHTML = `<honua-swipe id="sw" position="60"></honua-swipe>`;
    await flush();
    const swipe = document.querySelector<HonuaSwipeElement>("#sw")!;
    const leftEl = document.createElement("div");
    const rightEl = document.createElement("div");

    swipe.attachMaps(leftEl, rightEl);
    expect(leftEl.style.clipPath).toBe("inset(0 40% 0 0)");
    expect(rightEl.style.clipPath).toBe("inset(0 0 0 60%)");

    swipe.remove();
    expect(leftEl.style.clipPath).toBe("");
    expect(rightEl.style.clipPath).toBe("");
  });
});
