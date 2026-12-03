import type { HonuaMap } from "../map/honua-map.js";
import type { HonuaStyleSpecification } from "../style/specification.js";
import type { HonuaMapDocument } from "./map-package.js";
import type { HonuaRuntimeEvent, MaplibreMap } from "./runtime.js";
import {
  materializeRuntimeLayer,
  materializeRuntimeSource,
  materializeStyleValue,
  protocolForSource,
  rendererRuntimeDiagnosticError,
  resolveRuntimeBeforeId,
  sourceContextForLayer,
  throwRuntimeDiagnostics,
  validateRuntimeLayer,
  validateRuntimeSource,
} from "./style-interactions.js";
import type {
  RuntimeLayerOrder,
  RuntimeLayerSpecification,
  RuntimeLayerUpdate,
  RuntimeSourceSpecification,
} from "./style-interactions.js";
import type { RuntimeStyleSpecValidationMode } from "./style-spec-validation.js";

export interface RuntimeStyleMutationContext {
  readonly map: MaplibreMap;
  readonly honuaMap: HonuaMap;
  readonly composedStyle: HonuaStyleSpecification;
  readonly mapPackage: HonuaMapDocument;
  readonly styleSpecValidationMode: RuntimeStyleSpecValidationMode;
}

export function addRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  source: RuntimeSourceSpecification,
): HonuaStyleSpecification {
  const spec = materializeRuntimeSource(source);
  const diagnostics = [
    ...(Object.hasOwn(ctx.composedStyle.sources, sourceId)
      ? [
          {
            code: "source-duplicate",
            severity: "error" as const,
            message: `Source "${sourceId}" already exists.`,
            path: `sources.${sourceId}`,
            sourceId,
            protocol: spec.type,
          },
        ]
      : []),
    ...validateRuntimeSource(sourceId, spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "addSource",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot add source "${sourceId}".`);

  const nextStyle: HonuaStyleSpecification = {
    ...ctx.composedStyle,
    sources: { ...ctx.composedStyle.sources, [sourceId]: spec },
  };

  try {
    ctx.honuaMap.addSource(sourceId, spec);
    try {
      applyRendererSourceAdd(ctx.map, sourceId, { source: spec, nextStyle });
    } catch (error) {
      ctx.honuaMap.removeSource(sourceId);
      throw error;
    }
    return nextStyle;
  } catch (error) {
    if (error instanceof Error && error.name === "HonuaRuntimeDiagnosticError") throw error;
    throw rendererRuntimeDiagnosticError(
      `addSource("${sourceId}") failed`,
      {
        code: "source-add-failed",
        message: errorMessage(error),
        path: `sources.${sourceId}`,
        sourceId,
        protocol: spec.type,
      },
      error,
    );
  }
}

export function updateRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  source: RuntimeSourceSpecification,
): HonuaStyleSpecification {
  const previous = ctx.composedStyle.sources[sourceId];
  const spec = materializeRuntimeSource(source);
  const diagnostics = [
    ...(!previous
      ? [
          {
            code: "source-not-found",
            severity: "error" as const,
            message: `Source "${sourceId}" does not exist.`,
            path: `sources.${sourceId}`,
            sourceId,
            protocol: spec.type,
          },
        ]
      : []),
    ...validateRuntimeSource(sourceId, spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "updateSource",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot update source "${sourceId}".`);

  const nextStyle: HonuaStyleSpecification = {
    ...ctx.composedStyle,
    sources: { ...ctx.composedStyle.sources, [sourceId]: spec },
  };

  try {
    applyUpdatedSourceToRenderer(ctx, sourceId, { spec, previous, nextStyle });
    return nextStyle;
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `updateSource("${sourceId}") failed`,
      {
        code: "source-update-failed",
        message: errorMessage(error),
        path: `sources.${sourceId}`,
        sourceId,
        protocol: spec.type,
      },
      error,
    );
  }
}

export function removeRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
): { nextStyle: HonuaStyleSpecification; removedLayerIds: string[] } {
  if (!Object.hasOwn(ctx.composedStyle.sources, sourceId)) {
    return { nextStyle: ctx.composedStyle, removedLayerIds: [] };
  }

  const removedLayerIds = ctx.composedStyle.layers
    .filter((layer) => layer.source === sourceId)
    .map((layer) => layer.id);
  const nextSources = { ...ctx.composedStyle.sources };
  delete nextSources[sourceId];
  const nextStyle: HonuaStyleSpecification = {
    ...ctx.composedStyle,
    sources: nextSources,
    layers: ctx.composedStyle.layers.filter((layer) => layer.source !== sourceId),
  };

  try {
    applyRendererSourceRemove(ctx.map, sourceId, { removedLayerIds, nextStyle });
    ctx.honuaMap.removeSource(sourceId);
    return { nextStyle, removedLayerIds };
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `removeSource("${sourceId}") failed`,
      {
        code: "source-remove-failed",
        message: errorMessage(error),
        path: `sources.${sourceId}`,
        sourceId,
      },
      error,
    );
  }
}

export function addRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layer: RuntimeLayerSpecification,
  order?: RuntimeLayerOrder,
): HonuaStyleSpecification {
  const spec = materializeRuntimeLayer(layer);
  const orderResult = resolveRuntimeBeforeId(ctx.composedStyle, order);
  const diagnostics = [
    ...(ctx.composedStyle.layers.some((entry) => entry.id === spec.id)
      ? [
          {
            code: "layer-duplicate",
            severity: "error" as const,
            message: `Layer "${spec.id}" already exists.`,
            path: `layers.${spec.id}`,
            layerId: spec.id,
            sourceId: spec.source,
          },
        ]
      : []),
    ...orderResult.diagnostics,
    ...validateRuntimeLayer(spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "addLayer",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot add layer "${spec.id}".`);

  const nextStyle = insertLayer(ctx.composedStyle, spec, orderResult.beforeId);
  try {
    ctx.honuaMap.addLayer(spec, orderResult.beforeId);
    try {
      applyRendererLayerAdd(ctx.map, spec, { beforeId: orderResult.beforeId, nextStyle });
    } catch (error) {
      ctx.honuaMap.removeLayer(spec.id);
      throw error;
    }
    return nextStyle;
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `addLayer("${spec.id}") failed`,
      {
        code: "layer-add-failed",
        message: errorMessage(error),
        path: `layers.${spec.id}`,
        sourceId: spec.source,
        layerId: spec.id,
        protocol: sourceContextForLayer(nextStyle, ctx.mapPackage, spec.id)?.protocol,
      },
      error,
    );
  }
}

export function updateRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layerId: string,
  update: RuntimeLayerUpdate,
): HonuaStyleSpecification {
  const previous = ctx.composedStyle.layers.find((layer) => layer.id === layerId);
  if (!previous) {
    throwRuntimeDiagnostics(
      [
        {
          code: "layer-not-found",
          severity: "error",
          message: `Layer "${layerId}" does not exist.`,
          path: `layers.${layerId}`,
          layerId,
        },
      ],
      `Cannot update layer "${layerId}".`,
    );
    return ctx.composedStyle;
  }

  const { order, ...rawPatch } = update;
  const patch = materializeStyleValue(rawPatch) as Partial<Omit<RuntimeLayerSpecification, "id">>;
  const nextLayer: HonuaStyleSpecification["layers"][number] = { ...previous, ...patch, id: layerId };
  const orderResult = resolveRuntimeBeforeId(ctx.composedStyle, order, layerId);
  const diagnostics = [
    ...orderResult.diagnostics,
    ...validateRuntimeLayer(nextLayer, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "updateLayer",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot update layer "${layerId}".`);

  const nextStyle = replaceLayer(ctx.composedStyle, nextLayer, {
    beforeId: order === undefined ? undefined : orderResult.beforeId,
    preserveIndexWhenNoBefore: order === undefined,
  });
  const incremental = order === undefined && canPatchLayerWithMap(ctx.map, previous, nextLayer);
  try {
    if (incremental) {
      patchRuntimeLayer(ctx.map, layerId, { prev: previous, next: nextLayer });
    } else {
      ctx.map.setStyle(nextStyle, { diff: true });
    }
    ctx.honuaMap.updateLayer(layerId, patch as Partial<Omit<HonuaStyleSpecification["layers"][number], "id">>);
    if (order !== undefined) {
      ctx.honuaMap.moveLayer(layerId, orderResult.beforeId);
    }
    return nextStyle;
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `updateLayer("${layerId}") failed`,
      {
        code: "layer-update-failed",
        message: errorMessage(error),
        path: `layers.${layerId}`,
        sourceId: nextLayer.source,
        layerId,
        protocol: sourceContextForLayer(nextStyle, ctx.mapPackage, layerId)?.protocol,
      },
      error,
    );
  }
}

export function removeRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layerId: string,
): { nextStyle: HonuaStyleSpecification; removed: boolean } {
  const existing = ctx.composedStyle.layers.find((layer) => layer.id === layerId);
  if (!existing) return { nextStyle: ctx.composedStyle, removed: false };

  const nextStyle: HonuaStyleSpecification = {
    ...ctx.composedStyle,
    layers: ctx.composedStyle.layers.filter((layer) => layer.id !== layerId),
  };
  try {
    if (ctx.map.removeLayer) {
      ctx.map.removeLayer(layerId);
    } else {
      ctx.map.setStyle(nextStyle, { diff: true });
    }
    ctx.honuaMap.removeLayer(layerId);
    return { nextStyle, removed: true };
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `removeLayer("${layerId}") failed`,
      {
        code: "layer-remove-failed",
        message: errorMessage(error),
        path: `layers.${layerId}`,
        sourceId: existing.source,
        layerId,
        protocol: sourceContextForLayer(ctx.composedStyle, ctx.mapPackage, layerId)?.protocol,
      },
      error,
    );
  }
}

export function moveRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layerId: string,
  order?: RuntimeLayerOrder,
): HonuaStyleSpecification {
  const existing = ctx.composedStyle.layers.find((layer) => layer.id === layerId);
  if (!existing) {
    throwRuntimeDiagnostics(
      [
        {
          code: "layer-not-found",
          severity: "error",
          message: `Layer "${layerId}" does not exist.`,
          path: `layers.${layerId}`,
          layerId,
        },
      ],
      `Cannot move layer "${layerId}".`,
    );
    return ctx.composedStyle;
  }

  const orderResult = resolveRuntimeBeforeId(ctx.composedStyle, order, layerId);
  throwRuntimeDiagnostics(orderResult.diagnostics, `Cannot move layer "${layerId}".`);
  const nextStyle = replaceLayer(ctx.composedStyle, existing, {
    beforeId: orderResult.beforeId,
    preserveIndexWhenNoBefore: false,
  });
  try {
    if (ctx.map.moveLayer) {
      ctx.map.moveLayer(layerId, orderResult.beforeId);
    } else {
      ctx.map.setStyle(nextStyle, { diff: true });
    }
    ctx.honuaMap.moveLayer(layerId, orderResult.beforeId);
    return nextStyle;
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `moveLayer("${layerId}") failed`,
      {
        code: "layer-move-failed",
        message: errorMessage(error),
        path: `layers.${layerId}`,
        sourceId: existing.source,
        layerId,
        protocol: sourceContextForLayer(ctx.composedStyle, ctx.mapPackage, layerId)?.protocol,
      },
      error,
    );
  }
}

export function refreshRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  emit: (event: HonuaRuntimeEvent) => void,
): boolean {
  if (!Object.hasOwn(ctx.composedStyle.sources, sourceId)) {
    throwRuntimeDiagnostics(
      [
        {
          code: "source-not-found",
          severity: "error",
          message: `Source "${sourceId}" does not exist.`,
          path: `sources.${sourceId}`,
          sourceId,
        },
      ],
      `Cannot refresh source "${sourceId}".`,
    );
    return false;
  }

  const source = ctx.map.getSource?.(sourceId) as { reload?: () => void } | undefined;
  if (typeof source?.reload !== "function") return false;
  try {
    source.reload();
    emit({ type: "source-ready", sourceId });
    return true;
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `refreshSource("${sourceId}") failed`,
      {
        code: "source-refresh-failed",
        message: errorMessage(error),
        path: `sources.${sourceId}`,
        sourceId,
        protocol: protocolForSource(ctx.composedStyle, ctx.mapPackage, sourceId),
      },
      error,
    );
  }
}

export interface LayerPatchPair {
  readonly prev: Readonly<{ paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }>;
  readonly next: Readonly<{ paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }>;
}

export function patchRuntimeLayer(map: MaplibreMap, layerId: string, pair: LayerPatchPair): void {
  const prevPaint = pair.prev.paint ?? {};
  const nextPaint = pair.next.paint ?? {};
  if (!map.setPaintProperty && !sameJson(prevPaint, nextPaint)) {
    throw new Error(`Renderer cannot patch paint properties for layer "${layerId}".`);
  }
  if (map.setPaintProperty) {
    applyMapPropertyDelta((key, val) => map.setPaintProperty?.(layerId, key, val), prevPaint, nextPaint);
  }

  const prevLayout = pair.prev.layout ?? {};
  const nextLayout = pair.next.layout ?? {};
  if (!map.setLayoutProperty && !sameJson(prevLayout, nextLayout)) {
    throw new Error(`Renderer cannot patch layout properties for layer "${layerId}".`);
  }
  if (map.setLayoutProperty) {
    applyMapPropertyDelta((key, val) => map.setLayoutProperty?.(layerId, key, val), prevLayout, nextLayout);
  }

  if (!map.setFilter && !sameJson(pair.prev.filter, pair.next.filter)) {
    throw new Error(`Renderer cannot patch filter for layer "${layerId}".`);
  }
  if (map.setFilter && !sameJson(pair.prev.filter, pair.next.filter)) {
    map.setFilter(layerId, pair.next.filter);
  }
}

function applyMapPropertyDelta(
  setter: (key: string, value: unknown) => void,
  prevMap: Record<string, unknown>,
  nextMap: Record<string, unknown>,
): void {
  for (const key of unionKeys(prevMap, nextMap)) {
    const prevValue = prevMap[key];
    const nextValue = Object.hasOwn(nextMap, key) ? nextMap[key] : undefined;
    if (prevValue === nextValue) continue;
    setter(key, nextValue);
  }
}

export function patchableLayerShapeEqual(
  a: HonuaStyleSpecification["layers"][number],
  b: HonuaStyleSpecification["layers"][number],
): boolean {
  return (
    a.type === b.type &&
    (a.source ?? "") === (b.source ?? "") &&
    a["source-layer"] === b["source-layer"] &&
    a.minzoom === b.minzoom &&
    a.maxzoom === b.maxzoom &&
    sameJson(a.metadata, b.metadata)
  );
}

export function canPatchLayerWithMap(
  map: MaplibreMap,
  previous: HonuaStyleSpecification["layers"][number],
  next: HonuaStyleSpecification["layers"][number],
): boolean {
  if (!patchableLayerShapeEqual(previous, next)) return false;
  if (!sameJson(previous.paint ?? {}, next.paint ?? {}) && !map.setPaintProperty) return false;
  if (!sameJson(previous.layout ?? {}, next.layout ?? {}) && !map.setLayoutProperty) return false;
  if (!sameJson(previous.filter, next.filter) && !map.setFilter) return false;
  return true;
}

export function shallowPaintLayoutEqual(
  a: Readonly<{ paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }>,
  b: Readonly<{ paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }>,
): boolean {
  return (
    sameJson(a.paint ?? {}, b.paint ?? {}) && sameJson(a.layout ?? {}, b.layout ?? {}) && sameJson(a.filter, b.filter)
  );
}

export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function applyUpdatedSourceToRenderer(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  state: {
    readonly spec: HonuaStyleSpecification["sources"][string];
    readonly previous: HonuaStyleSpecification["sources"][string] | undefined;
    readonly nextStyle: HonuaStyleSpecification;
  },
): void {
  ctx.honuaMap.updateSource(sourceId, state.spec);
  try {
    ctx.map.setStyle(state.nextStyle, { diff: true });
  } catch (error) {
    if (state.previous) ctx.honuaMap.updateSource(sourceId, state.previous);
    throw error;
  }
}

function applyRendererSourceAdd(
  map: MaplibreMap,
  sourceId: string,
  state: { readonly source: RuntimeSourceSpecification; readonly nextStyle: HonuaStyleSpecification },
): void {
  if (map.addSource) {
    map.addSource(sourceId, state.source);
    return;
  }
  map.setStyle(state.nextStyle, { diff: true });
}

function applyRendererSourceRemove(
  map: MaplibreMap,
  sourceId: string,
  state: { readonly removedLayerIds: readonly string[]; readonly nextStyle: HonuaStyleSpecification },
): void {
  if (!map.removeLayer || !map.removeSource) {
    map.setStyle(state.nextStyle, { diff: true });
    return;
  }
  for (const layerId of [...state.removedLayerIds].reverse()) {
    map.removeLayer(layerId);
  }
  map.removeSource(sourceId);
}

function applyRendererLayerAdd(
  map: MaplibreMap,
  layer: HonuaStyleSpecification["layers"][number],
  state: { readonly beforeId: string | undefined; readonly nextStyle: HonuaStyleSpecification },
): void {
  if (map.addLayer) {
    map.addLayer(layer, state.beforeId);
    return;
  }
  map.setStyle(state.nextStyle, { diff: true });
}

function insertLayer(
  style: HonuaStyleSpecification,
  layer: HonuaStyleSpecification["layers"][number],
  beforeId: string | undefined,
): HonuaStyleSpecification {
  const layers = [...style.layers];
  if (beforeId) {
    const index = layers.findIndex((entry) => entry.id === beforeId);
    if (index >= 0) {
      layers.splice(index, 0, layer);
    } else {
      layers.push(layer);
    }
  } else {
    layers.push(layer);
  }
  return { ...style, layers };
}

function replaceLayer(
  style: HonuaStyleSpecification,
  layer: HonuaStyleSpecification["layers"][number],
  options: { readonly beforeId: string | undefined; readonly preserveIndexWhenNoBefore?: boolean },
): HonuaStyleSpecification {
  const preserveIndexWhenNoBefore = options.preserveIndexWhenNoBefore ?? true;
  const layers = style.layers.filter((entry) => entry.id !== layer.id);
  if (options.beforeId) {
    const index = layers.findIndex((entry) => entry.id === options.beforeId);
    if (index >= 0) {
      layers.splice(index, 0, layer);
    } else {
      layers.push(layer);
    }
  } else {
    const previousIndex = style.layers.findIndex((entry) => entry.id === layer.id);
    if (preserveIndexWhenNoBefore && previousIndex >= 0 && previousIndex < layers.length) {
      layers.splice(previousIndex, 0, layer);
    } else {
      layers.push(layer);
    }
  }
  return { ...style, layers };
}

function unionKeys(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  for (const key of Object.keys(a)) seen.add(key);
  for (const key of Object.keys(b)) seen.add(key);
  return [...seen];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
