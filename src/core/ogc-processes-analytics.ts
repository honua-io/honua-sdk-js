/**
 * Input builders for the top-12 spatial analytics and raster/surface
 * geoprocessing tools verified against `honua-server` `BuiltInProcessCatalog.cs`.
 *
 * Kept free of runtime module imports so bundlers split this module as a leaf
 * chunk loaded on demand by `HonuaOgcProcesses` and `HonuaOgcProcessChain`.
 *
 * @module
 */

import type { GeoJsonFeatureCollectionLike, OgcJsonObject } from "./ogc-processes-models.js";
import type { LayerInput, OgcProcessExecutionOptions, OverlayInput } from "./ogc-processes-sink.js";

export type OgcSpatialJoinPredicate = "intersects" | "contains" | "within";
export type OgcClusterAlgorithm = "dbscan" | "kmeans";
export type OgcDensityMode = "hex" | "square";
export type OgcSpectralIndexName = "NDVI" | "NDWI" | "NDBI" | "SAVI" | "EVI";
export type OgcSlopeUnits = "degrees" | "percent";
export type OgcRasterDataType = "Byte" | "Int16" | "UInt16" | "Int32" | "UInt32" | "Float32" | "Float64";

export type RasterSourceInput =
  | string
  | { readonly source: string }
  | { readonly layerId: string | number }
  | { readonly rasterId: string | number };

export interface OgcSpatialJoinOptions {
  readonly predicate?: OgcSpatialJoinPredicate;
  readonly statistics?: string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcSummarizeOptions {
  readonly caseFields?: readonly string[] | string;
  readonly statistics?: string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcNearOptions {
  readonly nearIdField?: string;
  readonly searchRadius?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcClusterOptions {
  readonly algorithm?: OgcClusterAlgorithm;
  readonly eps?: number;
  readonly minPoints?: number;
  readonly k?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcDensityOptions {
  readonly cellSize: number;
  readonly mode?: OgcDensityMode;
  readonly weightField?: string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcHotspotOptions {
  readonly field: string;
  readonly distanceBand: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcZonalStatisticsOptions {
  readonly band?: number;
  readonly statistics?: readonly string[] | string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcMapAlgebraOptions {
  readonly dataType?: OgcRasterDataType;
  readonly noData?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcSpectralIndexBands {
  readonly red?: string;
  readonly nir?: string;
  readonly green?: string;
  readonly swir?: string;
  readonly blue?: string;
}

export interface OgcSpectralIndexOptions {
  readonly soilFactor?: number;
  readonly noData?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcViewshedObserver {
  readonly observerX: number;
  readonly observerY: number;
  readonly observerHeight?: number;
  readonly targetHeight?: number;
  readonly maxDistance?: number;
}

export interface OgcSlopeOptions {
  readonly units?: OgcSlopeUnits;
  readonly zFactor?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcContourOptions {
  readonly base?: number;
  readonly execution?: OgcProcessExecutionOptions;
}

/** Typed top-12 fluent spatial/raster analytics methods merged onto {@link HonuaOgcProcesses}. */
export interface HonuaOgcProcessesAnalyticsMethods {
  spatialJoin(input: LayerInput, join: OverlayInput, options?: OgcSpatialJoinOptions): Promise<OgcJsonObject>;
  summarize(input: LayerInput, options?: OgcSummarizeOptions): Promise<OgcJsonObject>;
  near(input: LayerInput, near: OverlayInput, options?: OgcNearOptions): Promise<OgcJsonObject>;
  cluster(input: LayerInput, options?: OgcClusterOptions): Promise<OgcJsonObject>;
  density(input: LayerInput, options: OgcDensityOptions): Promise<OgcJsonObject>;
  hotspot(input: LayerInput, options: OgcHotspotOptions): Promise<OgcJsonObject>;
  zonalStatistics(
    source: RasterSourceInput,
    zones: GeoJsonFeatureCollectionLike | string,
    options?: OgcZonalStatisticsOptions,
  ): Promise<OgcJsonObject>;
  mapAlgebra(sources: readonly string[], expression: string, options?: OgcMapAlgebraOptions): Promise<OgcJsonObject>;
  spectralIndex(
    index: OgcSpectralIndexName,
    bands: OgcSpectralIndexBands,
    options?: OgcSpectralIndexOptions,
  ): Promise<OgcJsonObject>;
  viewshed(
    source: RasterSourceInput,
    observer: OgcViewshedObserver,
    options?: OgcProcessExecutionOptions,
  ): Promise<OgcJsonObject>;
  slope(source: RasterSourceInput, options?: OgcSlopeOptions): Promise<OgcJsonObject>;
  contour(source: RasterSourceInput, interval: number, options?: OgcContourOptions): Promise<OgcJsonObject>;
}

export const OGC_ANALYTICS_PROCESS_IDS = {
  spatialJoin: "analytics.spatial-join-managed",
  summarize: "statistics.summarize",
  near: "proximity.near",
  cluster: "analytics.cluster-managed",
  density: "analytics.density-managed",
  hotspot: "analytics.hotspot-managed",
  zonalStatistics: "raster.zonal-statistics",
  mapAlgebra: "raster.map-algebra",
  spectralIndex: "raster.spectral-index",
  viewshed: "surface.viewshed",
  slope: "surface.slope",
  contour: "surface.contour",
} as const;

export type AnalyticsChainOp = "spatialJoin" | "summarize" | "near" | "cluster" | "density" | "hotspot";
export type AnalyticsOp = keyof typeof OGC_ANALYTICS_PROCESS_IDS;

/** Tuple of pure helpers passed from `ogc-processes-fluent` to keep this module a 0-import leaf chunk. */
export type OgcAnalyticsHelperTuple = readonly [
  primaryInputs: (input: LayerInput) => OgcJsonObject,
  coerceOverlay: (input: OverlayInput) => OgcJsonObject | string,
  formatFieldList: (fields?: readonly string[] | string) => string | undefined,
  formatWireNumber: (value: number, name: string) => string,
  encodeUtf8Base64: (text: string) => string,
  isFeatureCollection: (value: unknown) => value is GeoJsonFeatureCollectionLike,
];

function cpStr(out: OgcJsonObject, src: unknown, keys: readonly string[]): OgcJsonObject {
  const next: OgcJsonObject = { ...out };
  if (!src || typeof src !== "object") return next;
  const rec = src as Record<string, unknown>;
  for (const k of keys) if (typeof rec[k] === "string" && rec[k]) next[k] = rec[k];
  return next;
}

function cpNum(
  out: OgcJsonObject,
  src: unknown,
  spec: readonly [readonly string[], OgcAnalyticsHelperTuple[3]],
): OgcJsonObject {
  const next: OgcJsonObject = { ...out };
  if (!src || typeof src !== "object") return next;
  const rec = src as Record<string, unknown>;
  for (const k of spec[0]) if (typeof rec[k] === "number") next[k] = spec[1](rec[k], k);
  return next;
}

function pos(v: number, name: string, fmt: OgcAnalyticsHelperTuple[3]): string {
  if (!Number.isFinite(v) || v <= 0) throw new RangeError(`${name} must be > 0.`);
  return fmt(v, name);
}

function rasterSrc(src: RasterSourceInput): OgcJsonObject {
  if (typeof src === "string") {
    if (!src.trim()) throw new TypeError("Raster source required.");
    return { source: src };
  }
  if ("source" in src) return { source: src.source };
  if ("layerId" in src) return { layerId: String(src.layerId) };
  if ("rasterId" in src) return { rasterId: String(src.rasterId) };
  throw new TypeError("Invalid raster source.");
}

const CHAIN_BUILDERS: Readonly<
  Record<AnalyticsChainOp, (h: OgcAnalyticsHelperTuple, a: readonly unknown[]) => OgcJsonObject>
> = {
  spatialJoin: (h, [j, o]) => cpStr({ join: h[1](j as OverlayInput) }, o, ["predicate", "statistics"]),
  summarize: (h, [o]) => {
    const cf = h[2]((o as OgcSummarizeOptions | undefined)?.caseFields);
    return cpStr(cf ? { caseFields: cf } : {}, o, ["statistics"]);
  },
  near: (h, [n, o]) => cpNum(cpStr({ near: h[1](n as OverlayInput) }, o, ["nearIdField"]), o, [["searchRadius"], h[3]]),
  cluster: (h, [o]) => cpNum(cpStr({}, o, ["algorithm"]), o, [["eps", "minPoints", "k"], h[3]]),
  density: (h, [o]) => {
    const opts = o as OgcDensityOptions;
    return cpStr({ cellSize: pos(opts.cellSize, "cellSize", h[3]) }, opts, ["mode", "weightField"]);
  },
  hotspot: (h, [o]) => {
    const opts = o as OgcHotspotOptions;
    const field = opts.field.trim();
    if (!field) throw new RangeError("field required.");
    return { field, distanceBand: pos(opts.distanceBand, "distanceBand", h[3]) };
  },
};

const RASTER_BUILDERS: Readonly<
  Record<Exclude<AnalyticsOp, AnalyticsChainOp>, (h: OgcAnalyticsHelperTuple, a: readonly unknown[]) => OgcJsonObject>
> = {
  zonalStatistics: (h, [s, z, o]) => {
    const enc = h[5](z) ? h[4](JSON.stringify(z)) : z;
    if (typeof enc !== "string" || !enc.trim()) throw new TypeError("zones required.");
    const st = h[2]((o as OgcZonalStatisticsOptions | undefined)?.statistics);
    return cpNum({ ...rasterSrc(s as RasterSourceInput), zones: enc, ...(st ? { statistics: st } : {}) }, o, [
      ["band"],
      h[3],
    ]);
  },
  mapAlgebra: (h, [s, expr, o]) => {
    const srcs = s as readonly string[];
    const e = expr as string;
    if (!srcs.length || !e.trim()) throw new RangeError("sources and expression required.");
    return cpNum(cpStr({ sources: srcs.join("|"), expression: e }, o, ["dataType"]), o, [["noData"], h[3]]);
  },
  spectralIndex: (h, [idx, bands, o]) => {
    const opts = o as OgcSpectralIndexOptions | undefined;
    const out = cpStr({ index: idx as string }, bands, ["red", "nir", "green", "swir", "blue"]);
    if (opts?.soilFactor !== undefined) out.L = h[3](opts.soilFactor, "soilFactor");
    return cpNum(out, opts, [["noData"], h[3]]);
  },
  viewshed: (h, [s, obs]) =>
    cpNum(rasterSrc(s as RasterSourceInput), obs, [
      ["observerX", "observerY", "observerHeight", "targetHeight", "maxDistance"],
      h[3],
    ]),
  slope: (h, [s, o]) => cpNum(cpStr(rasterSrc(s as RasterSourceInput), o, ["units"]), o, [["zFactor"], h[3]]),
  contour: (h, [s, iv, o]) =>
    cpNum({ ...rasterSrc(s as RasterSourceInput), interval: pos(iv as number, "interval", h[3]) }, o, [["base"], h[3]]),
};

export function buildAnalyticsJob(
  op: AnalyticsOp,
  h: OgcAnalyticsHelperTuple,
  args: readonly unknown[],
): { readonly processId: string; readonly inputs: OgcJsonObject; readonly execution?: OgcProcessExecutionOptions } {
  const processId = OGC_ANALYTICS_PROCESS_IDS[op];
  const execution =
    op === "viewshed"
      ? (args[2] as OgcProcessExecutionOptions | undefined)
      : (args[args.length - 1] as { execution?: OgcProcessExecutionOptions } | undefined)?.execution;
  if (op in CHAIN_BUILDERS) {
    const [input, ...rest] = args;
    const inputs = { ...h[0](input as LayerInput), ...CHAIN_BUILDERS[op as AnalyticsChainOp](h, rest) };
    return { processId, inputs, execution };
  }
  return { processId, inputs: RASTER_BUILDERS[op as Exclude<AnalyticsOp, AnalyticsChainOp>](h, args), execution };
}
