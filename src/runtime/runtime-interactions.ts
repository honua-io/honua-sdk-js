import { type Dataset, loadQueryTileFeatureDetail } from "../contract/index.js";
import type { FeatureId } from "../contract/types.js";
import type { ExplorationViewController, SourceQualifiedFeatureSelectionTarget } from "../exploration/types.js";
import { bindMapSelectionToExploration, syncFeatureStateSelection } from "../interactions/exploration-bindings.js";
import { createHoverHandler, createSelectionHandler } from "../interactions/feature-state.js";
import type { HoverHandle, SelectionHandle } from "../interactions/feature-state.js";
import { hitTestMap } from "../interactions/hit-test.js";
import type {
  HonuaHitTestDetailContext,
  HonuaHitTestResult,
  HonuaPointerEvent,
  HonuaPointerInput,
  HonuaRenderedFeatureContext,
} from "../interactions/hit-test.js";
import type { HonuaStyleSpecification } from "../style/specification.js";
import { HonuaMapDocumentError } from "./errors.js";
import type { HonuaMapDocument, HonuaMapDocumentPopupBinding } from "./map-package.js";
import { type PopupBindingHandle, type PopupFactory, type PopupRenderer, bindPopup } from "./popups.js";
import { sameJson } from "./runtime-sources-layers.js";
import type {
  MaplibreMap,
  RuntimeHitTestOptions,
  RuntimePointerInteractionHandler,
  RuntimePointerInteractionOptions,
} from "./runtime.js";
import {
  featureStateTargetFromSelection,
  resolveFeatureIdFromEventFeature,
  selectionTargetForLayer,
  sourceContextForLayer,
  throwRuntimeDiagnostics,
} from "./style-interactions.js";
import type {
  RuntimeClickInteractionHandler,
  RuntimeClickInteractionOptions,
  RuntimeExplorationSelectionOptions,
  RuntimeFeatureStateTarget,
  RuntimeHoverInteractionOptions,
  RuntimeSelectionInteractionOptions,
} from "./style-interactions.js";

export interface ActivePopupBinding {
  handle: PopupBindingHandle;
  sourceId: string | undefined;
  binding: HonuaMapDocumentPopupBinding;
  resolvedFromPackage: boolean;
}

export interface RuntimeInteractionEnv {
  readonly map: MaplibreMap;
  readonly dataset: Dataset;
  readonly composedStyle: HonuaStyleSpecification;
  readonly mapPackage: HonuaMapDocument;
  readonly popupFactory?: PopupFactory;
  readonly popupRenderer?: PopupRenderer;
  readonly popupBindings: Map<string, ActivePopupBinding>;
}

export function resolveRuntimeLayerSelectionTarget(
  style: HonuaStyleSpecification,
  layerId: string,
  id: FeatureId,
): SourceQualifiedFeatureSelectionTarget {
  const target = selectionTargetForLayer(style, layerId, id);
  if (!target) {
    throwRuntimeDiagnostics(
      [
        {
          code: "layer-source-missing",
          severity: "error",
          message: `Layer "${layerId}" does not have a source for feature selection.`,
          path: `layers.${layerId}.source`,
          layerId,
        },
      ],
      `Cannot build a source-qualified selection target for layer "${layerId}".`,
    );
    throw new Error("unreachable");
  }
  return target;
}

export function normalizeFeatureStateTarget(
  target: RuntimeFeatureStateTarget | SourceQualifiedFeatureSelectionTarget,
): RuntimeFeatureStateTarget {
  if ("sourceId" in target) {
    return featureStateTargetFromSelection(target);
  }
  return target;
}

export function bindRuntimeHover(
  env: RuntimeInteractionEnv,
  layerId: string,
  options: RuntimeHoverInteractionOptions,
): HoverHandle {
  const context = resolveInteractionContext(env, layerId, options);
  return createHoverHandler(env.map, {
    source: context.sourceId,
    sourceLayer: context.sourceLayer,
    layer: layerId,
    stateKey: options.stateKey,
  });
}

export function bindRuntimeClick(
  env: RuntimeInteractionEnv,
  layerId: string,
  config: { readonly handler: RuntimeClickInteractionHandler; readonly options: RuntimeClickInteractionOptions },
): { remove(): void } {
  const { handler, options } = config;
  const context = resolveInteractionContext(env, layerId, options);

  const onClick = (event: unknown): void => {
    const feature = firstEventFeature(event);
    const featureId = feature ? resolveFeatureIdFromEventFeature(feature, event, options) : undefined;
    handler({
      type: "click",
      layerId,
      sourceId: context.sourceId,
      sourceLayer: context.sourceLayer,
      feature,
      featureId,
      ...(featureId !== undefined
        ? {
            selectionTarget: {
              sourceId: context.sourceId,
              id: featureId,
              ...(context.sourceLayer !== undefined ? { sourceLayer: context.sourceLayer } : {}),
            },
          }
        : {}),
      originalEvent: event,
    });
  };

  env.map.on("click", layerId, onClick);
  return {
    remove: () => env.map.off("click", layerId, onClick),
  };
}

export async function runRuntimeHitTest(
  env: RuntimeInteractionEnv,
  input: HonuaPointerInput | unknown,
  options: RuntimeHitTestOptions,
): Promise<HonuaHitTestResult> {
  return hitTestMap(env.map, input as HonuaPointerInput, {
    ...options,
    featureContexts: buildHitFeatureContexts(env.composedStyle, env.mapPackage, options.layers),
    detailLoader: options.loadDetails
      ? (context, detailOptions) =>
          loadHitDetail(env.dataset, context, { signal: detailOptions.signal, hitTestOptions: options })
      : undefined,
  });
}

export function bindRuntimePointer(
  map: MaplibreMap,
  runHitTest: (event: unknown, options: RuntimeHitTestOptions) => Promise<HonuaHitTestResult>,
  config: { readonly handler: RuntimePointerInteractionHandler; readonly options: RuntimePointerInteractionOptions },
): { remove(): void } {
  const { handler, options } = config;
  const eventName = options.event ?? "click";
  const onPointer = (event: unknown): void => {
    void runHitTest(event, options).then((hit) => {
      const pointer: HonuaPointerEvent = {
        type: eventName,
        point: hit.point,
        ...(hit.lngLat ? { lngLat: hit.lngLat } : {}),
        originalEvent: event,
      };
      return handler(pointer, hit);
    });
  };
  map.on(eventName, onPointer);
  return {
    remove: () => map.off(eventName, onPointer),
  };
}

export function bindRuntimeSelect(
  env: RuntimeInteractionEnv,
  layerId: string,
  options: RuntimeSelectionInteractionOptions,
): SelectionHandle {
  const context = resolveInteractionContext(env, layerId, options);
  return createSelectionHandler(env.map, {
    source: context.sourceId,
    sourceLayer: context.sourceLayer,
    layer: layerId,
    stateKey: options.stateKey,
    multiSelect: options.multiSelect,
    onChange: options.onChange,
    onSelectionTargetsChange: options.onSelectionTargetsChange,
  });
}

export function bindRuntimeSelectionToExploration(
  env: RuntimeInteractionEnv,
  layerId: string,
  config: { readonly view: ExplorationViewController; readonly options: RuntimeExplorationSelectionOptions },
): SelectionHandle {
  const { view, options } = config;
  const context = resolveInteractionContext(env, layerId, options);
  return bindMapSelectionToExploration(env.map, view, {
    source: context.sourceId,
    sourceLayer: context.sourceLayer,
    layer: layerId,
    stateKey: options.stateKey,
    multiSelect: options.multiSelect,
    onChange: options.onChange,
    onSelectionTargetsChange: options.onSelectionTargetsChange,
    replaceSelection: options.replaceSelection,
  });
}

export function syncRuntimeSelectionFromExploration(
  env: RuntimeInteractionEnv,
  layerId: string,
  config: {
    readonly view: ExplorationViewController;
    readonly options: Omit<RuntimeExplorationSelectionOptions, "multiSelect" | "onChange" | "onSelectionTargetsChange">;
  },
): { remove(): void } {
  const { view, options } = config;
  const context = resolveInteractionContext(env, layerId, options);
  return syncFeatureStateSelection(env.map, view, {
    source: context.sourceId,
    sourceLayer: context.sourceLayer,
    stateKey: options.stateKey,
  });
}

export function bindRuntimePopup(
  env: RuntimeInteractionEnv,
  layerId: string,
  binding?: HonuaMapDocumentPopupBinding,
): { remove(): void } {
  if (!env.popupFactory) {
    throw new HonuaMapDocumentError("bindPopup requires opts.popupFactory to be set on loadMapDocument", {
      packageId: env.mapPackage.mapPackageId,
      stage: "popup",
      detail: { layerId },
    });
  }
  const sourceId = layerIdToSource(env.composedStyle, layerId);
  const resolvedFromPackage = binding === undefined;
  const resolved = binding ?? popupBindingForSource(env.mapPackage, sourceId);
  if (!resolved) {
    throw new HonuaMapDocumentError(
      `no popupBinding found for layer "${layerId}"; supply a binding argument or add one to MapDocument.popupBindings`,
      { packageId: env.mapPackage.mapPackageId, stage: "popup", detail: { layerId } },
    );
  }

  env.popupBindings.get(layerId)?.handle.remove();
  const handle = bindPopup(env.map, {
    binding: resolved,
    layerId,
    popupFactory: env.popupFactory,
    render: env.popupRenderer,
  });
  env.popupBindings.set(layerId, { handle, sourceId, binding: resolved, resolvedFromPackage });
  return {
    remove: () => {
      handle.remove();
      if (env.popupBindings.get(layerId)?.handle === handle) {
        env.popupBindings.delete(layerId);
      }
    },
  };
}

export function reapRuntimePopupBindings(
  popupBindings: Map<string, ActivePopupBinding>,
  composed: HonuaStyleSpecification,
  pkg: HonuaMapDocument,
): void {
  if (popupBindings.size === 0) return;
  for (const [layerId, active] of Array.from(popupBindings)) {
    const nextSourceId = layerIdToSource(composed, layerId);
    const packageBindingChanged =
      active.resolvedFromPackage && !sameJson(active.binding, popupBindingForSource(pkg, nextSourceId));
    if (!nextSourceId || nextSourceId !== active.sourceId || packageBindingChanged) {
      active.handle.remove();
      popupBindings.delete(layerId);
    }
  }
}

function resolveInteractionContext(
  env: Pick<RuntimeInteractionEnv, "composedStyle" | "mapPackage">,
  layerId: string,
  overrides: { readonly sourceId?: string; readonly sourceLayer?: string },
): { sourceId: string; sourceLayer: string | undefined; protocol: string | undefined } {
  const context = sourceContextForLayer(env.composedStyle, env.mapPackage, layerId);
  const sourceId = overrides.sourceId ?? context?.sourceId;
  if (!sourceId) {
    throwRuntimeDiagnostics(
      [
        {
          code: "layer-source-missing",
          severity: "error",
          message: `Layer "${layerId}" does not have a source for interactions.`,
          path: `layers.${layerId}.source`,
          layerId,
        },
      ],
      `Cannot bind interactions for layer "${layerId}".`,
    );
    throw new Error("unreachable");
  }
  return {
    sourceId,
    sourceLayer: overrides.sourceLayer ?? context?.sourceLayer,
    protocol: context?.protocol,
  };
}

function buildHitFeatureContexts(
  composedStyle: HonuaStyleSpecification,
  mapPackage: HonuaMapDocument,
  layerIds: readonly string[] | undefined,
): Readonly<Record<string, HonuaRenderedFeatureContext>> {
  const contexts: Record<string, HonuaRenderedFeatureContext> = {};
  const layers = layerIds ? composedStyle.layers.filter((layer) => layerIds.includes(layer.id)) : composedStyle.layers;
  for (const layer of layers) {
    const context = sourceContextForLayer(composedStyle, mapPackage, layer.id);
    contexts[layer.id] = {
      layerId: layer.id,
      layerType: layer.type,
      sourceId: context?.sourceId,
      sourceLayer: context?.sourceLayer,
      protocol: context?.protocol,
    };
  }
  return contexts;
}

async function loadHitDetail(
  dataset: Dataset,
  context: HonuaHitTestDetailContext,
  config: { readonly signal?: AbortSignal; readonly hitTestOptions: RuntimeHitTestOptions },
): Promise<unknown> {
  const { signal, hitTestOptions } = config;
  const source = dataset.source(context.target.sourceId);
  if (!source) return undefined;
  const descriptor = hitTestOptions.queryTileSources?.[context.target.sourceId];
  if (descriptor) {
    return loadQueryTileFeatureDetail({
      source,
      descriptor,
      target: context.target,
      signal,
    });
  }

  const idField = firstString(
    hitTestOptions.featureIdProperty,
    context.hit.properties.OBJECTID !== undefined
      ? "OBJECTID"
      : context.hit.properties.objectid !== undefined
        ? "objectid"
        : context.hit.properties.ObjectID !== undefined
          ? "ObjectID"
          : context.hit.properties.id !== undefined
            ? "id"
            : undefined,
  );
  if (!idField) return undefined;
  const result = await source.query({
    where: `${idField} = ${sqlLiteral(context.target.id)}`,
    includeGeometry: true,
    pagination: { limit: 1 },
    signal,
  });
  return result.features[0];
}

function firstEventFeature(event: unknown): unknown {
  if (typeof event !== "object" || event === null || !("features" in event)) {
    return undefined;
  }
  const features = (event as { features?: unknown }).features;
  return Array.isArray(features) ? features[0] : undefined;
}

function firstString(...values: readonly unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function sqlLiteral(value: FeatureId): string {
  return typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;
}

function layerIdToSource(style: HonuaStyleSpecification, layerId: string): string | undefined {
  return style.layers.find((l) => l.id === layerId)?.source;
}

function popupBindingForSource(
  pkg: HonuaMapDocument,
  sourceId: string | undefined,
): HonuaMapDocumentPopupBinding | undefined {
  if (!sourceId) return undefined;
  return pkg.popupBindings?.find((binding) => binding.sourceId === sourceId);
}
