import { HonuaValidationError } from "@honua/sdk";
import { reviewReplicaConflicts } from "@honua/sdk/offline";
import { describe, expect, it } from "vitest";
import { foldIntoCreates } from "../src/edit-batches.js";
import { compileODataFilter, rowToFeature } from "../src/odata/codec.js";
import { extractFeatures } from "../src/protocols-result.js";
import { redactServerText, secretsIn } from "../src/server-redaction.js";
import { followStream } from "../src/stream-connection.js";
import { toWkt } from "../src/wkt.js";

describe("OData codec edge cases", () => {
  it.each([
    { id: 1, longitude: null, latitude: null },
    { id: 2, longitude: "", latitude: "" },
    { id: 3, longitude: "   ", latitude: "   " },
    { id: 4, longitude: false, latitude: false },
    { id: 5, longitude: 10, latitude: null },
    { id: 6, longitude: null, latitude: 20 },
  ])("does not fabricate Null Island coordinates for %j", (row) => {
    expect(rowToFeature(row).geometry).toBeNull();
  });

  it("still builds a Point for valid zero coordinates", () => {
    expect(rowToFeature({ id: 7, longitude: 0, latitude: 0 }).geometry).toEqual({
      type: "Point",
      coordinates: [0, 0],
    });
  });

  it("compiles an empty IN list to an unsatisfiable OData predicate", () => {
    expect(compileODataFilter({ op: "in", field: "status", values: [] })).toBe("1 eq 0");
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects non-finite numeric literal %s in OData filters",
    (value) => {
      expect(() => compileODataFilter({ op: "eq", field: "score", value })).toThrow(HonuaValidationError);
    },
  );
});

describe("replica conflict validation", () => {
  it.each([null, "", "   ", false, Number.NaN, -1, 1.5])(
    "rejects invalid layerId %j instead of coercing to zero",
    (layerId) => {
      expect(() => reviewReplicaConflicts([{ layerId, objectId: 1 }])).toThrow(HonuaValidationError);
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "", "   "])(
    "rejects invalid objectId %j",
    (objectId) => {
      expect(() => reviewReplicaConflicts([{ layerId: 0, objectId }])).toThrow(HonuaValidationError);
    },
  );
});

describe("edit batch folding", () => {
  it("preserves explicit geometry: null when updating a feature created in the same batch", () => {
    const folded = foldIntoCreates({
      adds: [{ type: "Feature", id: "tmp-1", geometry: { type: "Point", coordinates: [1, 2] }, properties: { a: 1 } }],
      updates: [{ type: "Feature", id: "tmp-1", geometry: null, properties: { b: 2 } }],
    });
    expect(folded.edits.adds).toEqual([{ type: "Feature", id: "tmp-1", geometry: null, properties: { a: 1, b: 2 } }]);
  });
});

describe("WKT empty geometries", () => {
  it.each([
    [{ type: "Point" as const, coordinates: [] }, "POINT EMPTY"],
    [{ type: "LineString" as const, coordinates: [] }, "LINESTRING EMPTY"],
    [{ type: "Polygon" as const, coordinates: [] }, "POLYGON EMPTY"],
    [{ type: "MultiPoint" as const, coordinates: [] }, "MULTIPOINT EMPTY"],
    [{ type: "MultiLineString" as const, coordinates: [] }, "MULTILINESTRING EMPTY"],
    [{ type: "MultiPolygon" as const, coordinates: [] }, "MULTIPOLYGON EMPTY"],
    [{ type: "GeometryCollection" as const, geometries: [] }, "GEOMETRYCOLLECTION EMPTY"],
  ])("formats empty %j as %s", (geometry, expected) => {
    expect(toWkt(geometry)).toBe(expected);
  });
});

describe("GeoServices ring extraction", () => {
  it("ignores empty hole rings when grouping multiple outer rings", () => {
    const features = extractFeatures({
      features: [
        {
          attributes: { OBJECTID: 1 },
          geometry: {
            rings: [
              [
                [0, 0],
                [0, 10],
                [10, 10],
                [10, 0],
                [0, 0],
              ],
              [
                [20, 0],
                [20, 10],
                [30, 10],
                [30, 0],
                [20, 0],
              ],
              [],
            ],
          },
        },
      ],
    });
    expect(features).toHaveLength(1);
    expect(features[0].geometry?.type).toBe("MultiPolygon");
  });
});

describe("server secret redaction", () => {
  it("extracts and redacts tokens separated by multiple whitespace characters", () => {
    const secrets = secretsIn({ Authorization: "Bearer   tok-secret-9876" });
    expect(redactServerText("rejected tok-secret-9876", secrets)).toBe("rejected [REDACTED]");
  });
});

function spyAbortListeners() {
  let added = 0;
  let removed = 0;
  const origAdd = AbortSignal.prototype.addEventListener;
  const origRemove = AbortSignal.prototype.removeEventListener;
  AbortSignal.prototype.addEventListener = function (type, listener, opts) {
    if (type === "abort") added += 1;
    return origAdd.call(this, type, listener, opts);
  };
  AbortSignal.prototype.removeEventListener = function (type, listener, opts) {
    if (type === "abort") removed += 1;
    return origRemove.call(this, type, listener, opts);
  };
  return {
    counts: () => ({ added, removed }),
    restore: () => {
      AbortSignal.prototype.addEventListener = origAdd;
      AbortSignal.prototype.removeEventListener = origRemove;
    },
  };
}

function installBrokenSocket() {
  const OriginalWebSocket = globalThis.WebSocket;
  const errorListeners = new Set<EventListener>();
  class BrokenWebSocket extends EventTarget {
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, opts?: unknown) {
      if (type === "error" && typeof listener === "function") errorListeners.add(listener);
      return super.addEventListener(type, listener, opts as AddEventListenerOptions);
    }
    close() {
      throw new Error("socket already dead");
    }
  }
  globalThis.WebSocket = BrokenWebSocket as unknown as typeof WebSocket;
  return {
    emitError: () => {
      for (const listener of errorListeners) listener(new Event("error"));
    },
    restore: () => {
      globalThis.WebSocket = OriginalWebSocket;
    },
  };
}

describe("stream socket abort listener cleanup", () => {
  it("removes the abort listener when the socket errors without firing close", async () => {
    const spy = spyAbortListeners();
    const socket = installBrokenSocket();
    try {
      const done = followStream({
        url: "wss://gis.test/stream",
        transport: { identifiesCaller: () => false } as never,
        options: { reconnect: false },
        signal: new AbortController().signal,
        cursor: () => undefined,
        moveCursor: () => {},
        receive: () => {},
        setState: () => {},
      });
      await Promise.resolve();
      socket.emitError();
      await expect(done).rejects.toThrow("WebSocket stream error");
      const { added, removed } = spy.counts();
      expect(added).toBeGreaterThan(0);
      expect(removed).toBeGreaterThanOrEqual(added);
    } finally {
      socket.restore();
      spy.restore();
    }
  });
});
