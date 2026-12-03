/**
 * `HonuaMapRuntime` — the operational API surface `#22` mixed-protocol
 * composition and `#29` operator components compose on top of. The
 * runtime never instantiates a MapLibre `Map`; the host passes one in.
 *
 * Types use a duck-typed `MaplibreMap` so the SDK stays bundle-neutral
 * and does not hard-couple to a specific maplibre-gl version.
 *
 * @module
 */

import type { Dataset } from "../contract/index.js";
import type { FeatureId } from "../contract/types.js";
import type { ExplorationViewController, SourceQualifiedFeatureSelectionTarget } from "../exploration/types.js";
import type { FeatureStateMap, HoverHandle, MapEventTarget, SelectionHandle } from "../interactions/feature-state.js";
import type {
  HonuaHitTestOptions,
  HonuaHitTestResult,
  HonuaPointerEvent,
  HonuaPointerInput,
} from "../interactions/hit-test.js";
import type { HonuaMap } from "../map/honua-map.js";
import type { HonuaStyleSpecification } from "../style/specification.js";
import type { MapDocumentDiff } from "./diff.js";
import { HonuaMapDocumentError } from "./errors.js";
import { type LegendEntry, buildLegend } from "./legend.js";
import type { HonuaMapDocument, HonuaMapDocumentPopupBinding } from "./map-package.js";
import type { PopupFactory, PopupRenderer } from "./popups.js";
import { applyRuntimeViewState, executeRuntimeDocumentUpdate } from "./runtime-document-update.js";
import {
  type ActivePopupBinding,
  type RuntimeInteractionEnv,
  bindRuntimeClick,
  bindRuntimeHover,
  bindRuntimePointer,
  bindRuntimePopup,
  bindRuntimeSelect,
  bindRuntimeSelectionToExploration,
  normalizeFeatureStateTarget,
  resolveRuntimeLayerSelectionTarget,
  runRuntimeHitTest,
  syncRuntimeSelectionFromExploration,
} from "./runtime-interactions.js";
import {
  type RuntimeStyleMutationContext,
  addRuntimeLayer,
  addRuntimeSource,
  moveRuntimeLayer,
  refreshRuntimeSource,
  removeRuntimeLayer,
  removeRuntimeSource,
  updateRuntimeLayer,
  updateRuntimeSource,
} from "./runtime-sources-layers.js";
import {
  sourceContextForLayer,
  validateRuntimeFilterExpression,
  validateRuntimeStyleExpression,
} from "./style-interactions.js";
import type {
  HonuaRuntimeDiagnostic,
  RuntimeClickInteractionHandler,
  RuntimeClickInteractionOptions,
  RuntimeExplorationSelectionOptions,
  RuntimeFeatureStateTarget,
  RuntimeFilterExpression,
  RuntimeHoverInteractionOptions,
  RuntimeLayerOrder,
  RuntimeLayerSpecification,
  RuntimeLayerUpdate,
  RuntimeLayoutSpecification,
  RuntimePaintSpecification,
  RuntimeSelectionInteractionOptions,
  RuntimeSourceSpecification,
} from "./style-interactions.js";
import type { RuntimeStyleSpecValidationMode } from "./style-spec-validation.js";

/**
 * Minimal subset of `maplibre-gl.Map` required by the runtime. Mirrors
 * the duck-typed interface pattern used in `src/interactions/feature-state.ts`.
 * Any object implementing these methods — including a MapLibre-GL `Map`
 * instance — works.
 */
export interface MaplibreMap extends FeatureStateMap, MapEventTarget {
  setStyle(style: HonuaStyleSpecification | unknown, options?: { diff?: boolean }): unknown;
  getStyle?(): HonuaStyleSpecification | unknown;
  addSource?(id: string, source: unknown): void;
  removeSource?(id: string): void;
  addLayer?(layer: unknown, beforeId?: string): void;
  removeLayer?(id: string): void;
  moveLayer?(id: string, beforeId?: string): void;
  getLayer?(id: string): unknown;
  setLayoutProperty?(layerId: string, name: string, value: unknown): void;
  setPaintProperty?(layerId: string, name: string, value: unknown): void;
  setFilter?(layerId: string, filter: unknown): void;
  getSource?(id: string): unknown;
  queryRenderedFeatures?(geometry?: unknown, options?: unknown): readonly unknown[];
  unproject?(point: unknown): { lng: number; lat: number } | readonly [number, number];

  fitBounds?(
    bounds: [[number, number], [number, number]] | [number, number, number, number],
    options?: Record<string, unknown>,
  ): void;
  getContainer?(): HTMLElement;
  jumpTo?(options: { center?: [number, number]; zoom?: number; bearing?: number; pitch?: number }): void;
  easeTo?(options: Record<string, unknown>): void;
  flyTo?(options: Record<string, unknown>): void;
}

// ── Telemetry ────────────────────────────────────────────────

export interface HonuaRuntimeTelemetrySpan {
  kind: "load" | "update" | "dispose" | "source-bind" | "popup";
  packageId: string | undefined;
  startedAt: number;
  detail?: Record<string, unknown>;
}

export interface HonuaRuntimeTelemetrySpanResult extends HonuaRuntimeTelemetrySpan {
  finishedAt: number;
  durationMs: number;
  error?: unknown;
}

/** Before/after/error collector, matches `HonuaRequestInterceptor` shape. */
export interface HonuaRuntimeTelemetry {
  before?: (span: HonuaRuntimeTelemetrySpan) => void;
  after?: (span: HonuaRuntimeTelemetrySpanResult) => void;
  error?: (span: HonuaRuntimeTelemetrySpanResult) => void;
}

// ── Runtime events ───────────────────────────────────────────

export type HonuaRuntimeEvent =
  | { type: "package-loaded"; packageId: string }
  | { type: "package-updated"; packageId: string; diff: MapDocumentDiff }
  | { type: "source-ready"; sourceId: string }
  | { type: "source-error"; sourceId: string; error: unknown }
  | { type: "layer-rendered"; layerId: string }
  | { type: "disposed"; packageId: string | undefined };

export type HonuaRuntimeEventListener = (event: HonuaRuntimeEvent) => void;

// ── Options ──────────────────────────────────────────────────

/**
 * Result of a reload pass produced by the loader. `updateMapDocument` uses
 * this to replace the runtime's dataset / honuaMap on structural
 * refresh, so `runtime.dataset` and `runtime.honuaMap` observe changes
 * to `sourceBindings[]` instead of going stale.
 *
 * `failedSources` carries any per-source binding failures the loader
 * absorbed under `"tolerant"` mode so the runtime can re-emit them as
 * `source-error` events after the new style takes effect, mirroring
 * the lifecycle ordering used at first load.
 */
export interface HonuaMapRuntimeReload {
  composed: HonuaStyleSpecification;
  dataset: Dataset;
  honuaMap: HonuaMap;
  failedSources?: ReadonlyArray<{ sourceId: string; error: unknown }>;
}

/** Options passed to the `HonuaMapRuntime` constructor; the loader fills these in. */
export interface HonuaMapRuntimeInternals {
  map: MaplibreMap;
  honuaMap: HonuaMap;
  dataset: Dataset;
  composedStyle: HonuaStyleSpecification;
  packageRef: { current: HonuaMapDocument };
  telemetry?: HonuaRuntimeTelemetry;
  popupFactory?: PopupFactory;
  popupRenderer?: PopupRenderer;
  styleSpecValidationMode: RuntimeStyleSpecValidationMode;
  reload: (next: HonuaMapDocument) => Promise<HonuaMapRuntimeReload>;
}

export interface SetViewStateInput {
  bbox?: readonly [number, number, number, number];
  center?: readonly [number, number];
  zoom?: number;
  pitch?: number;
  bearing?: number;
  padding?: number | { top?: number; right?: number; bottom?: number; left?: number };
  animate?: boolean;
}

export type RuntimeHitTestOptions = HonuaHitTestOptions;

export type RuntimePointerInteractionHandler = (
  event: HonuaPointerEvent,
  hit: HonuaHitTestResult,
) => void | Promise<void>;

export interface RuntimePointerInteractionOptions extends RuntimeHitTestOptions {
  readonly event?: "click" | "dblclick" | "mousemove";
}

// ── Runtime ──────────────────────────────────────────────────

export class HonuaMapRuntime implements Disposable {
  public readonly map: MaplibreMap;

  readonly #packageRef: { current: HonuaMapDocument };
  readonly #listeners = new Set<HonuaRuntimeEventListener>();
  readonly #telemetry: HonuaRuntimeTelemetry | undefined;
  readonly #popupFactory: PopupFactory | undefined;
  readonly #popupRenderer: PopupRenderer | undefined;
  readonly #styleSpecValidationMode: RuntimeStyleSpecValidationMode;
  readonly #popupBindings = new Map<string, ActivePopupBinding>();
  readonly #reload: (next: HonuaMapDocument) => Promise<HonuaMapRuntimeReload>;
  #honuaMap: HonuaMap;
  #dataset: Dataset;
  #composedStyle: HonuaStyleSpecification;
  #disposed = false;

  /** @internal — constructed by {@link loadMapDocument}. */
  public constructor(internals: HonuaMapRuntimeInternals) {
    this.map = internals.map;
    this.#honuaMap = internals.honuaMap;
    this.#dataset = internals.dataset;
    this.#composedStyle = internals.composedStyle;
    this.#packageRef = internals.packageRef;
    this.#telemetry = internals.telemetry;
    this.#popupFactory = internals.popupFactory;
    this.#popupRenderer = internals.popupRenderer;
    this.#styleSpecValidationMode = internals.styleSpecValidationMode;
    this.#reload = internals.reload;
  }

  /**
   * The `HonuaMap` owning the current package's sources and layers. The
   * reference is replaced after every successful `updateMapDocument` call so
   * consumers always observe the live source and layer specs rather than
   * the ones captured at first load.
   */
  public get honuaMap(): HonuaMap {
    return this.#honuaMap;
  }

  /**
   * The `Dataset` bound to the current package's source bindings. The
   * reference is replaced after every successful `updateMapDocument` call so
   * a source-binding locator or filter change is visible through
   * `runtime.dataset.source(id)`.
   */
  public get dataset(): Dataset {
    return this.#dataset;
  }

  /** The currently applied package. */
  public get mapPackage(): HonuaMapDocument {
    return this.#packageRef.current;
  }

  /** The composed MapLibre style last handed to the underlying map. */
  public get composedStyle(): HonuaStyleSpecification {
    return this.#composedStyle;
  }

  // ── Operational API ─────────────────────────────────────────

  public getLegend(): LegendEntry[] {
    return buildLegend(this.#packageRef.current.legend, this.#composedStyle);
  }

  public setLayerVisibility(layerId: string, visible: boolean): void {
    this.#assertLive();
    this.map.setLayoutProperty?.(layerId, "visibility", visible ? "visible" : "none");
  }

  public validateStyleExpression(value: unknown): HonuaRuntimeDiagnostic[] {
    return validateRuntimeStyleExpression(value, {
      styleSpecValidationMode: this.#styleSpecValidationMode,
    });
  }

  public validateFilterExpression(filter: unknown, layerId?: string): HonuaRuntimeDiagnostic[] {
    const layerContext = layerId
      ? sourceContextForLayer(this.#composedStyle, this.#packageRef.current, layerId)
      : undefined;
    return validateRuntimeFilterExpression(filter, {
      ...(layerId ? { layerId, path: `layers.${layerId}.filter` } : {}),
      ...(layerContext
        ? {
            sourceId: layerContext.sourceId,
            protocol: layerContext.protocol,
          }
        : {}),
      styleSpecValidationMode: this.#styleSpecValidationMode,
    });
  }

  public addSource(sourceId: string, source: RuntimeSourceSpecification): void {
    this.#assertLive();
    this.#composedStyle = addRuntimeSource(this.#mutationContext(), sourceId, source);
  }

  public updateSource(sourceId: string, source: RuntimeSourceSpecification): void {
    this.#assertLive();
    this.#composedStyle = updateRuntimeSource(this.#mutationContext(), sourceId, source);
  }

  public removeSource(sourceId: string): string[] {
    this.#assertLive();
    const result = removeRuntimeSource(this.#mutationContext(), sourceId);
    this.#composedStyle = result.nextStyle;
    return result.removedLayerIds;
  }

  public addLayer(layer: RuntimeLayerSpecification, order?: RuntimeLayerOrder): void {
    this.#assertLive();
    this.#composedStyle = addRuntimeLayer(this.#mutationContext(), layer, order);
  }

  public updateLayer(layerId: string, update: RuntimeLayerUpdate): void {
    this.#assertLive();
    this.#composedStyle = updateRuntimeLayer(this.#mutationContext(), layerId, update);
  }

  public removeLayer(layerId: string): boolean {
    this.#assertLive();
    const result = removeRuntimeLayer(this.#mutationContext(), layerId);
    this.#composedStyle = result.nextStyle;
    return result.removed;
  }

  public moveLayer(layerId: string, order?: RuntimeLayerOrder): void {
    this.#assertLive();
    this.#composedStyle = moveRuntimeLayer(this.#mutationContext(), layerId, order);
  }

  public setLayerPaint(layerId: string, paint: RuntimePaintSpecification): void {
    this.updateLayer(layerId, { paint });
  }

  public setLayerLayout(layerId: string, layout: RuntimeLayoutSpecification): void {
    this.updateLayer(layerId, { layout });
  }

  public setLayerFilter(layerId: string, filter: RuntimeFilterExpression | undefined): void {
    this.updateLayer(layerId, { filter });
  }

  public refreshSource(sourceId: string): boolean {
    this.#assertLive();
    return refreshRuntimeSource(this.#mutationContext(), sourceId, (event) => this.#emit(event));
  }

  public layerSelectionTarget(layerId: string, id: FeatureId): SourceQualifiedFeatureSelectionTarget {
    return resolveRuntimeLayerSelectionTarget(this.#composedStyle, layerId, id);
  }

  public setFeatureStateForTarget(
    target: RuntimeFeatureStateTarget | SourceQualifiedFeatureSelectionTarget,
    state: Record<string, unknown>,
  ): void {
    this.#assertLive();
    this.map.setFeatureState(normalizeFeatureStateTarget(target), state);
  }

  public getFeatureStateForTarget(
    target: RuntimeFeatureStateTarget | SourceQualifiedFeatureSelectionTarget,
  ): Record<string, unknown> {
    this.#assertLive();
    return this.map.getFeatureState(normalizeFeatureStateTarget(target));
  }

  public removeFeatureStateForTarget(
    target: RuntimeFeatureStateTarget | SourceQualifiedFeatureSelectionTarget,
    key?: string,
  ): void {
    this.#assertLive();
    this.map.removeFeatureState(normalizeFeatureStateTarget(target), key);
  }

  public bindHover(layerId: string, options: RuntimeHoverInteractionOptions = {}): HoverHandle {
    this.#assertLive();
    return bindRuntimeHover(this.#interactionEnv(), layerId, options);
  }

  public bindClick(
    layerId: string,
    handler: RuntimeClickInteractionHandler,
    options: RuntimeClickInteractionOptions = {},
  ): { remove(): void } {
    this.#assertLive();
    return bindRuntimeClick(this.#interactionEnv(), layerId, { handler, options });
  }

  public async hitTest(
    input: HonuaPointerInput | unknown,
    options: RuntimeHitTestOptions = {},
  ): Promise<HonuaHitTestResult> {
    this.#assertLive();
    return runRuntimeHitTest(this.#interactionEnv(), input, options);
  }

  public onPointer(
    handler: RuntimePointerInteractionHandler,
    options: RuntimePointerInteractionOptions = {},
  ): { remove(): void } {
    this.#assertLive();
    return bindRuntimePointer(this.map, (event, opts) => this.hitTest(event, opts), { handler, options });
  }

  public bindSelect(layerId: string, options: RuntimeSelectionInteractionOptions = {}): SelectionHandle {
    this.#assertLive();
    return bindRuntimeSelect(this.#interactionEnv(), layerId, options);
  }

  public bindSelectionToExploration(
    layerId: string,
    view: ExplorationViewController,
    options: RuntimeExplorationSelectionOptions = {},
  ): SelectionHandle {
    this.#assertLive();
    return bindRuntimeSelectionToExploration(this.#interactionEnv(), layerId, { view, options });
  }

  public syncSelectionFromExploration(
    layerId: string,
    view: ExplorationViewController,
    options: Omit<RuntimeExplorationSelectionOptions, "multiSelect" | "onChange" | "onSelectionTargetsChange"> = {},
  ): { remove(): void } {
    this.#assertLive();
    return syncRuntimeSelectionFromExploration(this.#interactionEnv(), layerId, { view, options });
  }

  public bindPopup(layerId: string, binding?: HonuaMapDocumentPopupBinding): { remove(): void } {
    this.#assertLive();
    return bindRuntimePopup(this.#interactionEnv(), layerId, binding);
  }

  public setViewState(view: SetViewStateInput): void {
    this.#assertLive();
    applyRuntimeViewState(this.map, this.#packageRef.current, view);
  }

  /**
   * Diff the current package against `next`. Applies the change
   * incrementally when safe; falls back to `map.setStyle` for structural
   * changes. Preserves unknown fields from `next` on round-trip.
   */
  public async updateMapDocument(next: HonuaMapDocument): Promise<void> {
    this.#assertLive();
    const span = this.#startSpan("update", next.mapPackageId, { previousId: this.#packageRef.current.mapPackageId });
    try {
      await executeRuntimeDocumentUpdate(
        {
          map: this.map,
          honuaMap: this.#honuaMap,
          composedStyle: this.#composedStyle,
          packageRef: this.#packageRef,
          popupBindings: this.#popupBindings,
          reload: this.#reload,
          commitState: (outcome) => {
            this.#honuaMap = outcome.honuaMap;
            this.#dataset = outcome.dataset;
            this.#composedStyle = outcome.composedStyle;
          },
          emit: (event) => this.#emit(event),
        },
        next,
      );
      this.#finishSpan(span);
    } catch (error) {
      this.#finishSpan(span, error);
      if (error instanceof HonuaMapDocumentError) throw error;
      throw new HonuaMapDocumentError("updateMapDocument failed", {
        packageId: next.mapPackageId,
        stage: "update",
        cause: error,
      });
    }
  }

  public on(listener: HonuaRuntimeEventListener): { remove(): void } {
    this.#listeners.add(listener);
    return {
      remove: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  /** @internal used by the loader to emit `package-loaded`. */
  public _emit(event: HonuaRuntimeEvent): void {
    this.#emit(event);
  }

  /**
   * Surface a per-source failure detected outside the loader path —
   * typically a query / stream rejection in a mixed-source fan-out
   * (the canonical consumer is `#29`'s operator components).
   */
  public reportSourceError(sourceId: string, error: unknown): void {
    if (this.#disposed) return;
    if (this.#telemetry?.error) {
      const startedAt = Date.now();
      this.#telemetry.error({
        kind: "source-bind",
        packageId: this.#packageRef.current.mapPackageId,
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        detail: { sourceId },
        error,
      });
    }
    this.#emit({ type: "source-error", sourceId, error });
  }

  public dispose(): void {
    if (this.#disposed) return;
    const span = this.#startSpan("dispose", this.#packageRef.current.mapPackageId);
    try {
      for (const binding of this.#popupBindings.values()) binding.handle.remove();
      this.#popupBindings.clear();

      for (const layer of this.#composedStyle.layers) {
        this.map.removeLayer?.(layer.id);
      }
      for (const sourceId of Object.keys(this.#composedStyle.sources)) {
        this.map.removeSource?.(sourceId);
      }
      this.#honuaMap.clear();
      this.#emit({ type: "disposed", packageId: this.#packageRef.current.mapPackageId });
      this.#listeners.clear();
      this.#disposed = true;
      this.#finishSpan(span);
    } catch (error) {
      this.#finishSpan(span, error);
      throw error;
    }
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  // ── Private helpers ─────────────────────────────────────────

  #mutationContext(): RuntimeStyleMutationContext {
    return {
      map: this.map,
      honuaMap: this.#honuaMap,
      composedStyle: this.#composedStyle,
      mapPackage: this.#packageRef.current,
      styleSpecValidationMode: this.#styleSpecValidationMode,
    };
  }

  #interactionEnv(): RuntimeInteractionEnv {
    return {
      map: this.map,
      dataset: this.#dataset,
      composedStyle: this.#composedStyle,
      mapPackage: this.#packageRef.current,
      popupFactory: this.#popupFactory,
      popupRenderer: this.#popupRenderer,
      popupBindings: this.#popupBindings,
    };
  }

  #emit(event: HonuaRuntimeEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  #assertLive(): void {
    if (this.#disposed) {
      throw new HonuaMapDocumentError("runtime is disposed", {
        packageId: this.#packageRef.current.mapPackageId,
        stage: "dispose",
      });
    }
  }

  #startSpan(
    kind: HonuaRuntimeTelemetrySpan["kind"],
    packageId: string | undefined,
    detail?: Record<string, unknown>,
  ): HonuaRuntimeTelemetrySpan {
    const span: HonuaRuntimeTelemetrySpan = { kind, packageId, startedAt: Date.now(), detail };
    this.#telemetry?.before?.(span);
    return span;
  }

  #finishSpan(span: HonuaRuntimeTelemetrySpan, error?: unknown): void {
    const finishedAt = Date.now();
    const result: HonuaRuntimeTelemetrySpanResult = {
      ...span,
      finishedAt,
      durationMs: finishedAt - span.startedAt,
    };
    if (error !== undefined) {
      result.error = error;
      this.#telemetry?.error?.(result);
    } else {
      this.#telemetry?.after?.(result);
    }
  }
}

// ── Re-exports for barrel ────────────────────────────────────

export type { MapDocumentDiff } from "./diff.js";
export type { PopupFactory, PopupRenderer, PopupBindingHandle } from "./popups.js";
export type { LegendEntry } from "./legend.js";
