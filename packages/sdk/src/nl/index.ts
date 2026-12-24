/**
 * Turn a sentence into a filter with your own translator or endpoint, and apply it.
 * @packageDocumentation
 */

import type { BBox, Feature } from "geojson";
import { isBuiltInBasemap, readSharedPreset } from "../cartography/shared-link.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { clientTransport } from "../http.js";
import type { FilterExpr, HonuaClient, VisualizationPreset } from "../types.js";

export interface NaturalLanguageCamera {
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly bounds?: BBox;
  readonly duration?: number;
}

export interface NaturalLanguageResult {
  readonly prompt: string;
  readonly summary?: string;
  readonly filter?: FilterExpr | null;
  readonly clearFilters?: boolean;
  readonly searchText?: string | null;
  readonly where?: string;
  readonly camera?: NaturalLanguageCamera | null;
  readonly basemap?: string | null;
  readonly visualization?: VisualizationPreset | null;
  readonly layerVisibility?: Readonly<Record<string, boolean>>;
  readonly selectedFeatureId?: string | null;
  readonly raw?: unknown;
}

export interface TranslateNaturalLanguageOptions {
  /** Address of your translation service. No Honua server has one. */
  readonly endpoint?: string;
  readonly collectionId?: string;
  readonly fields?: readonly string[];
  readonly bbox?: BBox;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly translator?: (
    prompt: string,
    meta: { readonly collectionId?: string; readonly fields?: readonly string[]; readonly bbox?: BBox },
  ) => Promise<Partial<NaturalLanguageResult>> | Partial<NaturalLanguageResult>;
  readonly signal?: AbortSignal;
}

export interface NlContextLike {
  getSnapshot?(): {
    readonly allFeatures?: readonly Feature[];
    readonly features?: readonly Feature[];
  };
  setFilter?(ownerId: string, expr: FilterExpr | null, options?: { readonly label?: string }): void;
  clearFilters?(options?: { readonly keepBase?: boolean; readonly keepPinned?: boolean }): void;
  setSearch?(text: string): void;
  setCamera?(camera: NaturalLanguageCamera | null): void;
  setBasemap?(basemap: string): void;
  setVisualization?(preset: VisualizationPreset | null): void;
  toggleLayer?(layerId: string, visible?: boolean): void;
  selectFeature?(feature: Feature | null, options?: { readonly openDrawer?: boolean }): void;
}

export interface ApplyNaturalLanguageOptions {
  readonly filterOwnerId?: string;
  readonly openDrawer?: boolean;
  /** Addresses of styles that a result may choose, besides the built-in basemaps. */
  readonly basemaps?: readonly string[];
}

export interface ApplyNaturalLanguageSummary {
  readonly applied: readonly string[];
}

function buildNlPayload(prompt: string, options: TranslateNaturalLanguageOptions): Record<string, unknown> {
  return {
    prompt,
    ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    ...(options.fields?.length ? { fields: options.fields } : {}),
    ...(options.bbox ? { bbox: options.bbox } : {}),
    ...(options.context ? { context: options.context } : {}),
  };
}

/**
 * Translate a natural-language geospatial prompt into structured filters, camera,
 * visualization, and layer visibility cues with the `translator` or the `endpoint` that the caller provides.
 */
export async function translateNaturalLanguageQuery(
  client: HonuaClient,
  prompt: string,
  options: TranslateNaturalLanguageOptions = {},
): Promise<NaturalLanguageResult> {
  const trimmed = prompt.trim();
  if (!trimmed) throw new HonuaValidationError("Natural-language prompt must not be empty");

  if (options.translator) {
    const out = await options.translator(trimmed, {
      collectionId: options.collectionId,
      fields: options.fields,
      bbox: options.bbox,
    });
    return { ...out, prompt: trimmed, raw: out.raw ?? out };
  }

  if (!options.endpoint) throw new HonuaCapabilityNotSupportedError("language translation", "honua");
  const data = await clientTransport(client).json<Partial<NaturalLanguageResult>>(options.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildNlPayload(trimmed, options)),
    signal: options.signal,
  });
  return { ...data, prompt: trimmed, raw: data };
}

function applySelectionCue(
  context: NlContextLike,
  selectedId: string | null | undefined,
  options: ApplyNaturalLanguageOptions,
): string | null {
  if (selectedId === undefined || !context.selectFeature) return null;
  if (selectedId === null) {
    context.selectFeature(null, { openDrawer: false });
    return "clearSelection";
  }
  const snap = context.getSnapshot?.();
  const pool = snap?.allFeatures ?? snap?.features ?? [];
  const match = pool.find((f) => {
    const props = f.properties as Record<string, unknown> | null | undefined;
    const fid = f.id ?? props?.id;
    return fid !== undefined && String(fid) === selectedId;
  });
  if (!match) return null;
  context.selectFeature(match, { openDrawer: options.openDrawer ?? true });
  return "selection";
}

/**
 * Apply a translated `NaturalLanguageResult` (filters, camera, basemap, visualization,
 * layer visibility, selection) directly onto an `ExplorationContext`-shaped object. The result is not trusted: a
 * basemap has to be built in or named in `basemaps`, and colors that are no colors are left out.
 */
export function applyNaturalLanguageResult(
  context: NlContextLike,
  result: NaturalLanguageResult,
  options: ApplyNaturalLanguageOptions = {},
): ApplyNaturalLanguageSummary {
  const applied: string[] = [];
  const ownerId = options.filterOwnerId ?? "nl";
  const run = (cond: unknown, label: string, fn: () => void) => {
    if (!cond) return;
    fn();
    applied.push(label);
  };
  run(result.clearFilters && context.clearFilters, "clearFilters", () =>
    context.clearFilters?.({ keepBase: true, keepPinned: true }),
  );
  run(result.filter !== undefined && context.setFilter, result.filter ? "filter" : "clearFilter", () =>
    context.setFilter?.(ownerId, result.filter ?? null, { label: result.summary ?? result.prompt }),
  );
  run(result.searchText !== undefined && context.setSearch, "search", () =>
    context.setSearch?.(result.searchText ?? ""),
  );
  run(result.camera && context.setCamera, "camera", () => context.setCamera?.(result.camera ?? null));
  const { basemap, visualization } = result;
  const isOffered = basemap && (isBuiltInBasemap(basemap) || options.basemaps?.includes(basemap));
  run(isOffered && context.setBasemap, "basemap", () => context.setBasemap?.(basemap!));
  const preset = readSharedPreset(visualization);
  run((preset || visualization === null) && context.setVisualization, "visualization", () =>
    context.setVisualization?.(preset),
  );
  run(result.layerVisibility && context.toggleLayer, "layers", () => {
    for (const [id, vis] of Object.entries(result.layerVisibility ?? {})) context.toggleLayer?.(id, vis);
  });
  const selApplied = applySelectionCue(context, result.selectedFeatureId, options);
  if (selApplied) applied.push(selApplied);
  return { applied };
}
