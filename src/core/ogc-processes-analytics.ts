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

interface ResolvedAnalyticsHelpers {
  readonly buildPrimaryInputs: OgcAnalyticsHelperTuple[0];
  readonly coerceOverlay: OgcAnalyticsHelperTuple[1];
  readonly formatFieldList: OgcAnalyticsHelperTuple[2];
  readonly formatWireNumber: OgcAnalyticsHelperTuple[3];
  readonly encodeUtf8Base64: OgcAnalyticsHelperTuple[4];
  readonly isFeatureCollection: OgcAnalyticsHelperTuple[5];
}

function unpackHelpers(tuple: OgcAnalyticsHelperTuple): ResolvedAnalyticsHelpers {
  const [buildPrimaryInputs, coerceOverlay, formatFieldList, formatWireNumber, encodeUtf8Base64, isFeatureCollection] =
    tuple;
  return {
    buildPrimaryInputs,
    coerceOverlay,
    formatFieldList,
    formatWireNumber,
    encodeUtf8Base64,
    isFeatureCollection,
  };
}

function copyStringFields(base: OgcJsonObject, source: unknown, keys: readonly string[]): OgcJsonObject {
  const next: OgcJsonObject = { ...base };
  if (!source || typeof source !== "object") return next;
  const record = source as Record<string, unknown>;
  for (const key of keys) {
    if (typeof record[key] === "string" && record[key]) next[key] = record[key];
  }
  return next;
}

function copyNumericFields(
  base: OgcJsonObject,
  source: unknown,
  spec: { readonly keys: readonly string[]; readonly formatWireNumber: OgcAnalyticsHelperTuple[3] },
): OgcJsonObject {
  const next: OgcJsonObject = { ...base };
  if (!source || typeof source !== "object") return next;
  const record = source as Record<string, unknown>;
  for (const key of spec.keys) {
    if (typeof record[key] === "number") next[key] = spec.formatWireNumber(record[key], key);
  }
  return next;
}

function formatPositiveWireNumber(value: number, name: string, formatWireNumber: OgcAnalyticsHelperTuple[3]): string {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be > 0.`);
  return formatWireNumber(value, name);
}

function resolveRasterSource(source: RasterSourceInput): OgcJsonObject {
  if (typeof source === "string") {
    if (!source.trim()) throw new TypeError("Raster source required.");
    return { source };
  }
  if ("source" in source) return { source: source.source };
  if ("layerId" in source) return { layerId: String(source.layerId) };
  if ("rasterId" in source) return { rasterId: String(source.rasterId) };
  throw new TypeError("Invalid raster source.");
}

const VECTOR_ANALYTICS_BUILDERS: Readonly<
  Record<AnalyticsChainOp, (helpers: ResolvedAnalyticsHelpers, args: readonly unknown[]) => OgcJsonObject>
> = {
  spatialJoin: (helpers, [joinLayer, options]) =>
    copyStringFields({ join: helpers.coerceOverlay(joinLayer as OverlayInput) }, options, ["predicate", "statistics"]),
  summarize: (helpers, [options]) => {
    const caseFields = helpers.formatFieldList((options as OgcSummarizeOptions | undefined)?.caseFields);
    return copyStringFields(caseFields ? { caseFields } : {}, options, ["statistics"]);
  },
  near: (helpers, [nearLayer, options]) =>
    copyNumericFields(
      copyStringFields({ near: helpers.coerceOverlay(nearLayer as OverlayInput) }, options, ["nearIdField"]),
      options,
      { keys: ["searchRadius"], formatWireNumber: helpers.formatWireNumber },
    ),
  cluster: (helpers, [options]) =>
    copyNumericFields(copyStringFields({}, options, ["algorithm"]), options, {
      keys: ["eps", "minPoints", "k"],
      formatWireNumber: helpers.formatWireNumber,
    }),
  density: (helpers, [options]) => {
    const densityOptions = options as OgcDensityOptions;
    const cellSize = formatPositiveWireNumber(densityOptions.cellSize, "cellSize", helpers.formatWireNumber);
    return copyStringFields({ cellSize }, densityOptions, ["mode", "weightField"]);
  },
  hotspot: (helpers, [options]) => {
    const hotspotOptions = options as OgcHotspotOptions;
    const field = hotspotOptions.field.trim();
    if (!field) throw new RangeError("field required.");
    const distanceBand = formatPositiveWireNumber(
      hotspotOptions.distanceBand,
      "distanceBand",
      helpers.formatWireNumber,
    );
    return { field, distanceBand };
  },
};

const RASTER_ANALYTICS_BUILDERS: Readonly<
  Record<
    Exclude<AnalyticsOp, AnalyticsChainOp>,
    (helpers: ResolvedAnalyticsHelpers, args: readonly unknown[]) => OgcJsonObject
  >
> = {
  zonalStatistics: (helpers, [source, zones, options]) => {
    const encodedZones = helpers.isFeatureCollection(zones) ? helpers.encodeUtf8Base64(JSON.stringify(zones)) : zones;
    if (typeof encodedZones !== "string" || !encodedZones.trim()) throw new TypeError("zones required.");
    const statistics = helpers.formatFieldList((options as OgcZonalStatisticsOptions | undefined)?.statistics);
    const base: OgcJsonObject = {
      ...resolveRasterSource(source as RasterSourceInput),
      zones: encodedZones,
      ...(statistics ? { statistics } : {}),
    };
    return copyNumericFields(base, options, { keys: ["band"], formatWireNumber: helpers.formatWireNumber });
  },
  mapAlgebra: (helpers, [sources, expression, options]) => {
    const rasterSources = sources as readonly string[];
    const formula = expression as string;
    if (!rasterSources.length || !formula.trim()) throw new RangeError("sources and expression required.");
    const base = copyStringFields({ sources: rasterSources.join("|"), expression: formula }, options, ["dataType"]);
    return copyNumericFields(base, options, { keys: ["noData"], formatWireNumber: helpers.formatWireNumber });
  },
  spectralIndex: (helpers, [indexName, bands, options]) => {
    const indexOptions = options as OgcSpectralIndexOptions | undefined;
    const base = copyStringFields({ index: indexName as string }, bands, ["red", "nir", "green", "swir", "blue"]);
    const withSoil =
      indexOptions?.soilFactor !== undefined
        ? { ...base, L: helpers.formatWireNumber(indexOptions.soilFactor, "soilFactor") }
        : base;
    return copyNumericFields(withSoil, indexOptions, { keys: ["noData"], formatWireNumber: helpers.formatWireNumber });
  },
  viewshed: (helpers, [source, observer]) =>
    copyNumericFields(resolveRasterSource(source as RasterSourceInput), observer, {
      keys: ["observerX", "observerY", "observerHeight", "targetHeight", "maxDistance"],
      formatWireNumber: helpers.formatWireNumber,
    }),
  slope: (helpers, [source, options]) =>
    copyNumericFields(copyStringFields(resolveRasterSource(source as RasterSourceInput), options, ["units"]), options, {
      keys: ["zFactor"],
      formatWireNumber: helpers.formatWireNumber,
    }),
  contour: (helpers, [source, interval, options]) => {
    const base: OgcJsonObject = {
      ...resolveRasterSource(source as RasterSourceInput),
      interval: formatPositiveWireNumber(interval as number, "interval", helpers.formatWireNumber),
    };
    return copyNumericFields(base, options, { keys: ["base"], formatWireNumber: helpers.formatWireNumber });
  },
};

export function buildAnalyticsJob(
  operation: AnalyticsOp,
  helperTuple: OgcAnalyticsHelperTuple,
  args: readonly unknown[],
): { readonly processId: string; readonly inputs: OgcJsonObject; readonly execution?: OgcProcessExecutionOptions } {
  const helpers = unpackHelpers(helperTuple);
  const processId = OGC_ANALYTICS_PROCESS_IDS[operation];
  const execution =
    operation === "viewshed"
      ? (args[2] as OgcProcessExecutionOptions | undefined)
      : (args[args.length - 1] as { execution?: OgcProcessExecutionOptions } | undefined)?.execution;
  if (operation in VECTOR_ANALYTICS_BUILDERS) {
    const [primaryLayer, ...stepArgs] = args;
    const stepInputs = VECTOR_ANALYTICS_BUILDERS[operation as AnalyticsChainOp](helpers, stepArgs);
    return {
      processId,
      inputs: { ...helpers.buildPrimaryInputs(primaryLayer as LayerInput), ...stepInputs },
      execution,
    };
  }
  const rasterInputs = RASTER_ANALYTICS_BUILDERS[operation as Exclude<AnalyticsOp, AnalyticsChainOp>](helpers, args);
  return { processId, inputs: rasterInputs, execution };
}
