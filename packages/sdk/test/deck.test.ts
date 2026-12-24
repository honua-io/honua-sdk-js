import { HonuaCapabilityNotSupportedError } from "@honua/sdk";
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

function createMockExplorationContext(selectFeature: ReturnType<typeof vi.fn>) {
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
  return {
    ctx,
    features,
    listeners,
    emit: (next: { filter: string }) => {
      snap = next;
      for (const l of listeners) l(snap);
    },
  };
}

class FakeHexagonLayer {
  constructor(public readonly props: Record<string, unknown>) {}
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

  const { ctx, features, listeners, emit } = createMockExplorationContext(selectFeature);
  const bound = await bindDeckToContext(mapEl, ctx, {
    buildLayers: (_s, vis) => [hexbinLayer({ data: vis, radius: 300 })],
    Overlay: MockOverlay,
    layers: { HexagonLayer: FakeHexagonLayer },
  });
  const initialLayers = state.lastProps.layers as unknown[];
  expect(initialLayers).toHaveLength(1);
  expect(initialLayers[0]).toBeInstanceOf(FakeHexagonLayer);
  emit({ filter: "high" });
  (state.lastProps.onClick as (info: DeckPickingInfo) => void)({ object: { id: "f-2" } });
  expect(selectFeature).toHaveBeenCalledWith(features[1], { openDrawer: true });
  bound.dispose();
  expect(listeners.size).toBe(0);
});

it("throws HonuaCapabilityNotSupportedError instead of silently passing raw DeckLayerDescriptor objects when layers kit is missing", async () => {
  const { MockOverlay } = createMockOverlayClass();
  const mapEl = { map: { addControl: vi.fn(), removeControl: vi.fn() } };

  await expect(
    createDeckOverlay(mapEl, {
      Overlay: MockOverlay,
      initialLayers: [
        arcLayer({
          data: [{ from: [0, 0], to: [1, 1] }],
          getSourcePosition: (d) => d.from,
          getTargetPosition: (d) => d.to,
        }),
      ],
    }),
  ).rejects.toThrow(HonuaCapabilityNotSupportedError);

  const handle = await createDeckOverlay(mapEl, { Overlay: MockOverlay, initialLayers: [] });
  expect(() =>
    handle.setLayers([quadbinLayer({ data: [{ quadbin: tileToQuadbin(1, 2, 4), v: 1 }], valueField: "v" })]),
  ).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => handle.setLayers([hexbinLayer({ data: [{ lng: 0, lat: 0 }] })])).toThrow(/HexagonLayer/);
  handle.dispose();
});

interface StrictPickingInfo {
  object?: unknown;
  index: number;
  layer: { id: string } | null;
  coordinate?: number[];
  x: number;
  y: number;
}
interface StrictLayerBase {
  readonly id: string;
}
interface StrictMapboxOverlayProps {
  interleaved?: boolean;
  layers?: (StrictLayerBase | null | false | undefined)[];
  onClick?: (info: StrictPickingInfo, event: { type: string }) => void;
  onHover?: (info: StrictPickingInfo, event: { type: string }) => void;
}
class StrictMapboxOverlay {
  public lastProps: StrictMapboxOverlayProps;
  constructor(props: StrictMapboxOverlayProps) {
    this.lastProps = props;
  }
  setProps(props: StrictMapboxOverlayProps): void {
    this.lastProps = { ...this.lastProps, ...props };
  }
  pickObject(_params: { x: number; y: number; radius?: number; layerIds?: string[] }): StrictPickingInfo | null {
    return { index: 0, layer: null, x: 0, y: 0 };
  }
  finalize(): void {}
}
interface StrictArcProps<D = unknown> {
  id?: string;
  data?: readonly D[];
  getSourcePosition?: (d: D) => readonly number[];
  getTargetPosition?: (d: D) => readonly number[];
}
class StrictArcLayer<D = unknown> implements StrictLayerBase {
  public readonly id: string;
  constructor(...propObjects: StrictArcProps<D>[]) {
    this.id = propObjects[0]?.id ?? "arc";
  }
}
interface StrictPolygonProps<D = unknown> {
  id?: string;
  data?: readonly D[];
  getPolygon?: (d: D) => readonly (readonly number[])[];
}
class StrictPolygonLayer<D = unknown> implements StrictLayerBase {
  public readonly id: string;
  constructor(...propObjects: StrictPolygonProps<D>[]) {
    this.id = propObjects[0]?.id ?? "poly";
  }
}

it("accepts strict @deck.gl/mapbox v9 MapboxOverlay and @deck.gl v9 layer classes with zero type casts", async () => {
  const mapEl = { map: { addControl: vi.fn(), removeControl: vi.fn() } };
  const handle = await createDeckOverlay(mapEl, {
    Overlay: StrictMapboxOverlay,
    layers: { ArcLayer: StrictArcLayer, PolygonLayer: StrictPolygonLayer },
    initialLayers: [
      arcLayer({
        id: "strict-arc",
        data: [{ from: [0, 0], to: [1, 1] }],
        getSourcePosition: (d) => d.from,
        getTargetPosition: (d) => d.to,
      }),
      quadbinLayer({
        id: "strict-qb",
        data: [{ quadbin: tileToQuadbin(1, 2, 4), value: 5 }],
        valueField: "value",
      }),
      new StrictArcLayer({ id: "direct-instance", data: [] }),
    ],
  });

  const overlay = handle.overlay as StrictMapboxOverlay;
  expect(overlay.lastProps.layers).toHaveLength(3);
  expect(overlay.lastProps.layers?.[0]).toBeInstanceOf(StrictArcLayer);
  expect(overlay.lastProps.layers?.[1]).toBeInstanceOf(StrictPolygonLayer);
  expect(overlay.lastProps.layers?.[2]).toBeInstanceOf(StrictArcLayer);
  expect(handle.pickObject({ x: 1, y: 2 })?.layer).toBeNull();
  handle.dispose();
});

it("resolves constructors for layer descriptors added via setLayers() even when omitted from initialLayers", async () => {
  class MockArc {
    constructor(public readonly props: Record<string, unknown>) {}
  }
  class MockPoly {
    constructor(public readonly props: Record<string, unknown>) {}
  }
  class MockHex {
    constructor(public readonly props: Record<string, unknown>) {}
  }
  vi.doMock("@deck.gl/layers", () => ({ ArcLayer: MockArc, PolygonLayer: MockPoly }));
  vi.doMock("@deck.gl/aggregation-layers", () => ({ HexagonLayer: MockHex }));
  try {
    const { MockOverlay, state } = createMockOverlayClass();
    const mapEl = { map: { addControl: vi.fn(), removeControl: vi.fn() } };
    const handle = await createDeckOverlay(mapEl, { Overlay: MockOverlay, initialLayers: [] });

    handle.setLayers([
      arcLayer({
        id: "late-arc",
        data: [{ from: [0, 0], to: [1, 1] }],
        getSourcePosition: (d) => d.from,
        getTargetPosition: (d) => d.to,
      }),
      quadbinLayer({ id: "late-qb", data: [{ quadbin: tileToQuadbin(1, 2, 4), value: 5 }], valueField: "value" }),
      hexbinLayer({ id: "late-hex", data: [{ lng: 0, lat: 0 }] }),
    ]);

    const applied = state.lastProps.layers as unknown[];
    expect(applied).toHaveLength(3);
    expect(applied[0]).toBeInstanceOf(MockArc);
    expect(applied[1]).toBeInstanceOf(MockPoly);
    expect(applied[2]).toBeInstanceOf(MockHex);
    handle.dispose();
  } finally {
    vi.doUnmock("@deck.gl/layers");
    vi.doUnmock("@deck.gl/aggregation-layers");
  }
});

const CELL = tileToQuadbin(1, 2, 4);

it.each<[string, readonly object[], (rows: any, onRowsSkipped: (count: number) => void) => unknown]>([
  [
    "h3Layer",
    [{ h3: "85283473fffffff", n: 0 }, { h3: "85283473fffffff", n: null }, { h3: "85283473fffffff", n: "" }, { n: 5 }],
    (data, onRowsSkipped) => h3Layer({ data, valueField: "n", extruded: true, onRowsSkipped }),
  ],
  [
    "quadbinLayer",
    [{ quadbin: CELL, n: 0 }, { quadbin: CELL }, { quadbin: CELL, n: "none" }, { n: 5 }],
    (data, onRowsSkipped) => quadbinLayer({ data, valueField: "n", extruded: true, onRowsSkipped }),
  ],
  [
    "hexbinLayer",
    [{ lng: 0, lat: 0 }, { lng: 12 }, { lng: null, lat: null }, { type: "Feature", geometry: null }],
    (data, onRowsSkipped) => hexbinLayer({ data, onRowsSkipped }),
  ],
  [
    "arcLayer",
    [
      { from: [0, 0], to: [1, 1], n: 0 },
      { from: [0, 0], to: [1, 1] },
      { from: [0, 0], n: 1 },
      { to: [1, 1], n: 1 },
    ],
    (data, onRowsSkipped) =>
      arcLayer({
        data,
        getSourcePosition: (row: any) => row.from,
        getTargetPosition: (row: any) => row.to,
        valueField: "n",
        onRowsSkipped,
      }),
  ],
  [
    "tripsLayer",
    [{ path: [[0, 0]] }, { path: [] }, { path: null }, {}],
    (data, onRowsSkipped) =>
      tripsLayer({
        data,
        getPath: (row: any) => row.path,
        getTimestamps: () => [0],
        currentTime: 0,
        onRowsSkipped,
      }),
  ],
])("%s leaves out the rows without a value or a position and reports how many", (_name, rows, build) => {
  const skipped = vi.fn();
  const drawn = (data: readonly object[]) => (build(data, skipped) as { props: { data: unknown } }).props.data;
  expect(drawn(rows)).toEqual([rows[0]]);
  expect(skipped).toHaveBeenLastCalledWith(3);
  expect(drawn(rows)).toBe(drawn(rows));
  const complete = [rows[0]];
  expect(drawn(complete)).toBe(complete);
  expect(skipped).toHaveBeenLastCalledWith(0);
});
