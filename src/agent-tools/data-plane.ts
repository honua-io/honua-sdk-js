import { type CsvGeoJsonFeature, writeCsvFeatures } from "../cloud-native/csv.js";
import type {
  AggregationFn,
  AggregationMetric,
  AggregationSpec,
  Dataset,
  Query,
  Result,
  Source,
  SourceId,
} from "../contract/types.js";
import { geoServicesGeometryToGeoJSON } from "../core/geoservices-geojson.js";
import { envelope } from "../core/spatial-filter.js";
import type { HonuaTypedFeature } from "../core/types.js";
import {
  DATA_PLANE_DEFINITIONS,
  type DataPlaneAgentTarget,
  type DataPlaneAgentToolName,
  type DataPlaneAgentToolResult,
  type DataPlaneAgentToolsOptions,
  type DataPlaneAgentToolset,
} from "./data-plane-schema.js";
import { mapAnthropicToolDefinitions } from "./provider-adapters.js";
import { measureUtf8JsonBytes, sanitizeAgentRecord, sanitizeAgentValue } from "./sanitize.js";

export { DATA_PLANE_AGENT_TOOL_NAMES } from "./data-plane-schema.js";
export type {
  DataPlaneAgentTarget,
  DataPlaneAgentToolName,
  DataPlaneAgentToolResult,
  DataPlaneAgentToolsOptions,
  DataPlaneAgentToolset,
} from "./data-plane-schema.js";

const DEFAULT_MAX_QUERY_FEATURES = 100;
const DEFAULT_MAX_EXPORT_FEATURES = 500;
const DEFAULT_MAX_RESPONSE_BYTES = 262_144;
const ALLOWED_STAT_OPS = new Set(["count", "sum", "avg", "min", "max"]);
const GEOJSON_GEOMETRY_TYPES = new Set([
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
  "GeometryCollection",
]);

/** Create headless data-plane agent tools directly over a `Source`, `Dataset`, or source map without a mounted map. */
export function createDataPlaneAgentTools(
  target: DataPlaneAgentTarget,
  options: DataPlaneAgentToolsOptions = {},
): DataPlaneAgentToolset {
  const registry = normalizeTarget(target);
  const allowed = options.allowedSourceIds ? new Set(options.allowedSourceIds) : undefined;
  const limits: DataPlaneLimits = {
    maxQueryFeatures: positiveInt(options.maxQueryFeatures ?? DEFAULT_MAX_QUERY_FEATURES, "maxQueryFeatures"),
    maxExportFeatures: positiveInt(options.maxExportFeatures ?? DEFAULT_MAX_EXPORT_FEATURES, "maxExportFeatures"),
  };
  const maxResponseBytes = positiveInt(options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES, "maxResponseBytes");

  return {
    definitions: DATA_PLANE_DEFINITIONS,
    listSourceIds: () => registry.listIds().filter((id) => !allowed || allowed.has(id)),
    execute: (tool, rawArgs, signal) =>
      executeDataPlaneCall({ registry, allowed, limits, maxResponseBytes }, { tool, args: rawArgs ?? {}, signal }),
    ...createProviderExporters(),
  };
}

function createProviderExporters() {
  return {
    toMcpTools: () =>
      DATA_PLANE_DEFINITIONS.map((def) => ({
        name: def.name,
        description: def.description,
        inputSchema: def.inputSchema,
      })),
    toOpenAiTools: () =>
      DATA_PLANE_DEFINITIONS.map((def) => ({
        type: "function" as const,
        function: { name: def.name, description: def.description, parameters: def.inputSchema },
      })),
    toAnthropicTools: () => mapAnthropicToolDefinitions(DATA_PLANE_DEFINITIONS),
  };
}

async function executeDataPlaneCall(
  runtime: {
    readonly registry: SourceRegistry;
    readonly allowed: ReadonlySet<string> | undefined;
    readonly limits: DataPlaneLimits;
    readonly maxResponseBytes: number;
  },
  invocation: {
    readonly tool: DataPlaneAgentToolName;
    readonly args: Readonly<Record<string, unknown>>;
    readonly signal?: AbortSignal;
  },
): Promise<DataPlaneAgentToolResult> {
  const { tool, args, signal } = invocation;
  const resolved = resolveAuthorizedSource(runtime.registry, runtime.allowed, args.sourceId);
  if ("status" in resolved) return { tool, ...resolved };
  try {
    const data = await dispatchDataPlaneTool(tool, { source: resolved.source, args, signal }, runtime.limits);
    return boundSanitizedResult(tool, data, runtime.maxResponseBytes);
  } catch (error) {
    return { tool, status: "error", error: error instanceof Error ? error.message : String(error) };
  }
}

interface DataPlaneDispatchContext {
  readonly source: Source;
  readonly args: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
}

interface DataPlaneLimits {
  readonly maxQueryFeatures: number;
  readonly maxExportFeatures: number;
}

async function dispatchDataPlaneTool(
  tool: DataPlaneAgentToolName,
  ctx: DataPlaneDispatchContext,
  limits: DataPlaneLimits,
): Promise<unknown> {
  switch (tool) {
    case "inspectSourceSchema":
      return runInspectSchema(ctx.source, ctx.args, ctx.signal);
    case "querySourceFeatures":
      return runQueryFeatures(ctx.source, ctx.args, { limitCap: limits.maxQueryFeatures, signal: ctx.signal });
    case "summarizeSourceFeatures":
      return runSummarizeFeatures(ctx.source, ctx.args, { limitCap: limits.maxQueryFeatures, signal: ctx.signal });
    case "exportSourceFeatures":
      return runExportFeatures(ctx.source, ctx.args, { limitCap: limits.maxExportFeatures, signal: ctx.signal });
  }
}

async function runInspectSchema(
  source: Source,
  args: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<unknown> {
  let fields = source.descriptor.schema?.fields;
  if (!fields && source.capabilities.has("query")) {
    const sample = await source.query({ pagination: { limit: 1 }, includeGeometry: false, signal });
    fields = sample.fields;
  }
  const extent =
    args.includeExtent === true && source.capabilities.has("queryExtent")
      ? await source.queryExtent({ signal })
      : undefined;
  return {
    sourceId: source.descriptor.id,
    protocol: source.descriptor.protocol,
    capabilities: [...source.capabilities],
    fields: fields ?? [],
    ...(extent ? { extent: extent.extent, count: extent.count } : {}),
  };
}

async function runQueryFeatures(
  source: Source,
  args: Readonly<Record<string, unknown>>,
  options: { readonly limitCap: number; readonly signal?: AbortSignal },
): Promise<unknown> {
  const query = buildSourceQuery(args, options.limitCap, options.signal);
  const result = await source.query(query);
  return {
    sourceId: source.descriptor.id,
    count: result.features.length,
    exceededTransferLimit: result.exceededTransferLimit,
    ...(result.totalCount !== undefined ? { totalCount: result.totalCount } : {}),
    features: result.features,
  };
}

async function runSummarizeFeatures(
  source: Source,
  args: Readonly<Record<string, unknown>>,
  options: { readonly limitCap: number; readonly signal?: AbortSignal },
): Promise<unknown> {
  const op = typeof args.operation === "string" && ALLOWED_STAT_OPS.has(args.operation) ? args.operation : "count";
  const field = typeof args.field === "string" && args.field.trim() ? args.field.trim() : "*";
  const groupBy = stringList(args.groupBy);
  const where = typeof args.where === "string" && args.where.trim() ? args.where.trim() : undefined;
  const alias = `${op}_${field === "*" ? "all" : field}`;
  const metric: AggregationMetric = {
    fn: op as AggregationFn,
    field,
    alias,
  };
  const aggregation: AggregationSpec = { ...(groupBy ? { groupBy } : {}), metrics: [metric] };
  if (source.capabilities.has("queryAggregate")) {
    const result = await source.queryAggregate({ ...(where ? { where } : {}), aggregation, signal: options.signal });
    return { sourceId: source.descriptor.id, degraded: false, rows: result.aggregateRows ?? [] };
  }
  const sample = await source.query({
    ...(where ? { where } : {}),
    pagination: { limit: options.limitCap },
    includeGeometry: false,
    signal: options.signal,
  });
  return {
    sourceId: source.descriptor.id,
    degraded: true,
    sampledFeatures: sample.features.length,
    rows: computeLocalSummary(sample.features, { groupBy: groupBy ?? [], field, op, outField: alias }),
  };
}

async function runExportFeatures(
  source: Source,
  args: Readonly<Record<string, unknown>>,
  options: { readonly limitCap: number; readonly signal?: AbortSignal },
): Promise<unknown> {
  const format = args.format === "csv" ? "csv" : args.format === "geojson" ? "geojson" : undefined;
  if (!format) throw new RangeError('format must be "geojson" or "csv".');
  const query = buildSourceQuery(args, options.limitCap, options.signal);
  const result: Result = await source.query(query);
  const geojsonFeatures: CsvGeoJsonFeature[] = result.features.map(toGeoJsonFeature);
  if (format === "csv") {
    return {
      sourceId: source.descriptor.id,
      format: "csv",
      featureCount: geojsonFeatures.length,
      content: writeCsvFeatures({ features: geojsonFeatures }),
    };
  }
  return {
    sourceId: source.descriptor.id,
    format: "geojson",
    featureCount: geojsonFeatures.length,
    collection: { type: "FeatureCollection", features: geojsonFeatures },
  };
}

function buildSourceQuery(args: Readonly<Record<string, unknown>>, limitCap: number, signal?: AbortSignal): Query {
  const requestedLimit =
    typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit > 0
      ? Math.min(args.limit, limitCap)
      : limitCap;
  const offset =
    typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : undefined;
  const where = typeof args.where === "string" && args.where.trim() ? args.where.trim() : undefined;
  const fields = stringList(args.fields);
  const bbox = parseBbox(args.bbox);
  return {
    ...(where ? { where } : {}),
    ...(fields ? { fields } : {}),
    ...(bbox ? { spatialFilter: envelope(bbox[0], bbox[1], bbox[2], bbox[3]) } : {}),
    pagination: { limit: requestedLimit, ...(offset !== undefined ? { offset } : {}) },
    includeGeometry: args.includeGeometry !== false,
    ...(signal ? { signal } : {}),
  };
}

function computeLocalSummary(
  features: readonly HonuaTypedFeature<Record<string, unknown>>[],
  spec: { readonly groupBy: readonly string[]; readonly field: string; readonly op: string; readonly outField: string },
): Record<string, unknown>[] {
  const groups = new Map<
    string,
    { readonly keys: Record<string, unknown>; readonly values: number[]; count: number }
  >();
  for (const feature of features) {
    const attrs = feature.attributes ?? {};
    const keys: Record<string, unknown> = {};
    for (const col of spec.groupBy) keys[col] = attrs[col] ?? null;
    const bucketKey = JSON.stringify(keys);
    const bucket = groups.get(bucketKey) ?? { keys, values: [], count: 0 };
    bucket.count += 1;
    const raw = spec.field === "*" ? undefined : attrs[spec.field];
    if (typeof raw === "number" && Number.isFinite(raw)) bucket.values.push(raw);
    groups.set(bucketKey, bucket);
  }
  return [...groups.values()].map((bucket) => ({
    ...bucket.keys,
    [spec.outField]: reduceStatistic(spec.op, bucket.count, bucket.values),
  }));
}

function reduceStatistic(op: string, count: number, values: readonly number[]): number | null {
  if (op === "count") return count;
  if (values.length === 0) return null;
  if (op === "sum") return values.reduce((acc, v) => acc + v, 0);
  if (op === "avg") return values.reduce((acc, v) => acc + v, 0) / values.length;
  if (op === "min") return Math.min(...values);
  return Math.max(...values);
}

function normalizeExportGeometry(raw: unknown): CsvGeoJsonFeature["geometry"] {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.type === "string" && GEOJSON_GEOMETRY_TYPES.has(candidate.type)) {
    return candidate as CsvGeoJsonFeature["geometry"];
  }
  return geoServicesGeometryToGeoJSON(candidate) as CsvGeoJsonFeature["geometry"];
}

function toGeoJsonFeature(feature: HonuaTypedFeature<Record<string, unknown>>): CsvGeoJsonFeature {
  return {
    type: "Feature",
    geometry: normalizeExportGeometry(feature.geometry),
    properties: sanitizeAgentRecord(feature.attributes ?? {}),
  };
}

interface SourceRegistry {
  listIds(): string[];
  get(id: string): Source | undefined;
}

function normalizeTarget(target: DataPlaneAgentTarget): SourceRegistry {
  if (isSource(target)) {
    const id = String(target.descriptor.id);
    return { listIds: () => [id], get: (key) => (key === id ? target : undefined) };
  }
  if (isDataset(target)) {
    return {
      listIds: () => target.sourceIds().map(String),
      get: (key) => target.source(key as SourceId),
    };
  }
  if (target instanceof Map) {
    return { listIds: () => [...target.keys()], get: (key) => target.get(key) };
  }
  const entries = target as Readonly<Record<string, Source>>;
  return { listIds: () => Object.keys(entries), get: (key) => entries[key] };
}

function resolveAuthorizedSource(
  registry: SourceRegistry,
  allowed: ReadonlySet<string> | undefined,
  requestedId: unknown,
): { readonly source: Source } | { readonly status: "denied" | "error"; readonly error: string } {
  const ids = registry.listIds();
  const id =
    typeof requestedId === "string" && requestedId.trim() ? requestedId.trim() : ids.length === 1 ? ids[0] : "";
  if (!id) return { status: "error", error: "sourceId is required when multiple sources are configured." };
  if (allowed && !allowed.has(id)) return { status: "denied", error: `Source "${id}" is not allowed by policy.` };
  const source = registry.get(id);
  if (!source) return { status: "error", error: `Unknown source "${id}".` };
  return { source };
}

function boundSanitizedResult(
  tool: DataPlaneAgentToolName,
  data: unknown,
  maxResponseBytes: number,
): DataPlaneAgentToolResult {
  const sanitized = sanitizeAgentValue(data);
  const bytes = measureUtf8JsonBytes(sanitized);
  if (bytes > maxResponseBytes) {
    return {
      tool,
      status: "error",
      error: `Tool response (${bytes} bytes) exceeds maxResponseBytes limit (${maxResponseBytes}).`,
    };
  }
  return { tool, status: "ok", data: sanitized };
}

function isSource(value: unknown): value is Source {
  return typeof value === "object" && value !== null && "descriptor" in value && "query" in value;
}

function isDataset(value: unknown): value is Dataset {
  return typeof value === "object" && value !== null && "sourceIds" in value && "source" in value;
}

function stringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const filtered = value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  return filtered.length > 0 ? filtered : undefined;
}

function parseBbox(value: unknown): readonly [number, number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  const nums = value.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  return [nums[0], nums[1], nums[2], nums[3]] as const;
}

function positiveInt(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive integer.`);
  return value;
}
