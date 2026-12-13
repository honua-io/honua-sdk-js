import type { BBox, Feature } from "geojson";
import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { CLIENT_TRANSPORTS, createHttpTransport } from "../http.js";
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

export interface NlRequestClient {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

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

  const endpoint = options.endpoint ?? DEFAULT_NL_ENDPOINT;
  const payload: Record<string, unknown> = {
    prompt: trimmed,
    ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    ...(options.fields?.length ? { fields: options.fields } : {}),
    ...(options.bbox ? { bbox: options.bbox } : {}),
    ...(options.context ? { context: options.context } : {}),
  };
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...options.headers,
  };
  const body = JSON.stringify(payload);

  const custom = client as NlRequestClient;
  let data: Partial<NaturalLanguageResult>;
  if (typeof custom.request === "function") {
    const base = (custom.baseUrl ?? custom.url ?? "").replace(/\/+$/, "");
    const targetUrl = /^https?:\/\//i.test(endpoint) ? endpoint : base ? `${base}${endpoint}` : endpoint;
    const res = await custom.request(targetUrl, {
      method: "POST",
      headers: { ...custom.headers, ...headers },
      body,
      signal: options.signal,
    });
    if (!res.ok) {
      throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, {
        url: targetUrl,
        method: "POST",
      });
    }
    data = (await res.json()) as Partial<NaturalLanguageResult>;
  } else {
    const transport = CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
    data = await transport.json<Partial<NaturalLanguageResult>>(endpoint, {
      method: "POST",
      headers,
      body,
      signal: options.signal,
    });
  }

  return { ...data, prompt: trimmed, raw: data };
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

  if (result.clearFilters && context.clearFilters) {
    context.clearFilters({ keepBase: true, keepPinned: true });
    applied.push("clearFilters");
  }
  if (result.filter !== undefined && context.setFilter) {
    context.setFilter(ownerId, result.filter, { label: result.summary ?? result.prompt });
    applied.push(result.filter ? "filter" : "clearFilter");
  }
  if (result.searchText !== undefined && context.setSearch) {
    context.setSearch(result.searchText ?? "");
    applied.push("search");
  }
  if (result.camera && context.setCamera) {
    context.setCamera(result.camera);
    applied.push("camera");
  }
  if (result.basemap && context.setBasemap) {
    context.setBasemap(result.basemap);
    applied.push("basemap");
  }
  if (result.visualization !== undefined && context.setVisualization) {
    context.setVisualization(result.visualization);
    applied.push("visualization");
  }
  if (result.layerVisibility && context.toggleLayer) {
    for (const [layerId, visible] of Object.entries(result.layerVisibility)) {
      context.toggleLayer(layerId, visible);
    }
    applied.push("layers");
  }
  if (result.selectedFeatureId !== undefined && context.selectFeature) {
    if (result.selectedFeatureId === null) {
      context.selectFeature(null, { openDrawer: false });
      applied.push("clearSelection");
    } else {
      const snap = context.getSnapshot?.();
      const pool = snap?.allFeatures ?? snap?.features ?? [];
      const match = pool.find((f) => {
        const props = f.properties as Record<string, unknown> | null | undefined;
        const fid = f.id ?? props?.id ?? props?.tmk ?? props?.name;
        return fid !== undefined && String(fid) === result.selectedFeatureId;
      });
      if (match) {
        context.selectFeature(match, { openDrawer: options.openDrawer ?? true });
        applied.push("selection");
      }
    }
  }

  return { applied };
}
