import type { BBox, Feature } from "geojson";
import { type RequestClientLike, sendClientJson } from "../client-request.js";
import { HonuaValidationError } from "../errors.js";
import type { FilterExpr, HonuaClient, HonuaOptions, VisualizationPreset } from "../types.js";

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

export type NlRequestClient = RequestClientLike;

export type NlClientInput = HonuaClient | HonuaOptions | NlRequestClient;

export interface TranslateNaturalLanguageOptions {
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
  readonly headers?: Readonly<Record<string, string>>;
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
}

export interface ApplyNaturalLanguageSummary {
  readonly applied: readonly string[];
}

const DEFAULT_NL_ENDPOINT = "/api/v1/nl/translate";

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
 * visualization, and layer visibility cues via Honua Server or a caller-provided translator.
 */
export async function translateNaturalLanguageQuery(
  client: NlClientInput,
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

  const data = await sendClientJson<Partial<NaturalLanguageResult>>(client, options.endpoint ?? DEFAULT_NL_ENDPOINT, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...options.headers },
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
    const fid = f.id ?? props?.id ?? props?.tmk ?? props?.name;
    return fid !== undefined && String(fid) === selectedId;
  });
  if (!match) return null;
  context.selectFeature(match, { openDrawer: options.openDrawer ?? true });
  return "selection";
}

/**
 * Apply a translated `NaturalLanguageResult` (filters, camera, basemap, visualization,
 * layer visibility, selection) directly onto an `ExplorationContext`-shaped object.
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
  run(result.basemap && context.setBasemap, "basemap", () => context.setBasemap?.(result.basemap!));
  run(result.visualization !== undefined && context.setVisualization, "visualization", () =>
    context.setVisualization?.(result.visualization ?? null),
  );
  run(result.layerVisibility && context.toggleLayer, "layers", () => {
    for (const [id, vis] of Object.entries(result.layerVisibility ?? {})) context.toggleLayer?.(id, vis);
  });
  const selApplied = applySelectionCue(context, result.selectedFeatureId, options);
  if (selApplied) applied.push(selApplied);
  return { applied };
}
