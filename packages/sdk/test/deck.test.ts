import {
  type DeckPickingInfo,
  arcLayer,
  bindDeckToContext,
  createDeckOverlay,
  createTripsAnimator,
  h3Layer,
  hexToRgba,
  hexbinLayer,
  paletteToRgba,
  quadbinLayer,
  quadbinToBBox,
  quadbinToTile,
  resolveH3Resolution,
  tileToQuadbin,
  tripsLayer,
} from "@honua/sdk/deck";
import type { Feature } from "geojson";
import { expect, it, vi } from "vitest";

it("converts hex colors & Honua editorial palettes into RGBA tuples and resolves H3/Quadbin indices", () => {
  expect(hexToRgba("#d66848")).toEqual([214, 104, 72, 255]);
  expect(hexToRgba("#0f8", 180)).toEqual([0, 255, 136, 180]);
  expect(hexToRgba("#11223380")).toEqual([17, 34, 51, 128]);
  const ink = paletteToRgba("ink-vermilion", 3, 200);
  expect(ink).toHaveLength(3);
  expect(ink[0][3]).toBe(200);
  expect(resolveH3Resolution(0)).toBe(0);
  expect(resolveH3Resolution(10)).toBe(5);
  expect(resolveH3Resolution(22)).toBe(11);
  expect(resolveH3Resolution(18, { minRes: 2, maxRes: 8, offset: 1 })).toBe(8);
  const qb = tileToQuadbin(10, 21, 6);
  expect(quadbinToTile(qb)).toEqual({ x: 10, y: 21, z: 6 });
  expect(quadbinToTile(qb.toString(16))).toEqual({ x: 10, y: 21, z: 6 });
  const [w, s, e, n] = quadbinToBBox(qb);
  expect(w).toBeLessThan(e);
  expect(s).toBeLessThan(n);
});

it("builds declarative descriptors and instantiated deck.gl layers for all 5 layer families", () => {
  const arc = arcLayer({
    data: [{ from: [-156.5, 20.8], to: [-156.3, 20.9], v: 10 }],
    getSourcePosition: (d) => d.from,
    getTargetPosition: (d) => d.to,
    valueField: "v",
    palette: "ink-vermilion",
    greatCircle: true,
    tilt: 15,
  });
  expect(arc).toMatchObject({ __honuaDeckLayer: true, type: "ArcLayer" });
  expect((arc as { props: Record<string, unknown> }).props.getTilt).toBe(15);

  const trips = tripsLayer({
    data: [{ path: [[-156.5, 20.8]], ts: [0] }],
    getPath: (d) => d.path,
    getTimestamps: (d) => d.ts,
    currentTime: 42,
    trailLength: 120,
    palette: "cyan-glow",
  });
  expect(trips).toMatchObject({ __honuaDeckLayer: true, type: "TripsLayer" });

  const h3 = h3Layer({ data: [{ h3: "85283473fffffff", count: 25 }], valueField: "count", extruded: true });
  expect(h3).toMatchObject({ __honuaDeckLayer: true, type: "H3HexagonLayer" });

  class FakeQuadbin {
    constructor(public readonly props: Record<string, unknown>) {}
  }
  const qbInst = quadbinLayer({
    data: [{ quadbin: tileToQuadbin(1, 2, 4), value: 9 }],
    valueField: "value",
    LayerCtor: FakeQuadbin,
  });
  expect(qbInst).toBeInstanceOf(FakeQuadbin);

  const hexbin = hexbinLayer({ data: [{ lng: -156.45, lat: 20.82 }], radius: 250, palette: "parchment-ochre" });
  expect(hexbin).toMatchObject({ __honuaDeckLayer: true, type: "HexagonLayer" });
});

it("animates trips frames and pauses continuous loop cleanly", () => {
  const frames: number[] = [];
  let nextCb: FrameRequestCallback | null = null;
  const anim = createTripsAnimator({
    loopLength: 100,
    speed: 50,
    onFrame: (t) => frames.push(t),
    respectReducedMotion: false,
    now: () => 0,
    raf: (cb) => {
      nextCb = cb;
      return 1;
    },
    caf: vi.fn(),
  });
  anim.start();
  expect(anim.running).toBe(true);
  nextCb?.(1000);
  expect(frames[0]).toBeCloseTo(50, 2);
  anim.seek(15);
  expect(anim.currentTime).toBe(15);
  expect(anim.toggle()).toBe(false);
  anim.dispose();
});

function createMockOverlayClass() {
  const state = { lastProps: {} as Record<string, unknown>, finalize: vi.fn() };
  class MockOverlay {
    constructor(props: Record<string, unknown>) {
      state.lastProps = props;
    }
    setProps(props: Record<string, unknown>) {
      state.lastProps = { ...state.lastProps, ...props };
    }
    pickObject = vi.fn(() => ({ object: { id: "f-2" }, index: 1 }));
    finalize = state.finalize;
  }
  return { MockOverlay, state };
}

it("attaches interleaved MapboxOverlay and binds deck layers to ExplorationContext", async () => {
  const { MockOverlay, state } = createMockOverlayClass();
  const [addControl, removeControl, selectFeature] = [vi.fn(), vi.fn(), vi.fn()];
  const mapEl = { map: { addControl, removeControl } };

  const handle = await createDeckOverlay(mapEl, { Overlay: MockOverlay, initialLayers: [] });
  expect(addControl).toHaveBeenCalledTimes(1);
  expect(state.lastProps.interleaved).toBe(true);
  expect(handle.pickObject({ x: 10, y: 20 })?.index).toBe(1);
  handle.dispose();
  expect(removeControl).toHaveBeenCalledTimes(1);
  expect(state.finalize).toHaveBeenCalledTimes(1);

  const listeners = new Set<(s: { filter: string }) => void>();
  let snap = { filter: "all" };
  const features: Feature[] = [
    { type: "Feature", id: "f-1", geometry: { type: "Point", coordinates: [-156.5, 20.8] }, properties: { v: 1 } },
    { type: "Feature", id: "f-2", geometry: { type: "Point", coordinates: [-156.4, 20.9] }, properties: { v: 9 } },
  ];
  const ctx = {
    subscribe: (fn: (s: { filter: string }) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot: () => snap,
    getVisibleFeatures: () => features,
    selectFeature,
  };
  const bound = await bindDeckToContext(mapEl, ctx, {
    buildLayers: (_s, vis) => [hexbinLayer({ data: vis, radius: 300 })],
    Overlay: MockOverlay,
  });
  expect((state.lastProps.layers as unknown[]).length).toBe(1);
  snap = { filter: "high" };
  for (const l of listeners) l(snap);
  (state.lastProps.onClick as (info: DeckPickingInfo) => void)({ object: { id: "f-2" } });
  expect(selectFeature).toHaveBeenCalledWith(features[1], { openDrawer: true });
  bound.dispose();
  expect(listeners.size).toBe(0);
});
