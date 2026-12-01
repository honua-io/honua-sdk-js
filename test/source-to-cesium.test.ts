import { performance } from "node:perf_hooks";

import { describe, expect, it, vi } from "vitest";

import type { Query, Result, Source, SourceDescriptor } from "../src/contract/types.js";
import { capabilities } from "../src/contract/types.js";
import { canonicalStringify, explainQuery, sha256, toJsonValue } from "../src/query-planner/index.js";
import type { QueryExecutionPlanV1 } from "../src/query-planner/types.js";
import {
  type CesiumEntityCollectionTarget,
  type CesiumEntityRuntimeModule,
  type CesiumEntityTimeOptions,
  mountSourceToCesium,
  normalizeCesiumPick,
  projectSourceToCesium,
} from "../src/scene-workspace/index.js";
// Not on the barrel: the fingerprint helper is internal, and its fail-closed
// behavior is what the diff's "unfingerprintable means changed" rule rests on.
import { cesiumEntityFingerprint } from "../src/scene-workspace/source-to-cesium.js";

const descriptor: SourceDescriptor = {
  id: "Response Units",
  protocol: "geoservices-feature-service",
  locator: { url: "https://demo.honua.io/FeatureServer", serviceId: "units", layerId: 0 },
  capabilities: capabilities(["query"]),
  schema: { primaryKey: "unit_id" },
  attribution: "County response units",
};
const context = {
  sourceVersion: "snapshot-7",
  schemaVersion: "schema-3",
  authorizationScope: ["units:read"],
} as const;
const query: Query = { pagination: { limit: 100 }, includeGeometry: true, crs: 4326 };
const plan = explainQuery({
  descriptor,
  query,
  ...context,
});
const firstResult: Result<Record<string, unknown>> = {
  exceededTransferLimit: false,
  features: [
    {
      attributes: { unit_id: "medic/1", observed_at: "2026-07-10T10:00:00Z", expires_at: "2026-07-10T10:05:00Z" },
      geometry: { x: -157.8583, y: 21.3069, z: 12 },
    },
    {
      attributes: { unit_id: 2, observed_at: "invalid", expires_at: "2026-07-10T10:05:00Z" },
      geometry: { type: "Point", coordinates: [-157.8, 21.3] },
    },
    { attributes: { name: "missing-id" }, geometry: { x: -157.7, y: 21.2 } },
    { attributes: { unit_id: 4 }, geometry: { type: "MultiPoint", coordinates: [] } },
  ],
};

describe("projectSourceToCesium", () => {
  it("uses the canonical source for picking projected entities and safely handles malformed IDs", () => {
    const sourceDescriptor = { ...descriptor, id: "My Source:42" };
    const source = fakeSource([firstResult], sourceDescriptor);
    const sourcePlan = explainQuery({ descriptor: sourceDescriptor, query, ...context });
    const projection = projectSourceToCesium(source, sourcePlan, firstResult, {
      verticalDatum: "ellipsoidal-wgs84",
    });
    const entity = projection.entities[0]!;
    expect(entity.id).toBe("honua-my-source-42:s:medic%2F1");
    const options = { defaultSourceId: sourceDescriptor.id };
    expect(normalizeCesiumPick({ id: entity }, options)).toMatchObject({
      selectionTarget: { sourceId: "My Source:42", id: "medic/1" },
    });
    expect(
      normalizeCesiumPick({ id: { id: "honua-my-source-42:s:%XX", properties: { id: 98 } } }, options),
    ).toMatchObject({
      selectionTarget: { sourceId: "My Source:42", id: 98 },
    });
  });

  it("projects bounded WGS84 entities with stable identity, elevation, intervals, and fidelity diagnostics", () => {
    const source = fakeSource([firstResult]);
    const projection = projectSourceToCesium(source, plan, firstResult, {
      time: { startField: "observed_at", endField: "expires_at" },
      verticalDatum: "ellipsoidal-wgs84",
    });

    expect(projection).toMatchObject({
      strategy: "entity-query",
      sourceId: "honua-response-units",
      planId: plan.id,
      planFingerprint: plan.fingerprint,
      sourceVersion: "snapshot-7",
      schemaVersion: "schema-3",
      state: "degraded",
    });
    expect(projection.entities).toEqual([
      expect.objectContaining({
        id: "honua-response-units:s:medic%2F1",
        featureId: "medic/1",
        geometry: { kind: "point", coordinates: [-157.8583, 21.3069, 12] },
        interval: { start: "2026-07-10T10:00:00.000Z", end: "2026-07-10T10:05:00.000Z" },
      }),
    ]);
    expect(projection.diagnostics.map((entry) => [entry.code, entry.fidelity])).toEqual([
      ["strategy-selected", "exact"],
      ["identity-missing", "unsupported"],
      ["geometry-unsupported", "unsupported"],
      ["time-interval-invalid", "unsupported"],
    ]);
  });

  it("projects polygon holes and preserves them when materializing a Cesium entity", async () => {
    const hole = [
      [-157.85, 21.31],
      [-157.84, 21.31],
      [-157.84, 21.32],
      [-157.85, 21.31],
    ];
    const outer = [
      [-157.86, 21.3],
      [-157.83, 21.3],
      [-157.83, 21.33],
      [-157.86, 21.3],
    ];
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: "courtyard" }, geometry: { type: "Polygon", coordinates: [outer, hole] } }],
    };
    const source = fakeSource([result]);
    const projection = projectSourceToCesium(source, plan, result);
    expect(projection.entities[0]?.geometry).toEqual({
      kind: "polygon",
      coordinates: outer.map(([longitude, latitude]) => [longitude, latitude, 0]),
      holes: [hole.map(([longitude, latitude]) => [longitude, latitude, 0])],
    });

    const collection = fakeCollection();
    await mountSourceToCesium(collection, source, plan, { ...context, cesium: cesiumModule });
    const entity = collection.entities.get("honua-response-units:s:courtyard");
    expect(entity?.polygon).toMatchObject({ hierarchy: { positions: expect.any(Array), holes: [expect.anything()] } });
  });

  it("classifies Esri rings by winding and containment instead of ring order", () => {
    const outer = [
      [-157.86, 21.3],
      [-157.86, 21.33],
      [-157.83, 21.33],
      [-157.83, 21.3],
      [-157.86, 21.3],
    ];
    const hole = [
      [-157.85, 21.31],
      [-157.84, 21.31],
      [-157.84, 21.32],
      [-157.85, 21.32],
      [-157.85, 21.31],
    ];
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: "esri-courtyard" }, geometry: { rings: [hole, outer] } }],
    };

    const projection = projectSourceToCesium(fakeSource([result]), plan, result);
    expect(projection.entities[0]?.geometry).toEqual({
      kind: "polygon",
      coordinates: outer.map(([longitude, latitude]) => [longitude, latitude, 0]),
      holes: [hole.map(([longitude, latitude]) => [longitude, latitude, 0])],
    });
  });

  it("omits Esri multipart polygons with multiple exteriors", () => {
    const outer = (offset: number) => [
      [-157.86 + offset, 21.3],
      [-157.86 + offset, 21.31],
      [-157.85 + offset, 21.31],
      [-157.85 + offset, 21.3],
      [-157.86 + offset, 21.3],
    ];
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: "multipart" }, geometry: { rings: [outer(0), outer(0.02)] } }],
    };

    const projection = projectSourceToCesium(fakeSource([result]), plan, result);
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "geometry-unsupported", detail: { omittedFeatureCount: 1 } }),
    );
  });

  it("rejects unbounded, oversized, non-WGS84, and identity-free plans", () => {
    const source = fakeSource([firstResult]);
    const unbounded = explainQuery({ descriptor, query: { includeGeometry: true, crs: 4326 }, ...context });
    expect(() => projectSourceToCesium(source, unbounded, firstResult)).toThrowError(
      expect.objectContaining({ reason: "unsupported-plan" }),
    );
    expect(() => projectSourceToCesium(source, plan, firstResult, { maxEntities: 10 })).toThrowError(
      expect.objectContaining({ reason: "entity-limit-exceeded" }),
    );
    const webMercator = explainQuery({
      descriptor,
      query: { pagination: { limit: 10 }, includeGeometry: true, crs: 3857 },
      ...context,
    });
    expect(() => projectSourceToCesium(source, webMercator, firstResult)).toThrowError(
      expect.objectContaining({ reason: "unsupported-crs" }),
    );
    const noIdentityDescriptor = { ...descriptor, schema: undefined };
    const noIdentityPlan = explainQuery({
      descriptor: noIdentityDescriptor,
      query: { pagination: { limit: 10 }, includeGeometry: true, crs: 4326 },
      ...context,
    });
    expect(() =>
      projectSourceToCesium(fakeSource([firstResult], noIdentityDescriptor), noIdentityPlan, firstResult),
    ).toThrowError(expect.objectContaining({ reason: "invalid-option" }));
  });

  it("binds the executable remote step to the accepted canonical query", () => {
    const source = fakeSource([firstResult]);
    const mismatched = planWithStepQuery({ includeGeometry: false, crs: 3857 });
    expect(() => projectSourceToCesium(source, mismatched, firstResult)).toThrowError(
      expect.objectContaining({ reason: "invalid-plan" }),
    );
    const implicitGeometry = explainQuery({
      descriptor,
      query: { pagination: { limit: 10 }, crs: 4326 },
      ...context,
    });
    expect(() => projectSourceToCesium(source, implicitGeometry, firstResult)).toThrowError(
      expect.objectContaining({ reason: "unsupported-plan" }),
    );
  });

  it("does not guess the vertical datum for Z coordinates", () => {
    const source = fakeSource([firstResult]);
    const projection = projectSourceToCesium(source, plan, {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: 1 }, geometry: { x: -157.8, y: 21.3, z: 25 } }],
    });
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "vertical-datum-unsupported", fidelity: "unsupported" }),
    );
  });

  it("omits invalid coordinate ranges, Z values, and unclosed rings", () => {
    const source = fakeSource([firstResult]);
    const projection = projectSourceToCesium(
      source,
      plan,
      {
        exceededTransferLimit: false,
        features: [
          { attributes: { unit_id: 1 }, geometry: { x: 181, y: 21 } },
          { attributes: { unit_id: 2 }, geometry: { type: "Point", coordinates: [-157, 91] } },
          { attributes: { unit_id: 3 }, geometry: { type: "Point", coordinates: [-157, 21, Number.NaN] } },
          {
            attributes: { unit_id: 4 },
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [-158, 21],
                  [-157, 21],
                  [-157, 22],
                  [-158, 22],
                ],
              ],
            },
          },
        ],
      },
      { verticalDatum: "ellipsoidal-wgs84" },
    );
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "geometry-unsupported", detail: { omittedFeatureCount: 4 } }),
    );
  });

  it("rejects sparse line and polygon coordinate arrays without renderer effects", async () => {
    const sparseLine = new Array<unknown>(2);
    sparseLine[0] = [-157, 21];
    const sparseRing = new Array<unknown>(4);
    sparseRing[0] = [-158, 21];
    sparseRing[1] = [-157, 21];
    sparseRing[3] = [-158, 21];
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        { attributes: { unit_id: 1 }, geometry: { type: "LineString", coordinates: sparseLine } },
        { attributes: { unit_id: 2 }, geometry: { type: "Polygon", coordinates: [sparseRing] } },
        { attributes: { unit_id: 3 }, geometry: { rings: [sparseRing] } },
      ],
    };
    const source = fakeSource([result]);
    const projection = projectSourceToCesium(source, plan, result);
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "geometry-unsupported", detail: { omittedFeatureCount: 3 } }),
    );

    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, { ...context, cesium: cesiumModule });
    expect(mounted.entityIds).toEqual([]);
    expect(collection.entities.size).toBe(0);
    mounted.dispose();
  });

  it("rejects prototype-filled coordinate and attribute holes without renderer effects", async () => {
    const line = prototypeFilledArray<unknown>(2, 1, [-156, 22]);
    line[0] = [-157, 21];
    const ring = prototypeFilledArray<unknown>(4, 2, [-157, 22]);
    ring[0] = [-158, 21];
    ring[1] = [-157, 21];
    ring[3] = [-158, 21];
    const tuple = prototypeFilledArray<unknown>(2, 1, 21);
    tuple[0] = -157;
    const tags = prototypeFilledArray<unknown>(2, 1, "prototype-value");
    tags[0] = "own-value";
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        { attributes: { unit_id: 1 }, geometry: { type: "LineString", coordinates: line } },
        { attributes: { unit_id: 2 }, geometry: { type: "Polygon", coordinates: [ring] } },
        { attributes: { unit_id: 3 }, geometry: { type: "Point", coordinates: tuple } },
        { attributes: { unit_id: 4, tags }, geometry: { x: -157, y: 21 } },
      ],
    };
    const source = fakeSource([result]);
    const projection = projectSourceToCesium(source, plan, result);
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "geometry-unsupported", detail: { omittedFeatureCount: 3 } }),
    );
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "attributes-unsupported", detail: { omittedFeatureCount: 1 } }),
    );

    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, { ...context, cesium: cesiumModule });
    expect(mounted.entityIds).toEqual([]);
    expect(collection.entities.size).toBe(0);
    mounted.dispose();
  });

  it("accepts epoch milliseconds and offset-bearing millisecond ISO instants only", () => {
    const source = fakeSource([firstResult]);
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        { attributes: { unit_id: 1, start: 1_784_192_400_000, end: 1_784_192_460_000 }, geometry: { x: -157, y: 21 } },
        {
          attributes: { unit_id: 2, start: "2026-07-15T10:00:00-10:00", end: "2026-07-15T10:01:00-10:00" },
          geometry: { x: -157, y: 21 },
        },
        {
          attributes: { unit_id: 3, start: "2026-07-15T10:00:00", end: "2026-07-15T10:01:00" },
          geometry: { x: -157, y: 21 },
        },
        {
          attributes: { unit_id: 4, start: "2026-07-15T10:00:00.0001Z", end: "2026-07-15T10:01:00Z" },
          geometry: { x: -157, y: 21 },
        },
      ],
    };
    const projection = projectSourceToCesium(source, plan, result, {
      time: { startField: "start", endField: "end" },
    });
    expect(projection.entities.map((entity) => entity.featureId)).toEqual([1, 2]);
    expect(projection.entities[1]?.interval).toEqual({
      start: "2026-07-15T20:00:00.000Z",
      end: "2026-07-15T20:01:00.000Z",
    });
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "time-interval-invalid", detail: { omittedFeatureCount: 2 } }),
    );
  });

  it("projects a temporal instant as a zero-duration availability interval", async () => {
    const time: CesiumEntityTimeOptions = { instantField: "observed_at" };
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        {
          attributes: { unit_id: "instant", observed_at: "2026-07-15T10:00:00-10:00" },
          geometry: { x: -157, y: 21 },
        },
      ],
    };
    const source = fakeSource([result]);
    const projection = projectSourceToCesium(source, plan, result, { time });

    expect(projection.entities[0]?.interval).toEqual({
      start: "2026-07-15T20:00:00.000Z",
      end: "2026-07-15T20:00:00.000Z",
    });

    const collection = fakeCollection();
    await mountSourceToCesium(collection, source, plan, { ...context, cesium: cesiumModule, time });
    const entity = collection.entities.get("honua-response-units:s:instant");
    expect(entity?.availability).toMatchObject({
      intervals: [
        { options: { start: { iso: "2026-07-15T20:00:00.000Z" }, stop: { iso: "2026-07-15T20:00:00.000Z" } } },
      ],
    });
  });

  it("omits invalid temporal instants and rejects empty instant mappings", () => {
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        { attributes: { unit_id: 1, observed_at: "2026-07-15T10:00:00" }, geometry: { x: -157, y: 21 } },
        { attributes: { unit_id: 2, observed_at: "2026-07-15T10:00:00.0001Z" }, geometry: { x: -157, y: 21 } },
        { attributes: { unit_id: 3, observed_at: "not-a-timestamp" }, geometry: { x: -157, y: 21 } },
        { attributes: { unit_id: 4 }, geometry: { x: -157, y: 21 } },
      ],
    };
    const projection = projectSourceToCesium(fakeSource([result]), plan, result, {
      time: { instantField: "observed_at" },
    });
    expect(projection.entities).toEqual([]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "time-interval-invalid", detail: { omittedFeatureCount: 4 } }),
    );
    expect(() => projectSourceToCesium(fakeSource([result]), plan, result, { time: { instantField: "" } })).toThrow(
      expect.objectContaining({ reason: "invalid-option" }),
    );
  });

  it("rejects mixed and absent temporal mappings instead of preferring one variant", async () => {
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            unit_id: 1,
            observed_at: "2026-07-15T10:00:00Z",
            start: "2026-07-15T10:00:00Z",
            end: "2026-07-15T10:01:00Z",
          },
          geometry: { x: -157, y: 21 },
        },
      ],
    };
    // Untyped callers can supply both variants; the union alone cannot stop them.
    const mixed = {
      instantField: "observed_at",
      startField: "start",
      endField: "end",
    } as unknown as CesiumEntityTimeOptions;
    expect(() => projectSourceToCesium(fakeSource([result]), plan, result, { time: mixed })).toThrow(
      expect.objectContaining({ reason: "invalid-option" }),
    );
    await expect(
      mountSourceToCesium(fakeCollection(), fakeSource([result]), plan, {
        ...context,
        cesium: cesiumModule,
        time: mixed,
      }),
    ).rejects.toMatchObject({ reason: "invalid-option" });

    const empty = {} as unknown as CesiumEntityTimeOptions;
    expect(() => projectSourceToCesium(fakeSource([result]), plan, result, { time: empty })).toThrow(
      expect.objectContaining({ reason: "invalid-option" }),
    );
    expect(() =>
      projectSourceToCesium(fakeSource([result]), plan, result, {
        time: { startField: "start" } as unknown as CesiumEntityTimeOptions,
      }),
    ).toThrow(expect.objectContaining({ reason: "invalid-option" }));
  });

  it("keeps sampled positions available under both temporal mappings", () => {
    const samples = [
      { time: "2026-07-15T10:00:00Z", coordinates: [-157, 21] },
      { time: "2026-07-15T10:01:00Z", coordinates: [-157.1, 21.1] },
    ];
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            unit_id: "route",
            observed_at: "2026-07-15T10:00:00Z",
            start: "2026-07-15T10:00:00Z",
            end: "2026-07-15T10:01:00Z",
            track: samples,
          },
          geometry: { x: -157, y: 21 },
        },
      ],
    };
    const expected = [
      { time: "2026-07-15T10:00:00.000Z", coordinates: [-157, 21, 0] },
      { time: "2026-07-15T10:01:00.000Z", coordinates: [-157.1, 21.1, 0] },
    ];

    const interval = projectSourceToCesium(fakeSource([result]), plan, result, {
      time: { startField: "start", endField: "end", positionField: "track" },
    });
    expect(interval.entities[0]?.positionSamples).toEqual(expected);
    expect(interval.entities[0]?.interval).toEqual({
      start: "2026-07-15T10:00:00.000Z",
      end: "2026-07-15T10:01:00.000Z",
    });

    const instant = projectSourceToCesium(fakeSource([result]), plan, result, {
      time: { instantField: "observed_at", positionField: "track" },
    });
    expect(instant.entities[0]?.positionSamples).toEqual(expected);
    expect(instant.entities[0]?.interval).toEqual({
      start: "2026-07-15T10:00:00.000Z",
      end: "2026-07-15T10:00:00.000Z",
    });
  });

  it("materializes sampled positions through the injected Cesium runtime", async () => {
    const addSample = vi.fn();
    const runtime: CesiumEntityRuntimeModule = {
      ...cesiumModule,
      SampledPositionProperty: class {
        public addSample = addSample;
      },
    };
    const result: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            unit_id: "route",
            observed_at: "2026-07-15T10:00:00Z",
            track: [
              { time: "2026-07-15T10:00:00Z", coordinates: [-157, 21] },
              { time: "2026-07-15T10:01:00Z", coordinates: [-157.1, 21.1] },
            ],
          },
          geometry: { x: -157, y: 21 },
        },
      ],
    };
    const collection = fakeCollection();
    await mountSourceToCesium(collection, fakeSource([result]), plan, {
      ...context,
      cesium: runtime,
      time: { instantField: "observed_at", positionField: "track" },
    });

    expect(addSample).toHaveBeenCalledTimes(2);
    expect(addSample.mock.calls[0]?.[0]).toEqual({ iso: "2026-07-15T10:00:00.000Z" });
    expect(collection.entities.get("honua-response-units:s:route")?.availability).toMatchObject({
      intervals: [
        { options: { start: { iso: "2026-07-15T10:00:00.000Z" }, stop: { iso: "2026-07-15T10:00:00.000Z" } } },
      ],
    });
  });

  it("deeply snapshots caller attributes and reports incomplete fidelity truthfully", () => {
    const nested = { dispatch: { priority: 1 }, tags: ["live"] };
    const source = fakeSource([firstResult]);
    const projection = projectSourceToCesium(source, plan, {
      exceededTransferLimit: true,
      degraded: [
        { capability: "query", reason: "replica lag", protocol: descriptor.protocol, sourceId: descriptor.id },
      ],
      features: [{ attributes: { unit_id: 1, nested }, geometry: { x: -157, y: 21 } }],
    });
    nested.dispatch.priority = 9;
    nested.tags.push("changed");
    expect(projection.entities[0]?.properties.nested).toEqual({ dispatch: { priority: 1 }, tags: ["live"] });
    expect(Object.isFrozen(projection.entities[0]?.properties.nested)).toBe(true);
    expect(
      projection.diagnostics.filter((entry) => entry.severity === "warning").map((entry) => entry.fidelity),
    ).toEqual(["unsupported", "unsupported"]);
    expect(Object.isFrozen(projection.diagnostics[1]?.detail)).toBe(true);
  });

  it("rejects Date and custom attribute objects instead of exposing mutable internal slots", () => {
    class CustomAttribute {
      public constructor(public value: string) {}
    }
    const source = fakeSource([firstResult]);
    const projection = projectSourceToCesium(source, plan, {
      exceededTransferLimit: false,
      features: [
        { attributes: { unit_id: 1, status: { code: "ready" } }, geometry: { x: -157, y: 21 } },
        { attributes: { unit_id: 2, observed: new Date("2026-07-15T10:00:00Z") }, geometry: { x: -157, y: 21 } },
        { attributes: { unit_id: 3, custom: new CustomAttribute("unsafe") }, geometry: { x: -157, y: 21 } },
      ],
    });
    expect(projection.entities.map((entity) => entity.featureId)).toEqual([1]);
    expect(projection.diagnostics).toContainEqual(
      expect.objectContaining({ code: "attributes-unsupported", detail: { omittedFeatureCount: 2 } }),
    );
  });

  it("copies and freezes authorization scope in the projection receipt", () => {
    const mutablePlan = JSON.parse(JSON.stringify(plan)) as QueryExecutionPlanV1;
    const mutableScope = mutablePlan.ir.source.authorizationScope as string[];
    const projection = projectSourceToCesium(fakeSource([firstResult]), mutablePlan, firstResult, {
      verticalDatum: "ellipsoidal-wgs84",
    });
    mutableScope.push("units:write");
    expect(projection.authorizationScope).toEqual(["units:read"]);
    expect(Object.isFrozen(projection.authorizationScope)).toBe(true);
  });

  it("projects 10k point entities within the renderer-neutral projection budget", () => {
    const source = fakeSource([firstResult]);
    const largePlan = explainQuery({
      descriptor,
      query: { pagination: { limit: 10_000 }, includeGeometry: true, crs: 4326 },
      ...context,
    });
    const result = {
      exceededTransferLimit: false,
      features: Array.from({ length: 10_000 }, (_, index) => ({
        attributes: { unit_id: index },
        geometry: { x: -157.9 + index / 1_000_000, y: 21.3 },
      })),
    };
    const started = performance.now();
    const projection = projectSourceToCesium(source, largePlan, result);
    expect(projection.entities).toHaveLength(10_000);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("mountSourceToCesium", () => {
  it("reports an injected peer load failure before querying the source", async () => {
    const source = fakeSource([firstResult]);
    await expect(
      mountSourceToCesium(fakeCollection(), source, plan, {
        ...context,
        cesium: async () => {
          throw new Error("peer missing");
        },
      }),
    ).rejects.toThrowError(expect.objectContaining({ reason: "peer-unavailable", cause: expect.any(Error) }));
    expect(source.query).not.toHaveBeenCalled();
  });

  it("rejects pre-aborted and malformed peers before reading the source", async () => {
    const source = fakeSource([firstResult]);
    const loader = vi.fn(async () => cesiumModule);
    const controller = new AbortController();
    controller.abort();
    await expect(
      mountSourceToCesium(fakeCollection(), source, plan, { ...context, signal: controller.signal, cesium: loader }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(loader).not.toHaveBeenCalled();
    await expect(
      mountSourceToCesium(fakeCollection(), source, plan, {
        ...context,
        cesium: async () => ({}) as CesiumEntityRuntimeModule,
      }),
    ).rejects.toThrowError(expect.objectContaining({ reason: "peer-unavailable" }));
    expect(source.query).not.toHaveBeenCalled();
  });

  it("snapshots mutable mount options before awaiting the peer", async () => {
    const source = fakeSource([firstResult]);
    const peer = deferred<CesiumEntityRuntimeModule>();
    const options = {
      ...context,
      featureIdField: "unit_id",
      cesium: () => peer.promise,
      verticalDatum: "ellipsoidal-wgs84" as const,
    };
    const mounting = mountSourceToCesium(fakeCollection(), source, plan, options);
    options.featureIdField = "changed_after_call";
    peer.resolve(cesiumModule);
    const mounted = await mounting;
    expect(mounted.entityIds).toContain("honua-response-units:s:medic%2F1");
    mounted.dispose();
  });

  it("uses an injected lazy peer, rebuilds by stable id, and disposes idempotently", async () => {
    const nextResult: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: "medic/1" }, geometry: { x: -157.7, y: 21.2 } }],
    };
    const source = fakeSource([firstResult, nextResult]);
    const collection = fakeCollection();
    const loader = vi.fn(async () => cesiumModule);
    const mounted = await mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: loader,
      verticalDatum: "ellipsoidal-wgs84",
    });

    expect(loader).toHaveBeenCalledOnce();
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic%2F1", "honua-response-units:n:2"]);
    expect(collection.entities.get("honua-response-units:s:medic%2F1")).toMatchObject({
      position: { longitude: -157.8583, latitude: 21.3069, height: 12 },
    });

    const refreshed = await mounted.refresh();
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic%2F1"]);
    expect(Object.isFrozen(refreshed)).toBe(true);
    expect(Object.isFrozen(refreshed.diagnostics)).toBe(true);
    expect(Object.isFrozen(mounted.diagnostics)).toBe(true);
    expect(refreshed).toMatchObject({
      revision: 2,
      reused: [],
      updated: ["honua-response-units:s:medic%2F1"],
      created: [],
      disposed: ["honua-response-units:n:2"],
    });
    expect(mounted.diagnostics.map((entry) => entry.code)).toContain("incremental-update");
    expect(mounted.diagnostics.find((entry) => entry.code === "incremental-update")).toMatchObject({
      detail: {
        revision: 2,
        reusedEntityCount: 0,
        updatedEntityCount: 1,
        disposedEntityCount: 1,
        rebuildBoundary: "snapshot-membership",
      },
    });
    expect(mounted.diagnostics.at(-1)).toMatchObject({
      code: "rebuild-boundary",
      detail: { rebuildBoundary: "snapshot-membership", departedEntityCount: 1 },
    });

    mounted.dispose();
    mounted.dispose();
    expect(mounted.state).toBe("disposed");
    expect(collection.entities.size).toBe(0);
    await expect(mounted.refresh()).rejects.toThrowError(expect.objectContaining({ reason: "disposed" }));
  });

  it("cancels before renderer mutation even when the source ignores its signal", async () => {
    const pending = deferred<Result<Record<string, unknown>>>();
    const source = fakeSource([firstResult]);
    source.query.mockImplementationOnce(() => pending.promise);
    const collection = fakeCollection();
    const controller = new AbortController();
    const mounting = mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: cesiumModule,
      signal: controller.signal,
      verticalDatum: "ellipsoidal-wgs84",
    });
    await vi.waitFor(() => expect(source.query).toHaveBeenCalledOnce());
    controller.abort();
    pending.resolve(firstResult);
    await expect(mounting).rejects.toMatchObject({ name: "AbortError" });
    expect(collection.entities.size).toBe(0);
  });

  it("restores the prior entity snapshot when a refresh rebuild fails", async () => {
    const nextResult: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: 99 }, geometry: { x: -157.7, y: 21.2 } }],
    };
    const source = fakeSource([firstResult, nextResult]);
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: cesiumModule,
      verticalDatum: "ellipsoidal-wgs84",
    });
    const previousIds = mounted.entityIds;
    collection.failAddId = "honua-response-units:n:99";

    await expect(mounted.refresh()).rejects.toThrowError(
      expect.objectContaining({ reason: "renderer-mutation-failed" }),
    );
    expect(mounted.state).toBe("degraded");
    expect(mounted.entityIds).toEqual(previousIds);
    expect([...collection.entities.keys()]).toEqual(previousIds);
    expect(mounted.diagnostics.at(-1)).toMatchObject({
      code: "incremental-update-failed",
      detail: { rollbackSucceeded: true },
    });
    collection.failAddId = undefined;
    mounted.dispose();
  });

  it("cannot resurrect entities when collection listeners dispose during refresh", async () => {
    const nextResult: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [{ attributes: { unit_id: 99 }, geometry: { x: -157.7, y: 21.2 } }],
    };
    const source = fakeSource([firstResult, nextResult]);
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: cesiumModule,
      verticalDatum: "ellipsoidal-wgs84",
    });
    collection.onAdd = (id) => {
      if (id === "honua-response-units:n:99") mounted.dispose();
    };
    await expect(mounted.refresh()).rejects.toMatchObject({ name: "AbortError" });
    expect(mounted.state).toBe("disposed");
    expect(mounted.entityIds).toEqual([]);
    expect(collection.entities.size).toBe(0);
  });

  it("does not restore a snapshot when collection removal reenters disposal", async () => {
    // The refresh only removes what departed, so the reentrancy this covers is
    // reachable only when a feature actually leaves the snapshot.
    const departure: Result<Record<string, unknown>> = {
      exceededTransferLimit: false,
      features: [firstResult.features[1] as (typeof firstResult.features)[number]],
    };
    const source = fakeSource([firstResult, departure]);
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: cesiumModule,
      verticalDatum: "ellipsoidal-wgs84",
    });
    collection.onRemove = () => mounted.dispose();
    await expect(mounted.refresh()).rejects.toMatchObject({ name: "AbortError" });
    expect(mounted.state).toBe("disposed");
    expect(mounted.entityIds).toEqual([]);
    expect(collection.entities.size).toBe(0);
  });

  it("keeps failed disposal retryable and completes cleanup on a later call", async () => {
    const source = fakeSource([firstResult]);
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, source, plan, {
      ...context,
      cesium: cesiumModule,
      verticalDatum: "ellipsoidal-wgs84",
    });
    collection.failRemoveId = "honua-response-units:s:medic%2F1";
    expect(() => mounted.dispose()).toThrowError(
      expect.objectContaining({
        reason: "renderer-mutation-failed",
        message: expect.stringContaining("may be retried"),
      }),
    );
    expect(mounted.state).toBe("disposing");
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic%2F1"]);

    collection.failRemoveId = undefined;
    mounted.dispose();
    expect(mounted.state).toBe("disposed");
    expect(collection.entities.size).toBe(0);
  });
});

/**
 * The refresh diff (#1050).
 *
 * Before this, `refresh()` removed every entity it had mounted and re-added the
 * whole snapshot, so anything a host held across a refresh — a selection, a
 * tracked entity, a graphic it had adjusted — was silently discarded. These
 * cases assert the replacement contract by **object identity** against the live
 * collection, which is the only way the claim means anything.
 */
describe("mountSourceToCesium refresh diff", () => {
  const diffPlan = explainQuery({
    descriptor,
    query: { pagination: { limit: 100 }, includeGeometry: true, crs: 4326 },
    ...context,
  });

  const unit = (id: string | number, geometry: Record<string, unknown>, attributes: Record<string, unknown> = {}) => ({
    attributes: { unit_id: id, ...attributes },
    geometry,
  });

  const snapshot = (...features: ReturnType<typeof unit>[]): Result<Record<string, unknown>> => ({
    exceededTransferLimit: false,
    features,
  });

  const medic = unit("medic", { x: -157.85, y: 21.3 }, { label: "Medic" });
  const patrol = unit("patrol", {
    type: "LineString",
    coordinates: [
      [-157.86, 21.3],
      [-157.84, 21.31],
    ],
  });

  async function mount(results: readonly Result<Record<string, unknown>>[]) {
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(collection, fakeSource(results), diffPlan, {
      ...context,
      cesium: cesiumModule,
    });
    return { collection, mounted };
  }

  it("reuses the live entity of a byte-identical feature without touching it", async () => {
    const { collection, mounted } = await mount([snapshot(medic, patrol), snapshot(medic, patrol)]);
    const before = new Map(collection.entities);

    const refreshed = await mounted.refresh();

    expect(refreshed).toMatchObject({ revision: 2, updated: [], created: [], disposed: [] });
    expect(refreshed.reused).toEqual(["honua-response-units:s:medic", "honua-response-units:s:patrol"]);
    // Nothing crossed a boundary, so nothing is reported as having crossed one.
    expect(refreshed.rebuildBoundaries).toEqual([]);
    expect(mounted.rebuildBoundaries).toEqual([]);
    for (const [id, entity] of before) {
      expect(collection.entities.get(id), `entity ${id} must be the same object`).toBe(entity);
    }
    expect(mounted.diagnostics.find((entry) => entry.code === "incremental-update")).toMatchObject({
      detail: { reusedEntityCount: 2, rebuildBoundary: "none" },
    });
    // A refresh that changed nothing must not report a rebuild boundary at all.
    expect(mounted.diagnostics.some((entry) => entry.code === "rebuild-boundary")).toBe(false);
    mounted.dispose();
  });

  it("updates a changed feature in place, so the host's entity reference survives", async () => {
    const moved = unit("medic", { x: -157.7, y: 21.2 }, { label: "Medic" });
    const { collection, mounted } = await mount([snapshot(medic, patrol), snapshot(moved, patrol)]);
    const live = collection.entities.get("honua-response-units:s:medic");
    const untouched = collection.entities.get("honua-response-units:s:patrol");
    const graphics = live?.point;
    const properties = live?.properties;

    const refreshed = await mounted.refresh();

    expect(refreshed).toMatchObject({
      updated: ["honua-response-units:s:medic"],
      reused: ["honua-response-units:s:patrol"],
      created: [],
      disposed: [],
    });
    // The same `Entity` object, carrying the new position.
    expect(collection.entities.get("honua-response-units:s:medic")).toBe(live);
    expect(live?.position).toEqual({ longitude: -157.7, latitude: 21.2, height: 0 });
    // Only the facet that moved was written: the point graphic and the property
    // bag are the same objects the mount created.
    expect(live?.point).toBe(graphics);
    expect(live?.properties).toBe(properties);
    expect(collection.entities.get("honua-response-units:s:patrol")).toBe(untouched);
    expect(refreshed.rebuildBoundaries).toEqual([
      expect.objectContaining({
        entityId: "honua-response-units:s:medic",
        boundary: "entity-configuration",
        incremental: false,
        preserved: true,
      }),
    ]);
    mounted.dispose();
  });

  it("writes only the attribute facet when a feature's geometry is unchanged", async () => {
    const relabelled = unit("medic", { x: -157.85, y: 21.3 }, { label: "Medic 1" });
    const { collection, mounted } = await mount([snapshot(medic), snapshot(relabelled)]);
    const live = collection.entities.get("honua-response-units:s:medic");
    const position = live?.position;

    await mounted.refresh();

    expect(collection.entities.get("honua-response-units:s:medic")).toBe(live);
    expect(live?.properties).toMatchObject({ label: "Medic 1" });
    expect(live?.position, "an unchanged geometry must not be rewritten").toBe(position);
    mounted.dispose();
  });

  it("rewrites polyline vertices on the graphic Cesium already owns", async () => {
    const rerouted = unit("patrol", {
      type: "LineString",
      coordinates: [
        [-157.86, 21.3],
        [-157.83, 21.32],
      ],
    });
    const { collection, mounted } = await mount([snapshot(patrol), snapshot(rerouted)]);
    const live = collection.entities.get("honua-response-units:s:patrol");
    const graphic = live?.polyline as Record<string, unknown> | undefined;

    await mounted.refresh();

    expect(collection.entities.get("honua-response-units:s:patrol")).toBe(live);
    // The `PolylineGraphics` Cesium constructed is kept — only its positions move —
    // so a width or material the host set on it is not clobbered.
    expect(live?.polyline).toBe(graphic);
    expect((graphic?.positions as unknown[]).at(-1)).toEqual({ longitude: -157.83, latitude: 21.32, height: 0 });
    mounted.dispose();
  });

  it("replaces the entity when a feature's geometry kind changes", async () => {
    const promoted = unit("medic", {
      type: "LineString",
      coordinates: [
        [-157.85, 21.3],
        [-157.84, 21.31],
      ],
    });
    const { collection, mounted } = await mount([snapshot(medic), snapshot(promoted)]);
    const live = collection.entities.get("honua-response-units:s:medic");

    const refreshed = await mounted.refresh();

    expect(refreshed).toMatchObject({
      created: ["honua-response-units:s:medic"],
      disposed: ["honua-response-units:s:medic"],
      updated: [],
      reused: [],
    });
    expect(collection.entities.get("honua-response-units:s:medic")).not.toBe(live);
    expect(collection.entities.get("honua-response-units:s:medic")).toMatchObject({ polyline: expect.anything() });
    expect(refreshed.rebuildBoundaries).toEqual([
      expect.objectContaining({ boundary: "entity-geometry-kind", preserved: false }),
    ]);
    mounted.dispose();
  });

  it("creates arrivals, disposes departures, and leaves the rest attached", async () => {
    const ladder = unit("ladder", { x: -157.8, y: 21.25 });
    const { collection, mounted } = await mount([snapshot(medic, patrol), snapshot(medic, ladder)]);
    const survivor = collection.entities.get("honua-response-units:s:medic");

    const refreshed = await mounted.refresh();

    expect(refreshed).toMatchObject({
      reused: ["honua-response-units:s:medic"],
      created: ["honua-response-units:s:ladder"],
      disposed: ["honua-response-units:s:patrol"],
      updated: [],
    });
    expect(collection.entities.get("honua-response-units:s:medic")).toBe(survivor);
    expect(collection.entities.has("honua-response-units:s:patrol")).toBe(false);
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic", "honua-response-units:s:ladder"]);
    expect(refreshed.rebuildBoundaries.map((report) => [report.entityId, report.boundary])).toEqual([
      ["honua-response-units:s:ladder", "entity-identity"],
      ["honua-response-units:s:patrol", "snapshot-membership"],
    ]);
    mounted.dispose();
  });

  it("preserves availability across a refresh that only moved a feature", async () => {
    const timed = (longitude: number) =>
      unit("medic", { x: longitude, y: 21.3 }, { from: "2026-03-01T00:00:00Z", to: "2026-03-01T06:00:00Z" });
    const collection = fakeCollection();
    const mounted = await mountSourceToCesium(
      collection,
      fakeSource([snapshot(timed(-157.85)), snapshot(timed(-157.7))]),
      diffPlan,
      { ...context, cesium: cesiumModule, time: { startField: "from", endField: "to" } },
    );
    const live = collection.entities.get("honua-response-units:s:medic");
    const availability = live?.availability;

    await mounted.refresh();

    expect(collection.entities.get("honua-response-units:s:medic")).toBe(live);
    expect(live?.availability, "an unchanged interval must not rebuild the availability collection").toBe(availability);
    mounted.dispose();
  });

  it("undoes in-place writes when a later arrival cannot be added", async () => {
    const moved = unit("medic", { x: -157.7, y: 21.2 }, { label: "Medic" });
    const ladder = unit("ladder", { x: -157.8, y: 21.25 });
    const { collection, mounted } = await mount([snapshot(medic), snapshot(moved, ladder)]);
    const live = collection.entities.get("honua-response-units:s:medic");
    const position = live?.position;
    const properties = live?.properties;
    collection.failAddId = "honua-response-units:s:ladder";

    await expect(mounted.refresh()).rejects.toThrowError(
      expect.objectContaining({ reason: "renderer-mutation-failed" }),
    );

    expect(mounted.state).toBe("degraded");
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic"]);
    expect(collection.entities.get("honua-response-units:s:medic")).toBe(live);
    expect(live?.position, "the in-place write must be undone exactly").toBe(position);
    expect(live?.properties).toBe(properties);
    expect(collection.entities.has("honua-response-units:s:ladder")).toBe(false);
    expect(mounted.diagnostics.at(-1)).toMatchObject({
      code: "incremental-update-failed",
      detail: { rollbackSucceeded: true },
    });
    collection.failAddId = undefined;
    mounted.dispose();
  });

  it("keeps a departure attached when the refresh fails before it is released", async () => {
    const ladder = unit("ladder", { x: -157.8, y: 21.25 });
    const { collection, mounted } = await mount([snapshot(medic, patrol), snapshot(medic, ladder)]);
    collection.failAddId = "honua-response-units:s:ladder";

    await expect(mounted.refresh()).rejects.toThrowError(
      expect.objectContaining({ reason: "renderer-mutation-failed" }),
    );

    // Departures are released last precisely so a failure cannot leave a hole.
    expect([...collection.entities.keys()]).toEqual(["honua-response-units:s:medic", "honua-response-units:s:patrol"]);
    expect(mounted.entityIds).toEqual(["honua-response-units:s:medic", "honua-response-units:s:patrol"]);
    collection.failAddId = undefined;
    mounted.dispose();
  });

  it("fingerprints a projected feature order-independently and fails closed", () => {
    const item = {
      id: "entity",
      featureId: "entity",
      properties: Object.freeze({ label: "Medic", shift: "day" }),
      geometry: Object.freeze({ kind: "point" as const, coordinates: [-157.85, 21.3, 0] as const }),
    };
    const reordered = { ...item, properties: Object.freeze({ shift: "day", label: "Medic" }) };
    expect(cesiumEntityFingerprint(item)).toBe(cesiumEntityFingerprint(reordered));
    expect(cesiumEntityFingerprint({ ...item, properties: { label: "Medic", shift: "night" } })).not.toBe(
      cesiumEntityFingerprint(item),
    );
    // Unfingerprintable is treated as changed, never as reusable: the diff reads
    // `undefined` and replaces rather than reusing.
    expect(cesiumEntityFingerprint({ ...item, properties: { at: new Date() } as never })).toBeUndefined();
  });

  it("joins fingerprint facets with a NUL that no canonical JSON facet can contain", () => {
    const item = {
      id: "entity",
      featureId: "entity",
      properties: Object.freeze({ label: "Medic" }),
      geometry: Object.freeze({ kind: "point" as const, coordinates: [-157.85, 21.3, 0] as const }),
    };
    const fingerprint = cesiumEntityFingerprint(item);
    // Pinned deliberately: the separator is written `\0` in source rather than as a
    // literal U+0000, which would classify the file as binary to grep and git grep
    // (honua-io/honua-sdk-js#1332). Respelling it as a printable character would be
    // a silent collision hazard, so assert the byte itself and not just the shape.
    expect(fingerprint).toBeDefined();
    const segments = (fingerprint as string).split("\u0000");
    expect(segments).toHaveLength(3);
    expect(segments.every((segment) => segment.length > 0)).toBe(true);
    // A separator that any facet could itself contain would let two distinct
    // features share a fingerprint; canonical JSON escapes U+0000, so NUL cannot.
    expect(segments.some((segment) => segment.includes("\u0000"))).toBe(false);
    expect(JSON.stringify("\u0000")).toBe('"\\u0000"');
  });
});

const cesiumModule: CesiumEntityRuntimeModule = {
  Cartesian3: {
    fromDegrees: (longitude, latitude, height) => ({ longitude, latitude, height }),
  },
  JulianDate: { fromIso8601: (value) => ({ iso: value }) },
  TimeInterval: class {
    constructor(public readonly options: { start: unknown; stop: unknown }) {}
  },
  TimeIntervalCollection: class {
    constructor(public readonly intervals?: readonly unknown[]) {}
  },
  PolygonHierarchy: class {
    constructor(
      public readonly positions: readonly unknown[],
      public readonly holes?: readonly unknown[],
    ) {}
  },
};

function fakeSource(
  results: readonly Result<Record<string, unknown>>[],
  sourceDescriptor: SourceDescriptor = descriptor,
): Source<Record<string, unknown>> & { query: ReturnType<typeof vi.fn> } {
  let index = 0;
  const query = vi.fn(
    async (_request?: Query<Record<string, unknown>>) => results[Math.min(index++, results.length - 1)],
  );
  return {
    descriptor: sourceDescriptor,
    capabilities: sourceDescriptor.capabilities,
    query,
    queryAll: query,
    queryAggregate: vi.fn(),
  } as unknown as Source<Record<string, unknown>> & { query: ReturnType<typeof vi.fn> };
}

/**
 * A fake `EntityCollection` that models the one behaviour the refresh diff turns
 * on: Cesium's `add()` *constructs* an `Entity` from the options it is given and
 * hands that object back, so the live entity is a mutable object with its own
 * identity, not the frozen specification the adapter passed in. Preserving it
 * across a refresh is therefore an observable fact rather than a tautology.
 */
function fakeCollection(): CesiumEntityCollectionTarget & {
  entities: Map<string, Record<string, unknown>>;
  failRemoveId?: string;
  failAddId?: string;
  onAdd?: (id: string) => void;
  onRemove?: (id: string) => void;
} {
  const entities = new Map<string, Record<string, unknown>>();
  const collection = {
    entities,
    failRemoveId: undefined as string | undefined,
    failAddId: undefined as string | undefined,
    onAdd: undefined as ((id: string) => void) | undefined,
    onRemove: undefined as ((id: string) => void) | undefined,
    getById: (id: string) => entities.get(id),
    add: (entity: Readonly<Record<string, unknown>>) => {
      const id = String(entity.id);
      if (entities.has(id)) throw new Error(`duplicate ${id}`);
      if (collection.failAddId === id) throw new Error(`cannot add ${id}`);
      const live: Record<string, unknown> = { ...entity };
      entities.set(id, live);
      collection.onAdd?.(id);
      return live;
    },
    removeById: (id: string) => {
      if (collection.failRemoveId === id) throw new Error(`cannot remove ${id}`);
      const removed = entities.delete(id);
      if (removed) collection.onRemove?.(id);
      return removed;
    },
  };
  return collection;
}

function planWithStepQuery(query: Readonly<Query<Record<string, unknown>>>): QueryExecutionPlanV1 {
  const replacement = explainQuery({ descriptor, query, ...context });
  const changed = {
    ...plan,
    steps: replacement.steps,
  } as QueryExecutionPlanV1;
  const { id: _id, fingerprint: _fingerprint, ...unsigned } = changed;
  const fingerprint = sha256(canonicalStringify(toJsonValue(unsigned)));
  return {
    ...changed,
    id: `plan_${fingerprint.slice("sha256:".length, "sha256:".length + 16)}`,
    fingerprint,
  };
}

function prototypeFilledArray<T>(length: number, inheritedIndex: number, inheritedValue: T): T[] {
  const value = new Array<T>(length);
  const prototype = Object.create(Array.prototype) as T[];
  Object.defineProperty(prototype, inheritedIndex, {
    value: inheritedValue,
    configurable: true,
  });
  Object.setPrototypeOf(value, prototype);
  return value;
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}
