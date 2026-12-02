import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { HonuaFeatureLayer } from "../../core/surfaces.js";
import type { HonuaFieldInfo, HonuaTypedFeature, HonuaTypedQueryResponse } from "../../core/types.js";
import {
  type AggregationMetric,
  type AggregationSpec,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type Result,
  type SourceDescriptor,
} from "../types.js";
import { applyAggregation } from "./aggregation.js";
import { type FeatureLayerRequest, toFeatureLayerRequest } from "./geoservices-helpers.js";

const GRPC_AGGREGATE_PAGE_SIZE = 2000;
const GRPC_AGGREGATE_MAX_PAGES = 100;

/**
 * The 7 canonical capabilities served natively by Honua's gRPC FeatureService.
 * `"queryAggregate"` is intentionally absent; {@link grpcMaterializedAggregate}
 * provides a bounded, explicitly degraded client-side fallback when
 * `capabilityPolicy !== "strict"`.
 */
export const GRPC_CANONICAL_CAPABILITIES = PROTOCOL_DEFAULT_CAPABILITIES.grpc;

export interface GrpcExactCountOptions {
  readonly params: FeatureLayerRequest;
  readonly descriptor: SourceDescriptor;
  readonly capability?: "query" | "queryExtent" | "queryAggregate";
}

export async function grpcExactCount<T>(layer: HonuaFeatureLayer<T>, options: GrpcExactCountOptions): Promise<number> {
  const { params, descriptor, capability = "query" } = options;
  const { resultOffset: _offset, resultRecordCount: _limit, outFields: _fields, ...rest } = params;
  void _offset;
  void _limit;
  void _fields;
  const { returnExtentOnly: _extent, ...extraParams } = rest.extraParams ?? {};
  void _extent;
  const response: unknown = await layer.client.queryFeatures({
    serviceId: layer.serviceId,
    layerId: layer.layerId,
    ...rest,
    returnGeometry: false,
    extraParams: { ...extraParams, returnCountOnly: true },
  });
  const count = typeof response === "object" && response !== null ? (response as { count?: unknown }).count : undefined;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    throw new HonuaCapabilityNotSupportedError(capability, "grpc", descriptor.id, {
      context: { reason: "gRPC count response did not contain an exact nonnegative count." },
    });
  }
  return count;
}

export function grpcAggregateError(
  sourceId: string | undefined,
  context?: Record<string, unknown>,
): HonuaCapabilityNotSupportedError {
  return new HonuaCapabilityNotSupportedError("queryAggregate", "grpc", sourceId, { context });
}

export async function grpcMaterializedAggregate<T>(
  layer: HonuaFeatureLayer<T>,
  request: Query<T> & { aggregation: AggregationSpec },
  descriptor: SourceDescriptor,
): Promise<Result<T>> {
  validateGrpcAggregationSpec(request.aggregation, descriptor);
  const params = toFeatureLayerRequest({ ...request, pagination: undefined }, descriptor);
  const expectedCount = await grpcExactCount(layer, { params, descriptor, capability: "queryAggregate" });
  if (expectedCount > GRPC_AGGREGATE_PAGE_SIZE * GRPC_AGGREGATE_MAX_PAGES) {
    throw grpcAggregateError(descriptor.id, {
      reason: "Matching set exceeds the 200000-feature client-side aggregation budget.",
      expectedCount,
    });
  }
  const features = await drainGrpcAggregatePages({ layer, params, expectedCount, request, descriptor });
  if (features.length !== expectedCount) {
    throw grpcAggregateError(descriptor.id, {
      reason: "gRPC materialization did not match the exact count; no partial aggregate was returned.",
      expectedCount,
      actualCount: features.length,
    });
  }
  return {
    features,
    exceededTransferLimit: false,
    totalCount: expectedCount,
    aggregateRows: grpcAggregateRows(features, request.aggregation),
    degraded: [
      {
        capability: "queryAggregate",
        reason: "gRPC does not expose server-side aggregation; evaluated client-side over the complete matching set.",
        protocol: "grpc",
        sourceId: descriptor.id,
      },
    ],
  };
}

function validateGrpcAggregationSpec(aggregation: AggregationSpec, descriptor: SourceDescriptor): void {
  if (aggregation.histogram || aggregation.timeSeries) {
    throw grpcAggregateError(descriptor.id);
  }
  if (
    aggregation.groupBy?.includes("*") ||
    aggregation.metrics.some((metric) => metric.field === "*" && metric.fn !== "count")
  ) {
    throw grpcAggregateError(descriptor.id, { reason: "Wildcard fields are supported only for COUNT(*)." });
  }
}

interface DrainGrpcPagesInput<T> {
  readonly layer: HonuaFeatureLayer<T>;
  readonly params: FeatureLayerRequest;
  readonly expectedCount: number;
  readonly request: Query<T> & { aggregation: AggregationSpec };
  readonly descriptor: SourceDescriptor;
}

async function drainGrpcAggregatePages<T>(input: DrainGrpcPagesInput<T>): Promise<HonuaTypedFeature<T>[]> {
  const { layer, params, expectedCount, request, descriptor } = input;
  const requiredFields = [
    ...(request.aggregation.groupBy ?? []),
    ...request.aggregation.metrics.map((metric) => metric.field),
  ].filter((field) => field !== "*");
  const features: HonuaTypedFeature<T>[] = [];
  const ids = new Set<string>();
  for (let page = 0; page < GRPC_AGGREGATE_MAX_PAGES && (page === 0 || features.length < expectedCount); page += 1) {
    const response = await layer.queryFeatures({
      ...params,
      outFields: ["*"],
      returnGeometry: false,
      resultOffset: features.length,
      resultRecordCount: GRPC_AGGREGATE_PAGE_SIZE,
    });
    assertGrpcPageFields(response.fields, requiredFields, descriptor.id);
    const rows = response.features ?? [];
    if (rows.length > GRPC_AGGREGATE_PAGE_SIZE) {
      throw grpcAggregateError(descriptor.id, {
        reason: "gRPC response exceeded the requested materialization page budget.",
      });
    }
    if (rows.length === 0) break;
    const newIds = extractValidGrpcPageIds(response, ids, descriptor.id);
    for (const id of newIds) ids.add(id);
    features.push(...rows);
    if (
      features.length > expectedCount ||
      (!response.exceededTransferLimit && rows.length < GRPC_AGGREGATE_PAGE_SIZE)
    ) {
      break;
    }
  }
  return features;
}

function assertGrpcPageFields(
  fields: readonly HonuaFieldInfo[] | undefined,
  requiredFields: readonly string[],
  sourceId: string,
): void {
  for (const field of requiredFields) {
    const matches = fields?.filter((definition) => definition.name.toLowerCase() === field.toLowerCase()).length;
    if (matches !== 1) {
      throw grpcAggregateError(sourceId, {
        reason: "Aggregate field is unknown or ambiguous in the server field schema.",
        field,
      });
    }
  }
}

function extractValidGrpcPageIds<T>(
  response: HonuaTypedQueryResponse<T>,
  seenIds: ReadonlySet<string>,
  sourceId: string,
): string[] {
  const collected = new Set<string>();
  for (const feature of response.features ?? []) {
    const id = response.objectIdFieldName
      ? grpcAggregateField(feature.attributes, response.objectIdFieldName)
      : undefined;
    const idKey = validateGrpcObjectId(id, seenIds, collected);
    if (idKey === undefined) {
      throw grpcAggregateError(sourceId, {
        reason: "gRPC materialization returned a missing or repeated object ID; no aggregate was returned.",
      });
    }
    collected.add(idKey);
  }
  return [...collected];
}

function validateGrpcObjectId(
  id: unknown,
  seenIds: ReadonlySet<string>,
  pageIds: ReadonlySet<string>,
): string | undefined {
  if (typeof id !== "number" && typeof id !== "string") return undefined;
  if (typeof id === "number" && !Number.isSafeInteger(id)) return undefined;
  if (id === "") return undefined;
  const key = String(id);
  if (seenIds.has(key) || pageIds.has(key)) return undefined;
  return key;
}

/**
 * SQL field aggregates count non-null field values, use null for an empty
 * numeric input, and use sample variance like the canonical Postgres provider.
 */
export function grpcAggregateField(attributes: unknown, field: string): unknown {
  if (typeof attributes !== "object" || attributes === null) return undefined;
  const key = Object.keys(attributes).find((entry) => entry.toLowerCase() === field.toLowerCase());
  return key === undefined ? undefined : (attributes as Record<string, unknown>)[key];
}

export function grpcAggregateRows<T>(
  features: readonly HonuaTypedFeature<T>[],
  aggregation: AggregationSpec,
): Record<string, unknown>[] {
  const groupFields = aggregation.groupBy ?? [];
  const groups = groupGrpcFeatures(features, groupFields);
  return Array.from(groups.values(), ({ keys, rows }) => {
    const output: Record<string, unknown> = Object.fromEntries(groupFields.map((field, i) => [field, keys[i]]));
    for (const metric of aggregation.metrics) {
      const alias = metric.alias ?? `${metric.fn}_${metric.field}`;
      output[alias] = evaluateGrpcMetric(rows, metric);
    }
    return output;
  });
}

function groupGrpcFeatures<T>(
  features: readonly HonuaTypedFeature<T>[],
  groupFields: readonly string[],
): Map<string, { keys: unknown[]; rows: HonuaTypedFeature<T>[] }> {
  const groups = new Map<string, { keys: unknown[]; rows: HonuaTypedFeature<T>[] }>();
  if (groupFields.length === 0) groups.set("[]", { keys: [], rows: [] });
  for (const feature of features) {
    const keys = groupFields.map((field) => grpcAggregateField(feature.attributes, field) ?? null);
    const key = JSON.stringify(keys);
    let group = groups.get(key);
    if (!group) {
      group = { keys, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(feature);
  }
  return groups;
}

function evaluateGrpcMetric<T>(rows: readonly HonuaTypedFeature<T>[], metric: AggregationMetric): unknown {
  const values = rows.map((row) => grpcAggregateField(row.attributes, metric.field)).filter((value) => value != null);
  if (metric.fn === "count") {
    return metric.field === "*" ? rows.length : values.length;
  }
  if (values.some((value) => !Number.isFinite(value))) {
    throw grpcAggregateError(undefined, {
      reason: "Numeric client-side aggregation requires finite numeric field values.",
    });
  }
  const numbers = values as number[];
  if (numbers.length === 0 || ((metric.fn === "stddev" || metric.fn === "var") && numbers.length < 2)) {
    return null;
  }
  const value = applyAggregation({
    fn: metric.fn,
    values: numbers,
    totalLength: rows.length,
    varianceMode: "sample",
  });
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw grpcAggregateError(undefined, {
      reason: "Client-side aggregation overflowed; no nonfinite aggregate was returned.",
    });
  }
  return value;
}
