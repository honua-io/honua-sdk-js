import type { HonuaStyleSpecification } from "../style/specification.js";
import { type RuntimeStyleMutationContext, errorMessage, sameJson } from "./runtime-sources.js";
import type { MaplibreMap } from "./runtime.js";
import {
  materializeRuntimeLayer,
  materializeStyleValue,
  rendererRuntimeDiagnosticError,
  resolveRuntimeBeforeId,
  sourceContextForLayer,
  throwRuntimeDiagnostics,
  validateRuntimeLayer,
} from "./style-interactions.js";
import type { RuntimeLayerOrder, RuntimeLayerSpecification, RuntimeLayerUpdate } from "./style-interactions.js";

export function addRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layer: RuntimeLayerSpecification,
  order?: RuntimeLayerOrder,
): HonuaStyleSpecification {
  const spec = materializeRuntimeLayer(layer);
  const orderResult = resolveRuntimeBeforeId(ctx.composedStyle, order);
  assertRuntimeLayerValidForAdd(ctx, spec, orderResult.diagnostics);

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

function assertRuntimeLayerValidForAdd(
  ctx: RuntimeStyleMutationContext,
  spec: HonuaStyleSpecification["layers"][number],
  orderDiagnostics: ReturnType<typeof resolveRuntimeBeforeId>["diagnostics"],
): void {
  const duplicateDiagnostic = ctx.composedStyle.layers.some((entry) => entry.id === spec.id)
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
    : [];
  const diagnostics = [
    ...duplicateDiagnostic,
    ...orderDiagnostics,
    ...validateRuntimeLayer(spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "addLayer",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot add layer "${spec.id}".`);
}

export function updateRuntimeLayer(
  ctx: RuntimeStyleMutationContext,
  layerId: string,
  update: RuntimeLayerUpdate,
): HonuaStyleSpecification {
  const previous = requireExistingRuntimeLayer(ctx.composedStyle, layerId, "update");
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
  applyUpdatedLayerToRenderer(ctx, {
    layerId,
    previous,
    nextLayer,
    patch,
    nextStyle,
    order,
    beforeId: orderResult.beforeId,
  });
  return nextStyle;
}

function applyUpdatedLayerToRenderer(
  ctx: RuntimeStyleMutationContext,
  state: {
    readonly layerId: string;
    readonly previous: HonuaStyleSpecification["layers"][number];
    readonly nextLayer: HonuaStyleSpecification["layers"][number];
    readonly patch: Partial<Omit<RuntimeLayerSpecification, "id">>;
    readonly nextStyle: HonuaStyleSpecification;
    readonly order: RuntimeLayerOrder | undefined;
    readonly beforeId: string | undefined;
  },
): void {
  const incremental = state.order === undefined && canPatchLayerWithMap(ctx.map, state.previous, state.nextLayer);
  try {
    if (incremental) {
      patchRuntimeLayer(ctx.map, state.layerId, { prev: state.previous, next: state.nextLayer });
    } else {
      ctx.map.setStyle(state.nextStyle, { diff: true });
    }
    ctx.honuaMap.updateLayer(
      state.layerId,
      state.patch as Partial<Omit<HonuaStyleSpecification["layers"][number], "id">>,
    );
    if (state.order !== undefined) ctx.honuaMap.moveLayer(state.layerId, state.beforeId);
  } catch (error) {
    throw rendererRuntimeDiagnosticError(
      `updateLayer("${state.layerId}") failed`,
      {
        code: "layer-update-failed",
        message: errorMessage(error),
        path: `layers.${state.layerId}`,
        sourceId: state.nextLayer.source,
        layerId: state.layerId,
        protocol: sourceContextForLayer(state.nextStyle, ctx.mapPackage, state.layerId)?.protocol,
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
    if (ctx.map.removeLayer) ctx.map.removeLayer(layerId);
    else ctx.map.setStyle(nextStyle, { diff: true });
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
  const existing = requireExistingRuntimeLayer(ctx.composedStyle, layerId, "move");
  const orderResult = resolveRuntimeBeforeId(ctx.composedStyle, order, layerId);
  throwRuntimeDiagnostics(orderResult.diagnostics, `Cannot move layer "${layerId}".`);
  const nextStyle = replaceLayer(ctx.composedStyle, existing, {
    beforeId: orderResult.beforeId,
    preserveIndexWhenNoBefore: false,
  });
  try {
    if (ctx.map.moveLayer) ctx.map.moveLayer(layerId, orderResult.beforeId);
    else ctx.map.setStyle(nextStyle, { diff: true });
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

function requireExistingRuntimeLayer(
  style: HonuaStyleSpecification,
  layerId: string,
  verb: string,
): HonuaStyleSpecification["layers"][number] {
  const existing = style.layers.find((layer) => layer.id === layerId);
  if (existing) return existing;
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
    `Cannot ${verb} layer "${layerId}".`,
  );
  throw new Error("unreachable");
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
    if (prevValue !== nextValue) setter(key, nextValue);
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
  const index = beforeId ? layers.findIndex((entry) => entry.id === beforeId) : -1;
  if (index >= 0) layers.splice(index, 0, layer);
  else layers.push(layer);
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
    if (index >= 0) layers.splice(index, 0, layer);
    else layers.push(layer);
    return { ...style, layers };
  }
  const previousIndex = style.layers.findIndex((entry) => entry.id === layer.id);
  if (preserveIndexWhenNoBefore && previousIndex >= 0 && previousIndex < layers.length) {
    layers.splice(previousIndex, 0, layer);
  } else {
    layers.push(layer);
  }
  return { ...style, layers };
}

function unionKeys(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])];
}
