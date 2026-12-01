import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LOW_CONFIDENCE_COLOR,
  type DeckGlHexbinRequest,
  createDeckGlAdapter,
  projectDeckGlHexbins,
} from "../src/deckgl/index.js";

class Layer {
  readonly id: string;
  constructor(readonly props: Readonly<Record<string, unknown>>) {
    this.id = props.id as string;
  }
}

function adapter(limits = {}) {
  return createDeckGlAdapter({ peers: { ScatterplotLayer: Layer, SolidPolygonLayer: Layer }, limits });
}

function request(): DeckGlHexbinRequest {
  return {
    layerId: "requests",
    positions: new Float64Array([0, 0, 0.00001, 0.00001, 1, 1]),
    radiusMeters: 100,
    identity: { sourceId: "county", planId: "status=open", sourceVersion: "2026-11", featureIds: [71, "72", 73n] },
  };
}

describe("bounded deck.gl hexbins", () => {
  it("independently counts a known central cell and keeps every original selection", () => {
    const result = projectDeckGlHexbins(adapter(), request());
    expect(result).toMatchObject({ aggregation: "count", execution: "cpu-bounded", inputRows: 3 });
    expect(result.bins.map((bin) => bin.count)).toEqual([2, 1]);
    expect(result.bins[0].center[0]).toBeCloseTo(0);
    expect(result.bins[0].center[1]).toBeCloseTo(0);
    expect(result.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
    expect(result.selectionsForBin(0)).toEqual([
      { sourceId: "county", planId: "status=open", sourceVersion: "2026-11", featureId: 71, rowIndex: 0 },
      { sourceId: "county", planId: "status=open", sourceVersion: "2026-11", featureId: "72", rowIndex: 1 },
    ]);
    expect(result.selectionsForBin(1)[0].featureId).toBe(73n);
    expect(result.projection.selectionForPick(0).featureId).toBe(result.bins[0].id);
  });

  it("renders closed six-sided binary polygons and count-derived RGBA colors", () => {
    const result = projectDeckGlHexbins(adapter(), { ...request(), color: (count) => [count * 10, 80, 90, 255] });
    const layer = result.projection.layer as Layer;
    const data = layer.props.data as {
      length: number;
      startIndices: number[];
      attributes: Record<string, { value: Float64Array | Uint8Array }>;
    };
    expect(data.length).toBe(2);
    expect(Object.isFrozen(data.attributes)).toBe(false);
    expect(Array.from(data.startIndices)).toEqual([0, 7, 14]);
    expect(Array.from(data.attributes.getPolygon.value.slice(0, 2))).toEqual(
      Array.from(data.attributes.getPolygon.value.slice(12, 14)),
    );
    expect(Array.from(data.attributes.getFillColor.value.slice(0, 4))).toEqual([20, 80, 90, 255]);
    expect(result.projection.gpuContract).toMatchObject({
      peer: "SolidPolygonLayer",
      featureCount: 2,
      vertexCount: 14,
    });
  });

  it("recomputes filtered inputs and freezes identity independently of caller edits", () => {
    const input = request();
    const result = projectDeckGlHexbins(adapter(), input);
    (input.identity.featureIds as (number | string | bigint)[])[0] = 999;
    expect(result.selectionsForBin(0)[0].featureId).toBe(71);
    const filtered = projectDeckGlHexbins(adapter(), {
      ...input,
      positions: input.positions.slice(4),
      identity: { ...input.identity, planId: "status=closed", featureIds: [73n] },
    });
    expect(filtered.bins.map((bin) => bin.count)).toEqual([1]);
    expect(filtered.selectionsForBin(0)[0]).toMatchObject({ featureId: 73n, planId: "status=closed", rowIndex: 0 });
  });

  it("reads bounded identities by row without invoking a foreign iterator", () => {
    const featureIds = {
      length: 3,
      0: 71,
      1: "72",
      2: 73n,
      [Symbol.iterator]() {
        throw new Error("Foreign iterator must not run");
      },
    };
    const input = request();
    const result = projectDeckGlHexbins(adapter(), { ...input, identity: { ...input.identity, featureIds } });
    expect(result.selectionsForBin(0).map(({ featureId }) => featureId)).toEqual([71, "72"]);
    expect(result.selectionsForBin(1)[0].featureId).toBe(73n);
  });

  it("snapshots each foreign identity field once and wraps getter failures", () => {
    const input = request();
    const reads = new Map<PropertyKey, number>();
    const identity = new Proxy(input.identity, {
      get(target, key) {
        reads.set(key, (reads.get(key) ?? 0) + 1);
        if (reads.get(key)! > 1) throw new Error("Repeated identity read");
        return Reflect.get(target, key);
      },
    });
    const result = projectDeckGlHexbins(adapter(), { ...input, identity });
    expect(result.selectionsForBin(0)[0]).toMatchObject({ sourceId: "county", featureId: 71 });
    expect([...reads.values()]).toEqual([1, 1, 1, 1]);
    for (const key of ["sourceId", "planId", "sourceVersion", "featureIds"]) {
      const throwing = new Proxy(input.identity, {
        get(target, property) {
          if (property === key) throw new Error("Unreadable identity");
          return Reflect.get(target, property);
        },
      });
      expect(() => projectDeckGlHexbins(adapter(), { ...input, identity: throwing })).toThrowError(
        expect.objectContaining({ reason: "invalid-data", message: `Unable to read request.identity.${key}.` }),
      );
    }
  });

  it("accepts empty results and rejects invalid picks", () => {
    const result = projectDeckGlHexbins(adapter(), {
      ...request(),
      positions: new Float64Array(),
      identity: { ...request().identity, featureIds: [] },
    });
    expect(result.bins).toEqual([]);
    expect(result.projection.gpuContract.featureCount).toBe(0);
    for (const index of [-1, 0, 0.5, Number.NaN])
      expect(() => result.selectionsForBin(index)).toThrowError(expect.objectContaining({ reason: "invalid-data" }));
  });

  it("derives default limits from a smaller adapter budget", () => {
    const result = projectDeckGlHexbins(adapter({ maxRows: 14 }), request());
    expect(result.bins.map((bin) => bin.count)).toEqual([2, 1]);
  });

  it("rejects row, bin, vertex and byte budget overflows", () => {
    for (const limits of [{ maxRows: 2 }, { maxBins: 1 }]) {
      expect(() => projectDeckGlHexbins(adapter(), { ...request(), limits })).toThrowError(
        expect.objectContaining({ reason: "limit-exceeded" }),
      );
    }
    expect(() =>
      projectDeckGlHexbins(adapter({ maxRows: 13 }), { ...request(), limits: { maxRows: 3, maxBins: 2 } }),
    ).toThrowError(expect.objectContaining({ reason: "invalid-data" }));
    expect(() => projectDeckGlHexbins(adapter({ maxBackingBytes: 100 }), request())).toThrowError(
      expect.objectContaining({ reason: "limit-exceeded" }),
    );
  });

  it.each([Number.NaN, 0, -1, 1_000_001])("rejects invalid radius %s", (radiusMeters) => {
    expect(() => projectDeckGlHexbins(adapter(), { ...request(), radiusMeters })).toThrowError(
      expect.objectContaining({ reason: "invalid-data" }),
    );
  });

  it("rejects malformed positions, identities, colors and Mercator coordinates", () => {
    for (const positions of [
      new Float64Array([0]),
      new Float64Array([181, 0]),
      new Float64Array([0, 90]),
      new Float64Array([Number.NaN, 0]),
    ]) {
      expect(() => projectDeckGlHexbins(adapter(), { ...request(), positions })).toThrow();
    }
    expect(() =>
      projectDeckGlHexbins(adapter(), { ...request(), identity: { ...request().identity, featureIds: [1] } }),
    ).toThrow();
    expect(() => projectDeckGlHexbins(adapter(), { ...request(), color: () => [256, 0, 0, 255] })).toThrow();
  });

  it("mounts, removes and cascades idempotent disposal through the existing adapter", () => {
    const renderer = adapter();
    const result = projectDeckGlHexbins(renderer, request());
    const host = { addLayer: vi.fn(), removeLayer: vi.fn() };
    const mounted = result.projection.mount(host);
    renderer.dispose();
    mounted.dispose();
    expect(host.addLayer).toHaveBeenCalledOnce();
    expect(host.removeLayer).toHaveBeenCalledOnce();
    expect(() => projectDeckGlHexbins(renderer, request())).toThrowError(
      expect.objectContaining({ reason: "disposed" }),
    );
  });
});

/** Three cells: rows 0-2 near (0, 0), rows 3-4 near (1, 1), row 5 alone near (2, 2). */
const POSITIONS = new Float64Array([0, 0, 0.00001, 0, 0, 0.00001, 1, 1, 1.00001, 1, 2, 2]);
const ASSESSED = new Float64Array([10, 20, Number.NaN, 5, 5, 100]);
const OVER_PLAN = new Set([0, 1, 3, 5]);

function measuredRequest(overrides: Partial<DeckGlHexbinRequest> = {}): DeckGlHexbinRequest {
  return {
    layerId: "density",
    positions: POSITIONS,
    radiusMeters: 100,
    identity: { sourceId: "parcels", planId: "zoning", featureIds: [1, 2, 3, 4, 5, 6] },
    ...overrides,
  };
}

const share = {
  kind: "share",
  matches: (row: number) => OVER_PLAN.has(row),
  label: "Share of parcels over plan",
} as const;

function cells(overrides: Partial<DeckGlHexbinRequest>) {
  return projectDeckGlHexbins(adapter(), measuredRequest(overrides)).bins.map(
    ({ value, numerator, denominator, count }) => ({
      value,
      numerator,
      denominator,
      count,
    }),
  );
}

function fillColors(result: ReturnType<typeof projectDeckGlHexbins>): number[][] {
  const data = (result.projection.layer as Layer).props.data as { attributes: { getFillColor: { value: Uint8Array } } };
  const colors = data.attributes.getFillColor.value;
  return result.bins.map((_, index) => Array.from(colors.slice(index * 28, index * 28 + 4)));
}

describe("hexbin measures", () => {
  it("counts by default", () => {
    expect(cells({})).toEqual([
      { value: 3, numerator: 3, denominator: 3, count: 3 },
      { value: 2, numerator: 2, denominator: 2, count: 2 },
      { value: 1, numerator: 1, denominator: 1, count: 1 },
    ]);
  });

  it("sums a field, leaving missing values out of the denominator", () => {
    expect(
      cells({ measure: { kind: "sum", values: ASSESSED, label: "Assessed value" } }).map((cell) => cell.value),
    ).toEqual([30, 10, 100]);
  });

  it("averages a field over the valued features", () => {
    const measured = cells({ measure: { kind: "mean", values: ASSESSED, label: "Mean assessed value" } });
    expect(measured.map(({ value, denominator }) => [value, denominator])).toEqual([
      [15, 2],
      [5, 2],
      [100, 1],
    ]);
  });

  it("shares the features matching a predicate with the cell's denominator", () => {
    expect(cells({ measure: share }).map(({ numerator, denominator }) => `${numerator}/${denominator}`)).toEqual([
      "2/3",
      "1/2",
      "1/1",
    ]);
  });
});

describe("minimum count", () => {
  it("flags a one-feature cell as low confidence and fills it in the low-confidence color", () => {
    const result = projectDeckGlHexbins(adapter(), measuredRequest({ measure: share, minCount: 2 }));
    expect(result.bins.map((bin) => bin.lowConfidence)).toEqual([false, false, true]);
    expect(fillColors(result)[2]).toEqual([...DEFAULT_LOW_CONFIDENCE_COLOR]);
    expect(result.legend.lowConfidence).toEqual({
      minCount: 2,
      treatment: "flag",
      label: "Fewer than 2 features",
      color: DEFAULT_LOW_CONFIDENCE_COLOR,
    });
  });

  it("hides a low-confidence cell but keeps it in the totals and keeps selections aligned", () => {
    const result = projectDeckGlHexbins(
      adapter(),
      measuredRequest({ measure: share, minCount: 3, lowConfidence: "hide" }),
    );
    expect(result.bins.map((bin) => bin.count)).toEqual([3]);
    expect(result.hiddenBins).toBe(2);
    expect(result.selectionsForBin(0).map((selection) => selection.featureId)).toEqual([1, 2, 3]);
    expect(result.totals).toMatchObject({ count: 6, numerator: 4, denominator: 6 });
  });

  it("rejects a minimum count below one", () => {
    expect(() => projectDeckGlHexbins(adapter(), measuredRequest({ minCount: 0 }))).toThrow("minCount");
  });
});

describe("hexbin totals", () => {
  it.each([
    [{ kind: "count" } as const, { numerator: 6, denominator: 6, value: 6 }],
    [
      { kind: "sum", values: ASSESSED, label: "Assessed value" } as const,
      { numerator: 140, denominator: 5, value: 140 },
    ],
    [{ kind: "mean", values: ASSESSED, label: "Mean" } as const, { numerator: 140, denominator: 5, value: 28 }],
    [share, { numerator: 4, denominator: 6, value: 4 / 6 }],
  ])("cells add up to the layer totals for %j", (measure, expected) => {
    const result = projectDeckGlHexbins(adapter(), measuredRequest({ measure }));
    const added = result.bins.reduce((total, bin) => total + bin.numerator, 0);
    expect(added).toBe(expected.numerator);
    expect(result.totals).toEqual({ count: POSITIONS.length / 2, ...expected });
  });
});

describe("hexbin legend", () => {
  it("states the measure and the class breaks, and fills each cell from its class", () => {
    const colors = [
      [240, 240, 240, 255],
      [120, 120, 200, 255],
      [20, 20, 120, 255],
    ] as const;
    const result = projectDeckGlHexbins(
      adapter(),
      measuredRequest({ measure: share, classes: { breaks: [0.25, 0.75], colors } }),
    );
    expect(result.legend.measure).toBe("Share of parcels over plan");
    expect(result.legend.classes.map((entry) => entry.label)).toEqual(["0%–25%", "25%–75%", "75%–100%"]);
    expect(fillColors(result)).toEqual([[...colors[1]], [...colors[1]], [...colors[2]]]);
  });

  it("derives five equal-interval classes when none are given", () => {
    const result = projectDeckGlHexbins(
      adapter(),
      measuredRequest({ measure: { kind: "sum", values: ASSESSED, label: "Assessed" } }),
    );
    expect(result.legend.classes).toHaveLength(5);
    expect(result.legend.classes[0]).toMatchObject({ min: 10, label: "10–28" });
    expect(result.legend.classes.at(-1)).toMatchObject({ max: 100 });
  });
});

describe("hexbin request validation", () => {
  it.each([
    { measure: { kind: "sum", values: new Float64Array(2), label: "Short" } },
    {
      classes: {
        breaks: [2, 1],
        colors: [
          [0, 0, 0, 0],
          [0, 0, 0, 0],
          [0, 0, 0, 0],
        ],
      },
    },
    { classes: { breaks: [1], colors: [[0, 0, 0, 0]] } },
    { lowConfidenceColor: [0, 0, 0, 300] },
    {
      measure: { kind: "share", matches: () => true, label: "Share" },
      classes: {
        breaks: [1.5],
        colors: [
          [0, 0, 0, 0],
          [0, 0, 0, 0],
        ],
      },
    },
  ] as Partial<DeckGlHexbinRequest>[])("rejects %j", (overrides) => {
    expect(() => projectDeckGlHexbins(adapter(), measuredRequest(overrides))).toThrow();
  });
});
