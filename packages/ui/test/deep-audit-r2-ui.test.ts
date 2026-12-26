// @vitest-environment jsdom
import { createHonua } from "@honua/sdk";
import {
  type HonuaBasemapSwitcherElement,
  type HonuaExplorationElement,
  type HonuaIndicatorElement,
  type HonuaLayerListElement,
  type HonuaMapElement,
  type HonuaSearchElement,
  type HonuaStoryElement,
  type HonuaSwipeElement,
  createExplorationContext,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderTimeseriesChart } from "../src/elements/chart-timeseries.js";
import { drawSvgMap } from "../src/elements/map-svg.js";
import { describeGroups } from "../src/widget-metrics.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  defineHonuaElements();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("@honua/ui deep audit round 2 regressions", () => {
  it("basemap-switcher handles prototype keys without crashing and closes popover on disconnect", () => {
    const ctx = createExplorationContext({ basemap: "daylight" });
    const el = document.createElement("honua-basemap-switcher") as HonuaBasemapSwitcherElement;
    el.setAttribute("compact", "");
    el.setAttribute("presets", "constructor:Bad,toString:AlsoBad,__proto__:Proto,dark:Dark");
    el.context = ctx;
    expect(() => document.body.appendChild(el)).not.toThrow();
    expect(el.querySelectorAll("button[data-basemap]").length).toBe(4);

    // Open popover, disconnect, reconnect -> popover should start closed.
    const trigger = el.querySelector<HTMLButtonElement>(".honua-basemap-trigger")!;
    trigger.click();
    expect(el.querySelector(".honua-basemap-popover")?.hasAttribute("hidden")).toBe(false);
    el.remove();
    document.body.appendChild(el);
    expect(el.querySelector(".honua-basemap-popover")?.hasAttribute("hidden")).toBe(true);
    ctx.dispose();
  });

  it("basemap-switcher respects publish='none' on initial value and value attribute updates", () => {
    const ctx = createExplorationContext({ basemap: "daylight" });
    const el = document.createElement("honua-basemap-switcher") as HonuaBasemapSwitcherElement;
    el.setAttribute("publish", "none");
    el.setAttribute("value", "dark");
    el.context = ctx;
    document.body.appendChild(el);
    expect(ctx.getSnapshot().basemap).toBe("daylight");

    el.setAttribute("value", "satellite");
    expect(ctx.getSnapshot().basemap).toBe("daylight");
    ctx.dispose();
  });

  it("indicator raster mode ignores prototype stat keys and displays dash when stdDev is missing", () => {
    const ctx = createExplorationContext({
      rasterStats: { min: 1, max: 10, mean: 5.5, count: 100 },
    });
    const el = document.createElement("honua-indicator") as HonuaIndicatorElement;
    el.setAttribute("source-mode", "raster");
    el.setAttribute("stat", "constructor");
    el.context = ctx;
    document.body.appendChild(el);
    expect(el.querySelector(".honua-kpi-value")?.textContent).toBe("5.5");

    el.setAttribute("stat", "stddev");
    expect(el.querySelector(".honua-kpi-value")?.textContent).toBe("—");
    ctx.dispose();
  });

  it("base gn() treats empty or whitespace numeric attributes as absent, not zero", () => {
    const ctx = createExplorationContext({
      features: [
        { type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: { val: 12.345 } },
      ],
    });
    const el = document.createElement("honua-indicator") as HonuaIndicatorElement;
    el.setAttribute("stat", "mean");
    el.setAttribute("field", "val");
    el.setAttribute("decimals", "   ");
    el.context = ctx;
    document.body.appendChild(el);
    // With decimals="   " treated as null, default formatting preserves full precision (12.345), not 0 decimals (12).
    expect(el.querySelector(".honua-kpi-value")?.textContent).toBe("12.345");
    ctx.dispose();
  });

  it("story-step removes stale header when title and subtitle are removed and ignores empty numeric attrs", () => {
    const ctx = createExplorationContext({
      features: [{ type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: { a: 1 } }],
    });
    const story = document.createElement("honua-story") as HonuaStoryElement;
    story.setAttribute("mode", "manual");
    const step1 = document.createElement("honua-story-step");
    step1.setAttribute("title", "First");
    step1.setAttribute("subtitle", "Intro");
    const step2 = document.createElement("honua-story-step");
    step2.setAttribute("title", "Second");
    step2.setAttribute("zoom", "");
    story.append(step1, step2);
    story.context = ctx;
    document.body.appendChild(story);

    // Removing title and subtitle should clear the stale header node.
    expect(step1.querySelector(".honua-story-step-head")).not.toBeNull();
    step1.removeAttribute("title");
    step1.removeAttribute("subtitle");
    expect(step1.querySelector(".honua-story-step-head")).toBeNull();

    // Empty active="" attribute must not jump back to step 0 from step 1.
    story.goTo(1);
    expect(story.activeIndex).toBe(1);
    story.setAttribute("active", "");
    expect(story.activeIndex).toBe(1);

    // Step 2 with zoom="" must not publish a zoom: 0 camera.
    expect(ctx.getSnapshot().camera).toBeNull();
    ctx.dispose();
  });

  it("exploration ignores empty cam URL coordinates instead of coercing them to 0", () => {
    window.history.replaceState(null, "", "/#cam=,,5");
    const exp = document.createElement("honua-exploration") as HonuaExplorationElement;
    exp.setAttribute("sync-url", "");
    document.body.appendChild(exp);
    expect(exp.context.getSnapshot().camera).toBeNull();
    exp.remove();

    window.history.replaceState(null, "", "/#cam=10,20,6,");
    const exp2 = document.createElement("honua-exploration") as HonuaExplorationElement;
    exp2.setAttribute("sync-url", "");
    document.body.appendChild(exp2);
    expect(exp2.context.getSnapshot().camera?.pitch).toBeUndefined();
    exp2.remove();
  });

  it("exploration aborts in-flight remote source load when switching to a registered local source", async () => {
    const abortSignals: AbortSignal[] = [];
    const client = createHonua({ baseUrl: "https://example.test", fetch: () => new Promise(() => {}) });
    vi.spyOn(client, "open").mockImplementation((_loc, opts) => {
      if (opts?.signal) abortSignals.push(opts.signal);
      return new Promise(() => {});
    });
    const localName = "r2-local-switch-test";
    registerHonuaSource(localName, {
      id: localName,
      features: [{ type: "Feature", id: "local-1", geometry: { type: "Point", coordinates: [1, 2] }, properties: {} }],
    });
    try {
      const exp = document.createElement("honua-exploration") as HonuaExplorationElement;
      exp.client = client;
      exp.setAttribute("source", "https://example.test/remote.geojson");
      document.body.appendChild(exp);
      await vi.waitFor(() => {
        expect(abortSignals.length).toBe(1);
      });

      exp.setAttribute("source", localName);
      await vi.waitFor(() => {
        expect(exp.context.getSnapshot().sourceId).toBe(localName);
      });
      expect(abortSignals[0].aborted).toBe(true);
    } finally {
      unregisterHonuaSource(localName);
      await client.dispose();
    }
  });

  it("exploration share copy button preserves original label on rapid double-click", () => {
    const exp = document.createElement("honua-exploration") as HonuaExplorationElement;
    exp.setAttribute("share-toggle", "");
    document.body.appendChild(exp);
    vi.useFakeTimers();
    try {
      exp.querySelector<HTMLButtonElement>('[data-honua-toggle="share"]')!.click();
      const copyBtn = exp.querySelector<HTMLButtonElement>('[data-honua-share="link"]')!;
      expect(copyBtn.textContent).toBe("Copy Link");
      copyBtn.click();
      copyBtn.click();
      expect(copyBtn.textContent).toBe("Copied!");
      vi.advanceTimersByTime(1500);
      expect(copyBtn.textContent).toBe("Copy Link");
    } finally {
      vi.useRealTimers();
    }
  });

  it("layer-list ignores non-numeric opacity input instead of setting NaN", () => {
    const ctx = createExplorationContext({
      layers: [{ id: "roads", label: "Roads", visible: true, opacity: 0.7 }],
    });
    const el = document.createElement("honua-layer-list") as HonuaLayerListElement;
    el.context = ctx;
    document.body.appendChild(el);
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.layerOpacity = "roads";
    input.value = "not-a-number";
    el.appendChild(input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctx.getSnapshot().layers[0].opacity).toBe(0.7);
    ctx.dispose();
  });

  it("search aborts in-flight geocode when geocoder is cleared, clears stale Enter selection, and updates placeholder", async () => {
    const signals: AbortSignal[] = [];
    const el = document.createElement("honua-search") as HonuaSearchElement;
    el.setAttribute("placeholder", "Find place");
    el.geocoder = {
      geocode: async (q, opts) => {
        if (opts?.signal) signals.push(opts.signal);
        if (q === "old") return [{ label: "Old City", lng: 1, lat: 2 }];
        return new Promise(() => {});
      },
    };
    const ctx = createExplorationContext();
    el.context = ctx;
    document.body.appendChild(el);

    const input = el.querySelector<HTMLInputElement>("input")!;
    expect(input.placeholder).toBe("Find place");
    el.setAttribute("placeholder", "Search parcels");
    expect(input.placeholder).toBe("Search parcels");

    // Populate "old" result.
    input.value = "old";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 40 && signals.length < 1; i += 1) await new Promise((r) => setTimeout(r, 15));
    expect(signals.length).toBe(1);

    // Change query to "new" and press Enter immediately during debounce -> must NOT select "Old City".
    const selected: unknown[] = [];
    el.addEventListener("honua:geocode-select", (ev) => selected.push((ev as CustomEvent).detail));
    input.value = "new";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selected).toHaveLength(0);

    // Wait until "new" request starts, then clear geocoder -> must abort in-flight request.
    for (let i = 0; i < 40 && signals.length < 2; i += 1) await new Promise((r) => setTimeout(r, 15));
    expect(signals.length).toBeGreaterThanOrEqual(2);
    el.geocoder = null;
    expect(signals.at(-1)?.aborted).toBe(true);
    ctx.dispose();
  });

  it("swipe does not clear context swipe on disconnect when publish='none' and skips publishing on label changes", () => {
    const ctx = createExplorationContext();
    ctx.setSwipe({ active: true, beforeLayerId: "a", afterLayerId: "b", position: 40 });
    const el = document.createElement("honua-swipe") as HonuaSwipeElement;
    el.setAttribute("before", "a");
    el.setAttribute("after", "b");
    el.setAttribute("publish", "none");
    el.context = ctx;
    document.body.appendChild(el);
    el.remove();
    expect(ctx.getSnapshot().swipe).not.toBeNull();

    // Label attribute changes must not trigger setSwipe.
    const el2 = document.createElement("honua-swipe") as HonuaSwipeElement;
    el2.setAttribute("before", "a");
    el2.setAttribute("after", "b");
    el2.context = ctx;
    document.body.appendChild(el2);
    const spy = vi.spyOn(ctx, "setSwipe");
    el2.setAttribute("label", "Compare Years");
    el2.setAttribute("before-label", "1990");
    el2.setAttribute("after-label", "2020");
    expect(spy).not.toHaveBeenCalled();
    el2.remove();
    ctx.dispose();
  });

  it("chart-timeseries drops non-finite points and handles out-of-range timestamps without throwing", () => {
    const el = document.createElement("div");
    let painted = "";
    const ctx = createExplorationContext();
    expect(() =>
      renderTimeseriesChart({ st: "sum", l: "Trend", f: undefined, ow: "ts", xo: false, ig: false }, [
        el,
        ctx,
        ctx.getSnapshot(),
        "t",
        10,
        "ts",
        [],
        (body) => {
          painted = body;
        },
        {
          points: [
            { time: Number.NaN, value: 5, count: 1 },
            { time: 1_700_000_000_000, value: Number.POSITIVE_INFINITY, count: 1 },
            { time: 9e15, value: 10, count: 1 },
          ],
        },
        () => {},
      ]),
    ).not.toThrow();
    expect(painted).not.toContain("NaN");
    ctx.dispose();
  });

  it("map-svg skips non-finite geometry coordinates and guards non-finite bbox", () => {
    const cv = document.createElement("div");
    const ctx = createExplorationContext({
      features: [
        {
          type: "Feature",
          id: "bad-pt",
          geometry: { type: "Point", coordinates: [Number.NaN, 10] },
          properties: {},
        },
        {
          type: "Feature",
          id: "good-pt",
          geometry: { type: "Point", coordinates: [1, 2] },
          properties: {},
        },
      ],
    });
    const host = Object.assign(document.createElement("div"), {
      cx: ctx,
      glDom: { cv, tt: null, pp: null },
      ga: () => null,
      followsSlice: () => true,
      emit: () => {},
      glBridge: {
        bmK: () => "daylight",
        gViz: () => null,
        ghosts: () => [],
        sn: () => ctx.getSnapshot(),
        isDrw: () => false,
        noCk: () => false,
        dGeom: () => null,
        onPt: () => {},
        onDbl: () => {},
        onSel: () => {},
      },
    });
    expect(() => drawSvgMap(host as never, ctx.getSnapshot(), [Number.NaN, 0, 10, 10])).not.toThrow();
    expect(cv.innerHTML).not.toContain("NaN");
    expect(cv.innerHTML).toContain('data-feature-id="good-pt"');
    expect(cv.innerHTML).not.toContain('data-feature-id="bad-pt"');
    ctx.dispose();
  });

  it("map clamps non-finite swipe position instead of injecting left:NaN%", async () => {
    const ctx = createExplorationContext();
    const el = document.createElement("honua-map") as HonuaMapElement;
    el.context = ctx;
    document.body.appendChild(el);
    ctx.setSwipe({ active: true, beforeLayerId: "a", afterLayerId: "b", position: Number.NaN });
    await flush();
    expect(el.innerHTML).toContain("honua-swipe-divider");
    expect(el.innerHTML).not.toContain("left:NaN%");
    expect(el.innerHTML).toContain("left:50%");
    ctx.dispose();
  });

  it("describeGroups ignores NaN group values when computing shares", () => {
    const out = describeGroups(
      [
        { category: "A", storedValues: ["A"], count: 1, value: 40 },
        { category: "B", storedValues: ["B"], count: 1, value: Number.NaN },
        { category: "C", storedValues: ["C"], count: 1, value: 60 },
      ],
      { activeFilter: null, field: "cat", colorOf: () => "#000" },
    );
    const a = out.find((g) => g.category === "A")!;
    const c = out.find((g) => g.category === "C")!;
    expect(a.share).toBeCloseTo(0.4, 5);
    expect(c.share).toBeCloseTo(0.6, 5);
  });
});
