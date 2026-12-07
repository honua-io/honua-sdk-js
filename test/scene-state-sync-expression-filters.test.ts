import { expect, it } from "vitest";

import { queryFilter } from "../src/contract/query-filter.js";
import { envelope, point } from "../src/core/spatial-filter.js";
import {
  type CesiumStateSyncTarget,
  type MapLibreStateSyncTarget,
  SCENE_STATE_SYNC_KIND,
  SCENE_STATE_SYNC_SLICES,
  SCENE_STATE_SYNC_VERSION,
  type SceneStateSyncDelivery,
  type SceneStateSyncIdentity,
  type SceneStateSyncInput,
  type SceneStateSyncPort,
  compileMapLibreFilterSet,
  createCesiumStateSyncPort,
  createMapLibreStateSyncPort,
  createSceneStateSynchronizer,
  defaultSceneStateSyncMappings,
} from "../src/scene-workspace/index.js";

const SYNC_AT = "2026-07-11T12:00:00.000Z";
const SYNC_IDENTITY: SceneStateSyncIdentity = Object.freeze({
  sourceId: "live-incidents",
  schemaVersion: "v1",
  planId: "shared-ops",
});
const NEAR_PIER = queryFilter.spatial("within-distance", point(-157.8722, 21.3074), { distanceMeters: 500 });
const RECENT_TIME = queryFilter.after("updatedAt", "2026-05-05T17:00:00Z");
const TITLE_PATTERN = queryFilter.like("title", "Harbor%");

function probeMappings(renderer: "maplibre" | "cesium" | "custom"): SceneStateSyncPort["mappings"] {
  if (renderer !== "custom") return defaultSceneStateSyncMappings(renderer);
  return Object.fromEntries(
    SCENE_STATE_SYNC_SLICES.map((slice) => [
      slice,
      { inbound: "exact", outbound: "unsupported", code: `probe-${slice}`, message: "Probe port." },
    ]),
  ) as SceneStateSyncPort["mappings"];
}

function createProbePort(id: string, renderer: "maplibre" | "cesium" | "custom") {
  const listeners = new Set<(event: SceneStateSyncInput) => void>();
  const applied: SceneStateSyncDelivery[] = [];
  let sequence = 0;
  const port: SceneStateSyncPort = {
    id,
    renderer,
    mappings: probeMappings(renderer),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply(delivery) {
      applied.push(delivery);
    },
  };
  return {
    port,
    applied,
    emitFilters(filters: unknown) {
      sequence += 1;
      const event = {
        kind: SCENE_STATE_SYNC_KIND,
        version: SCENE_STATE_SYNC_VERSION,
        sequence,
        emittedAt: SYNC_AT,
        slice: "filters" as const,
        value: filters as SceneStateSyncInput["value"],
        identity: SYNC_IDENTITY,
      } as SceneStateSyncInput;
      for (const listener of listeners) listener(event);
    },
  };
}

function createFakeCesiumViewer(): CesiumStateSyncTarget {
  const entities = [
    { id: "incident-17", show: true, properties: { severity: 4, status: "open" } },
    { id: "incident-18", show: true, properties: { severity: 1, status: "closed" } },
  ];
  return {
    camera: {
      positionCartographic: { longitude: 0, latitude: 0, height: 1_000 },
      heading: 0,
      pitch: -Math.PI / 2,
      roll: 0,
      setView() {},
    },
    entities: { values: entities },
  };
}

function createFakeMapLibreTarget(): MapLibreStateSyncTarget & { readonly filters: Map<string, unknown> } {
  const filters = new Map<string, unknown>([["incidents", ["!=", "archived", true]]]);
  return {
    filters,
    getCenter: () => ({ lng: -157.858, lat: 21.307 }),
    getZoom: () => 10,
    getBearing: () => 0,
    getPitch: () => 0,
    jumpTo() {},
    on() {},
    off() {},
    getStyle: () => ({ layers: [{ id: "incidents", type: "circle", source: "live-incidents" }] }),
    getFilter: (id) => filters.get(id),
    setFilter: (id, filter) => {
      filters.set(id, filter);
    },
  };
}

it("scene state sync carries any-of, within-distance, and multi-area expression clauses", async () => {
  const map = createProbePort("map", "maplibre");
  const globe = createProbePort("globe", "cesium");
  const sync = createSceneStateSynchronizer({
    applicationId: "ops",
    ports: [map.port, globe.port],
    coalesceMs: 0,
    now: () => SYNC_AT,
  });
  const anyOf = queryFilter.or(queryFilter.eq("status", "open"), queryFilter.gte("severity", 4));
  const areas = queryFilter.or(
    queryFilter.spatial("intersects", envelope(-157.9, 21.28, -157.85, 21.32)),
    queryFilter.spatial("intersects", envelope(-157.84, 21.29, -157.8, 21.33)),
  );
  const filters = {
    "any-of": { expression: anyOf, appliesTo: ["live-incidents"] },
    nearby: { expression: NEAR_PIER },
    areas: { expression: areas },
  };
  map.emitFilters(filters);
  await sync.flush();

  expect(sync.snapshot.revision).toBe(1);
  expect(sync.snapshot.diagnostics).toEqual([]);
  expect(globe.applied[0]?.envelope.value).toEqual(filters);
  sync.dispose();
});

it("scene state sync rejects hybrid and malformed expression clauses without advancing revision", async () => {
  const map = createProbePort("map", "maplibre");
  const sync = createSceneStateSynchronizer({
    applicationId: "ops",
    ports: [map.port],
    coalesceMs: 0,
    now: () => SYNC_AT,
  });
  map.emitFilters({ hybrid: { field: "status", operator: "=", value: "open", expression: NEAR_PIER } });
  map.emitFilters({
    badDistance: {
      expression: {
        kind: "spatial",
        operator: "within-distance",
        geometry: { geometry: { x: 0, y: 0 }, geometryType: "esriGeometryPoint" },
        distanceMeters: -1,
      },
    },
  });
  map.emitFilters({ badKind: { expression: { kind: "unknown" } } });
  await sync.flush();

  expect(sync.snapshot.revision).toBe(0);
  expect(sync.snapshot.diagnostics.filter((entry) => entry.code === "stale-update")).toHaveLength(3);
  sync.dispose();
});

it("Cesium state-sync port evaluates any-of and attribute-only expression clauses", async () => {
  const viewer = createFakeCesiumViewer();
  const port = createCesiumStateSyncPort(viewer, { identity: SYNC_IDENTITY });
  const sync = createSceneStateSynchronizer({ applicationId: "app", ports: [port], coalesceMs: 0, now: () => SYNC_AT });
  const peer = createProbePort("probe", "custom");
  sync.attach(peer.port);

  const anyOf = queryFilter.or(queryFilter.eq("status", "closed"), queryFilter.gte("severity", 5));
  peer.emitFilters({ "any-of": { expression: anyOf } });
  await sync.flush();
  expect(viewer.entities?.values.map((entity) => entity.show)).toEqual([false, true]);

  const combo = queryFilter.and(
    queryFilter.isIn("status", ["open", "assigned"]),
    queryFilter.between("severity", 3, 5),
    queryFilter.not(queryFilter.isNotNull("resolvedAt")),
  );
  peer.emitFilters({ combo: { expression: combo } });
  await sync.flush();
  expect(viewer.entities?.values.map((entity) => entity.show)).toEqual([true, false]);
  expect(port.degradations).toEqual([]);
  port.dispose();
  sync.dispose();
});

it("Cesium state-sync port reports within-distance, temporal, and pattern clauses", async () => {
  const viewer = createFakeCesiumViewer();
  const port = createCesiumStateSyncPort(viewer, { identity: SYNC_IDENTITY });
  const sync = createSceneStateSynchronizer({ applicationId: "app", ports: [port], coalesceMs: 0, now: () => SYNC_AT });
  const peer = createProbePort("probe", "custom");
  sync.attach(peer.port);

  peer.emitFilters({
    severity: { field: "severity", operator: ">=", value: 3 },
    "near-pier": { expression: NEAR_PIER },
    "recent-only": { expression: RECENT_TIME },
    "title-like": { expression: TITLE_PATTERN },
    scopedAway: { expression: NEAR_PIER, appliesTo: ["other-source"] },
  });
  await sync.flush();

  expect(viewer.entities?.values.map((entity) => entity.show)).toEqual([true, false]);
  expect(port.degradations.map((entry) => entry.code)).toEqual([
    "filters-clause-not-expressible",
    "filters-clause-not-expressible",
    "filters-clause-not-expressible",
  ]);
  expect(port.degradations[0]?.message).toContain("location");
  expect(port.degradations[1]?.message).toContain("time");
  expect(port.degradations[2]?.message).toContain("text pattern");
  port.dispose();
  sync.dispose();
});

it("MapLibre state-sync port compiles an any-of group and reports a within-distance omission", async () => {
  const anyOf = queryFilter.or(queryFilter.eq("status", "open"), queryFilter.gte("severity", 4));
  const compilation = compileMapLibreFilterSet(
    { "any-of": { expression: anyOf }, nearby: { expression: NEAR_PIER } },
    "live-incidents",
  );
  expect(compilation.filter).toEqual(["all", ["any", ["==", "status", "open"], [">=", "severity", 4]]]);
  expect(compilation.omitted).toEqual([{ key: "nearby", reason: "location" }]);

  const map = createFakeMapLibreTarget();
  const port = createMapLibreStateSyncPort(map, { identity: SYNC_IDENTITY });
  const sync = createSceneStateSynchronizer({ applicationId: "app", ports: [port], coalesceMs: 0, now: () => SYNC_AT });
  const peer = createProbePort("probe", "custom");
  sync.attach(peer.port);

  peer.emitFilters({ "any-of": { expression: anyOf }, nearby: { expression: NEAR_PIER } });
  await sync.flush();

  expect(map.filters.get("incidents")).toEqual([
    "all",
    ["!=", "archived", true],
    ["any", ["==", "status", "open"], [">=", "severity", 4]],
  ]);
  expect(port.degradations[0]?.message).toContain("location");
  expect(port.degradations[0]?.message).not.toContain("undefined");
  port.dispose();
  sync.dispose();
});
