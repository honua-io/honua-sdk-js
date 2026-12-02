import {
  HonuaCapabilityNotSupportedError,
  type QueryExecutionPlanV1,
  type Result,
  envelope,
  executeQueryPlan,
  explainQuery,
} from "@honua/sdk-js";
import * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import {
  type MapCameraSnapshot,
  type ViewportBbox,
  bindViewportQuery,
  readCamera,
} from "../../shared/viewport-query.js";
import { SERVICE_EXPLORER_OPERATION_TIMEOUT_MS, type ServiceExplorerOperationProjection } from "./operation-model.js";

export interface ServiceExplorerControlsOptions {
  readonly onViewportRefresh: (bbox: ViewportBbox, signal: AbortSignal) => Promise<void>;
  readonly onError: (message: string) => void;
}

export interface ServiceExplorerControlsHandle {
  readonly fitResults: (result: Result<Record<string, unknown>>) => void;
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

function createTimeoutBoundedSignal(
  signal: AbortSignal,
  timeoutMs: number,
): {
  readonly signal: AbortSignal;
  readonly dispose: () => void;
} {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  if (signal.aborted) {
    controller.abort(signal.reason);
    return { signal: controller.signal, dispose: () => {} };
  }
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    controller.abort(new DOMException(`Service Explorer viewport query exceeded ${timeoutMs}ms`, "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    dispose: () => {
      globalThis.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    },
  };
}

function planViewportQuery(
  projection: ServiceExplorerOperationProjection,
  bbox: ViewportBbox,
): QueryExecutionPlanV1 | undefined {
  if (!projection.source || !projection.queryPlan) return undefined;
  try {
    return explainQuery({
      descriptor: projection.source.descriptor,
      capabilityPolicy: "strict",
      query: {
        ...projection.query,
        crs: 4326,
        spatialFilter: envelope(bbox[0], bbox[1], bbox[2], bbox[3]),
      },
    });
  } catch (error) {
    if (error instanceof HonuaCapabilityNotSupportedError) {
      return undefined;
    }
    throw error;
  }
}

/** Execute a viewport-bounded, timeout-guarded query for the active Service Explorer projection. */
export async function executeServiceExplorerViewportQuery(
  projection: ServiceExplorerOperationProjection,
  bbox: ViewportBbox,
  signal: AbortSignal,
): Promise<{ readonly plan: QueryExecutionPlanV1; readonly result: Result<Record<string, unknown>> } | undefined> {
  const plan = planViewportQuery(projection, bbox);
  if (!projection.source || !plan) return undefined;
  const bounded = createTimeoutBoundedSignal(signal, SERVICE_EXPLORER_OPERATION_TIMEOUT_MS);
  try {
    const execution = await executeQueryPlan(plan, projection.source, { signal: bounded.signal });
    return { plan, result: execution.result };
  } finally {
    bounded.dispose();
  }
}

function collectCoords(node: unknown, bounds: maplibregl.LngLatBounds): void {
  if (!Array.isArray(node)) return;
  if (node.length >= 2 && typeof node[0] === "number" && typeof node[1] === "number") {
    bounds.extend([node[0], node[1]]);
    return;
  }
  for (const child of node) collectCoords(child, bounds);
}

interface ExplorerGeometryLike {
  readonly coordinates?: unknown;
  readonly rings?: unknown;
  readonly paths?: unknown;
  readonly points?: unknown;
  readonly x?: number;
  readonly y?: number;
}

function extendFromGeometry(geom: ExplorerGeometryLike, bounds: maplibregl.LngLatBounds): void {
  if (typeof geom.x === "number" && typeof geom.y === "number") {
    bounds.extend([geom.x, geom.y]);
    return;
  }
  const nested = geom.coordinates ?? geom.rings ?? geom.paths ?? geom.points;
  if (nested !== undefined) collectCoords(nested, bounds);
}

/** Fit map camera to projected feature geometries so results never render off-screen. */
export function fitServiceExplorerBounds(map: maplibregl.Map, result: Result<Record<string, unknown>>): boolean {
  const bounds = new maplibregl.LngLatBounds();
  for (const feature of result.features) {
    const geom = feature.geometry as ExplorerGeometryLike | undefined;
    if (geom) extendFromGeometry(geom, bounds);
  }
  if (bounds.isEmpty()) return false;
  map.fitBounds(bounds, { padding: 48, maxZoom: 13, duration: 0 });
  return true;
}

function formatBboxKey(bbox: ViewportBbox): string {
  return bbox.map((v) => v.toFixed(4)).join(",");
}

/** Mount Honua Web Components controls, error status, and debounced moveend refresh. */
export function mountServiceExplorerControls(
  map: maplibregl.Map,
  options: ServiceExplorerControlsOptions,
): ServiceExplorerControlsHandle {
  const controls = mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "OpenStreetMap · Hawaii Statewide GIS · Honua Service Explorer",
    initialCenter: [-157.8583, 21.3069],
    initialZoom: 10,
    theme: "light",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap, { onError: options.onError }),
  });
  let fittedBboxKey: string | undefined;
  let userViewportQueries = 0;
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: async ({ bbox, signal }) => {
      const skip = fittedBboxKey !== undefined && formatBboxKey(bbox) === fittedBboxKey;
      fittedBboxKey = undefined;
      if (skip) return;
      userViewportQueries += 1;
      await options.onViewportRefresh(bbox, signal);
    },
    onError: (error) => options.onError(error instanceof Error ? error.message : String(error)),
  });
  return {
    fitResults: (result) => {
      if (!fitServiceExplorerBounds(map, result)) return;
      const b = map.getBounds();
      fittedBboxKey = formatBboxKey([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    },
    viewportQueryCount: () => userViewportQueries,
    getCamera: () => readCamera(map),
    dispose: () => {
      viewport.dispose();
      controls.dispose();
    },
  };
}
