import { describe, expect, it, vi } from "vitest";
import {
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type Result,
  type SourceDescriptor,
} from "../src/contract/types.js";
import type { MountedMap } from "../src/kernel/renderer.js";
import { explainQuery } from "../src/query-planner/planner.js";
import { maplibreRenderer } from "../src/runtime/index.js";
import { FakeMap, connectMountFixture, emptyResult, fixture } from "./helpers/kernel-mount-fixtures.js";

class RemoveAfterCallbackMap extends FakeMap {
  override emit(event: string): void {
    const registered = this.listeners.get(event);
    for (const listener of [...(registered ?? [])]) {
      listener();
      registered?.delete(listener);
    }
  }
}

interface Incident {
  readonly id: number;
  readonly status: string;
}
const incidentDescriptor: SourceDescriptor = {
  id: "incidents",
  protocol: "ogc-features",
  locator: { url: "https://features.example.test/ogc", collectionId: "incidents" },
  capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  schema: {
    primaryKey: "id",
    fields: [
      { name: "id", type: "esriFieldTypeInteger" },
      { name: "status", type: "esriFieldTypeString" },
    ],
  },
};

function boundedIncidentQuery() {
  let status = "open";
  let releaseQuery!: () => void;
  const queryGate = new Promise<void>((resolve) => {
    releaseQuery = resolve;
  });
  const query = vi.fn(async (request?: Query<Incident>) => {
    expect(request?.pagination?.limit).toBe(10_000);
    expect(request?.includeGeometry).toBe(true);
    if (status === "closed") await queryGate;
    return {
      features: [
        {
          attributes: { id: 1, status },
          geometry: { type: "Point", coordinates: [-157.8, 21.3] },
        },
      ],
      exceededTransferLimit: false,
    } satisfies Result<Incident>;
  });
  return {
    query,
    requestClosedIncidents() {
      status = "closed";
    },
    releaseQuery,
  };
}

async function refreshBoundedFeatureQuery() {
  const { query, requestClosedIncidents, releaseQuery } = boundedIncidentQuery();
  const { kernel, connection } = await connectMountFixture(incidentDescriptor, query);
  const isSourceLoaded = vi.fn<() => boolean | void>(() => undefined);
  const map = new RemoveAfterCallbackMap();
  Object.assign(map, { isSourceLoaded, style: { map, _checkLoaded: () => undefined } });
  const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
  expect(query).toHaveBeenCalledOnce();
  expect(mounted.diagnostics).toContainEqual(
    expect.objectContaining({ strategy: "geojson-query", code: "selected", severity: "info" }),
  );
  await observeFirstSourceFrame(mounted, map, isSourceLoaded);
  requestClosedIncidents();
  await observeRefreshedSourceFrame(mounted, { map, isSourceLoaded }, { query, releaseQuery });
  const replacement = await observeRefreshFrameFailures(mounted, map);
  await kernel.dispose();
  expect(map.getSource("honua-incidents")).toBe(replacement);
  expect(map.layers.size).toBe(0);
  expect(map.removeCount).toBe(0);
}

async function observeFirstSourceFrame(
  mounted: MountedMap,
  map: FakeMap,
  isSourceLoaded: ReturnType<typeof vi.fn<() => boolean | void>>,
) {
  const reportedReady = vi.fn();
  void mounted.ready.then(reportedReady);
  map.once("render", () => isSourceLoaded.mockReturnValue(true));
  map.emit("render");
  await vi.waitFor(() => expect(isSourceLoaded).toHaveBeenCalledWith("honua-incidents"));
  expect(map.listeners.get("render")?.size).toBe(1);
  await Promise.resolve();
  expect(reportedReady).not.toHaveBeenCalled();
  map.emit("render");
  await mounted.ready;
}

async function observeRefreshedSourceFrame(
  mounted: MountedMap,
  { map, isSourceLoaded }: { map: FakeMap; isSourceLoaded: ReturnType<typeof vi.fn<() => boolean | void>> },
  queryPhase: Pick<ReturnType<typeof boundedIncidentQuery>, "query" | "releaseQuery">,
) {
  const refreshed = mounted.refresh();
  const reportedRefresh = vi.fn();
  void refreshed.then(reportedRefresh);
  await vi.waitFor(() => expect(queryPhase.query).toHaveBeenCalledTimes(2));
  expect(map.listeners.get("render")?.size ?? 0).toBe(0);
  map.emit("render");
  expect(reportedRefresh).not.toHaveBeenCalled();

  isSourceLoaded.mockReset().mockReturnValue(false);
  queryPhase.releaseQuery();
  const refreshedPayload = { data: { features: [{ properties: { id: 1, status: "closed" } }] } };
  await vi.waitFor(() => expect(map.getSource("honua-incidents")).toMatchObject(refreshedPayload));
  map.emit("render");
  await vi.waitFor(() => expect(isSourceLoaded).toHaveBeenCalledWith("honua-incidents"));
  expect(map.listeners.get("render")?.size).toBe(1);
  await Promise.resolve();
  expect(reportedRefresh).not.toHaveBeenCalled();
  map.once("render", () => isSourceLoaded.mockReturnValue(true));
  map.emit("render");
  map.emit("render");
  await refreshed;
  expect(queryPhase.query).toHaveBeenCalledTimes(2);
}

async function observeRefreshFrameFailures(mounted: MountedMap, map: FakeMap) {
  const repaint = vi.spyOn(map, "triggerRepaint").mockImplementationOnce(() => {
    throw new Error("Repaint failed");
  });
  await expect(mounted.refresh()).rejects.toThrow("Repaint failed");
  expect(map.listeners.get("render")?.size ?? 0).toBe(0);
  repaint.mockRestore();

  const finalRefresh = mounted.refresh();
  const rejectedRefresh = expect(finalRefresh).rejects.toThrow('Mounted source "honua-incidents" changed');
  await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
  const replacement = {};
  map.sources.set("honua-incidents", replacement);
  map.emit("render");
  await rejectedRefresh;
  return replacement;
}

function useFreshArtifactFacades(map: FakeMap) {
  const facade = (handle: unknown) => (handle ? { ...(handle as object) } : null);
  vi.spyOn(map, "getSource").mockImplementation((id) => facade(map.sources.get(id)));
  vi.spyOn(map, "getLayer").mockImplementation((id) => facade(map.layers.get(id)));
}

async function refreshWithFreshSourceFacades(isSourceLoaded: (() => true) | undefined) {
  const descriptor: SourceDescriptor = {
    id: "facades",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test/ogc", collectionId: "facades" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  let reading = 1;
  const query = vi.fn(
    async () =>
      ({
        features: [{ attributes: { reading }, geometry: { type: "Point", coordinates: [0, 0] } }],
        exceededTransferLimit: false,
      }) satisfies Result<Record<string, unknown>>,
  );
  const { connection, kernel } = await connectMountFixture(descriptor, query);
  const map = new FakeMap();
  Object.assign(map, { isSourceLoaded, style: { map, _checkLoaded: () => undefined } });
  useFreshArtifactFacades(map);
  try {
    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    map.emit("render");
    await mounted.ready;
    reading = 2;
    const refresh = mounted.refresh();
    // Keep the original rejection observed while waiting for a frame subscription.
    void refresh.catch(() => undefined);
    await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
    map.emit("render");
    await refresh;
    expect(query).toHaveBeenCalledTimes(2);
    expect(map.sources.get("honua-facades")).toMatchObject({
      data: { features: [{ properties: { reading: 2 } }] },
    });
  } finally {
    await kernel.dispose();
  }
  expect(map.sources.size).toBe(0);
  expect(map.layers.size).toBe(0);
}

function observeSettlement(promise: Promise<unknown>) {
  let settled = false;
  const markSettled = () => {
    settled = true;
  };
  void promise.then(markSettled, markSettled);
  return () => settled;
}

function deferredRefreshQuery() {
  const result = emptyResult<Record<string, unknown>>();
  let finishQuery!: (value: typeof result) => void;
  const response = new Promise<typeof result>((resolve) => {
    finishQuery = resolve;
  });
  const query = vi
    .fn(async () => result)
    .mockImplementationOnce(async () => result)
    .mockImplementationOnce(() => response);
  return { query, finishQuery: () => finishQuery(result) };
}

async function rejectRefreshAfterReplacement() {
  const descriptor: SourceDescriptor = {
    id: "replaced",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test/ogc", collectionId: "replaced" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const { query, finishQuery } = deferredRefreshQuery();
  const { connection, kernel } = await connectMountFixture(descriptor, query);
  const map = new FakeMap();
  Object.assign(map, { isSourceLoaded: () => true, style: { map: new FakeMap(), _checkLoaded: () => undefined } });
  const replacement = { setData: vi.fn() };
  const sourceId = "honua-replaced";
  const replacementLayer = { id: `${sourceId}-features-point`, source: sourceId };
  try {
    const mounted = await connection.mount(map, { renderer: maplibreRenderer({}) });
    map.emit("render");
    await mounted.ready;
    const refresh = mounted.refresh();
    const refreshSettled = observeSettlement(refresh);
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(map.layers.has(replacementLayer.id)).toBe(true);
    map.sources.set(sourceId, replacement);
    map.layers.set(replacementLayer.id, replacementLayer);
    finishQuery();
    await vi.waitFor(() => expect(refreshSettled() || map.listeners.get("render")?.size === 1).toBe(true));
    map.emit("render");
    await expect(refresh).rejects.toThrow(/Mounted source "honua-replaced"/);
    expect(replacement.setData).not.toHaveBeenCalled();
  } finally {
    finishQuery();
    await kernel.dispose();
  }
  expect(map.getSource(sourceId)).toBe(replacement);
  expect([...map.layers.values()]).toEqual([replacementLayer]);
}

async function mountWhileOtherSourcesLoad() {
  const descriptor: SourceDescriptor = {
    id: "stations",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test/ogc", collectionId: "stations" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const map = new FakeMap();
  Object.assign(map, { isStyleLoaded: undefined });
  const { source } = fixture(descriptor, async () => {
    map.fullyLoaded = false;
    return emptyResult<Record<string, unknown>>();
  });
  const controller = new AbortController();
  const mounting = maplibreRenderer({}).mount(map, {
    source,
    ownership: "borrowed",
    signal: controller.signal,
    queryIntent: "default",
    execution: {},
    planQuery: async () =>
      explainQuery({
        descriptor,
        query: { pagination: { limit: 100 } },
      }),
  });
  void mounting.catch(() => undefined);
  try {
    await vi.waitFor(() => expect(map.listeners.get("render")?.size).toBe(1));
    const mounted = await mounting;
    map.emit("render");
    await mounted.ready;
    expect(map.fullyLoaded).toBe(false);
    await mounted.dispose();
  } finally {
    controller.abort();
  }
}

describe("connection MapLibre mount", () => {
  it(
    "lazily plans and executes one bounded feature query, then refreshes through the same handle",
    refreshBoundedFeatureQuery,
  );
  it.each([undefined, () => true])(
    "accepts fresh source facades with readiness probe %s",
    refreshWithFreshSourceFacades,
  );
  it(
    "does not write a query response to a replacement source or remove a replacement layer",
    rejectRefreshAfterReplacement,
  );
  it("does not wait for host-wide loading to finish after a structural GeoJSON query", mountWhileOtherSourcesLoad);
});
