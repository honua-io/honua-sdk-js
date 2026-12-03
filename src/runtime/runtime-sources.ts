import type { HonuaMap } from "../map/honua-map.js";
import type { HonuaStyleSpecification } from "../style/specification.js";
import type { HonuaMapDocument } from "./map-package.js";
import type { HonuaRuntimeEvent, MaplibreMap } from "./runtime.js";
import {
  materializeRuntimeSource,
  protocolForSource,
  rendererRuntimeDiagnosticError,
  throwRuntimeDiagnostics,
  validateRuntimeSource,
} from "./style-interactions.js";
import type { RuntimeSourceSpecification } from "./style-interactions.js";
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
  assertRuntimeSourceValidForAdd(ctx, sourceId, spec);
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

function assertRuntimeSourceValidForAdd(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  spec: RuntimeSourceSpecification,
): void {
  const duplicateDiagnostic = Object.hasOwn(ctx.composedStyle.sources, sourceId)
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
    : [];
  const diagnostics = [
    ...duplicateDiagnostic,
    ...validateRuntimeSource(sourceId, spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "addSource",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot add source "${sourceId}".`);
}

export function updateRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  source: RuntimeSourceSpecification,
): HonuaStyleSpecification {
  const previous = ctx.composedStyle.sources[sourceId];
  const spec = materializeRuntimeSource(source);
  assertRuntimeSourceValidForUpdate(ctx, sourceId, { spec, exists: Boolean(previous) });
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

function assertRuntimeSourceValidForUpdate(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
  state: { readonly spec: RuntimeSourceSpecification; readonly exists: boolean },
): void {
  const missingDiagnostic = !state.exists
    ? [
        {
          code: "source-not-found",
          severity: "error" as const,
          message: `Source "${sourceId}" does not exist.`,
          path: `sources.${sourceId}`,
          sourceId,
          protocol: state.spec.type,
        },
      ]
    : [];
  const diagnostics = [
    ...missingDiagnostic,
    ...validateRuntimeSource(sourceId, state.spec, {
      style: ctx.composedStyle,
      mapPackage: ctx.mapPackage,
      operation: "updateSource",
      styleSpecValidationMode: ctx.styleSpecValidationMode,
    }),
  ];
  throwRuntimeDiagnostics(diagnostics, `Cannot update source "${sourceId}".`);
}

export function removeRuntimeSource(
  ctx: RuntimeStyleMutationContext,
  sourceId: string,
): { nextStyle: HonuaStyleSpecification; removedLayerIds: string[] } {
  if (!Object.hasOwn(ctx.composedStyle.sources, sourceId)) {
    return { nextStyle: ctx.composedStyle, removedLayerIds: [] };
  }
  const removedLayerIds = ctx.composedStyle.layers.filter((l) => l.source === sourceId).map((l) => l.id);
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
      { code: "source-remove-failed", message: errorMessage(error), path: `sources.${sourceId}`, sourceId },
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

export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
