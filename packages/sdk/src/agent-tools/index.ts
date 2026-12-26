/**
 * Four typed, read-only data tools for assistants embedded inside an application.
 * @packageDocumentation
 */

import { HonuaValidationError } from "../errors.js";
import { discoverLayers, discoverServices } from "../query/discovery.js";
import type { HonuaClient, QueryFeature, SourceField } from "../types.js";

const DEFAULT_QUERY_LIMIT = 50;
const MAX_QUERY_LIMIT = 500;
const DEFAULT_SUMMARY_LIMIT = 1000;

export interface AgentToolDefinition {
  readonly name: "list_layers" | "describe_layer" | "query_features" | "summarize_layer";
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface AgentToolsOptions {
  readonly maxQueryLimit?: number;
  readonly signal?: AbortSignal;
}

export interface LayerQueryToolResult {
  readonly service: string;
  readonly layerId: number;
  readonly count: number;
  readonly truncated: boolean;
  readonly features: readonly QueryFeature[];
}

export interface LayerSummaryToolResult {
  readonly service: string;
  readonly layerId: number;
  readonly rowCount: number;
  readonly fieldCount: number;
  readonly fields: readonly SourceField[];
  readonly numericStats?: {
    readonly field: string;
    readonly count: number;
    readonly min: number;
    readonly max: number;
    readonly avg: number;
  };
}

export interface ReadOnlyDataTools {
  readonly definitions: readonly AgentToolDefinition[];
  execute(name: string, args?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

const TOOL_DEFINITIONS: readonly AgentToolDefinition[] = [
  {
    name: "list_layers",
    description: "List available services and their layers from the connected Honua server.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: { service: { type: "string" } },
    },
  },
  {
    name: "describe_layer",
    description: "Inspect a layer's fields, geometry type, spatial reference, and capabilities.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["service", "layerId"],
      properties: { service: { type: "string" }, layerId: { type: "integer" } },
    },
  },
  {
    name: "query_features",
    description: "Query a bounded page of features while preserving all columns and reporting truncation.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["service", "layerId"],
      properties: {
        service: { type: "string" },
        layerId: { type: "integer" },
        where: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: MAX_QUERY_LIMIT },
      },
    },
  },
  {
    name: "summarize_layer",
    description: "Return row count, schema fields, and optional min/max/avg stats for one numeric field.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["service", "layerId"],
      properties: {
        service: { type: "string" },
        layerId: { type: "integer" },
        field: { type: "string" },
      },
    },
  },
];

function rejectUnknownKeys(args: Readonly<Record<string, unknown>>, allowed: readonly string[], tool: string): void {
  const allowSet = new Set(allowed);
  for (const key of Object.keys(args)) {
    if (!allowSet.has(key)) throw new HonuaValidationError(`Unknown argument "${key}" for tool "${tool}"`);
  }
}

function requireLayerArgs(args: Readonly<Record<string, unknown>>): {
  readonly service: string;
  readonly layerId: number;
} {
  const { service, layerId } = args;
  if (typeof service !== "string" || !service.trim()) {
    throw new HonuaValidationError("service must be a non-empty string");
  }
  if (typeof layerId !== "number" || !Number.isInteger(layerId) || layerId < 0) {
    throw new HonuaValidationError("layerId must be a non-negative integer");
  }
  return { service: service.trim(), layerId };
}

function computeNumericStats(features: readonly QueryFeature[], field: string) {
  const values = features
    .map((row) => row.properties?.[field])
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (values.length === 0) return undefined;
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  return { field, count: values.length, min, max, avg: sum / values.length };
}

async function runListLayers(client: HonuaClient, args: Readonly<Record<string, unknown>>, signal?: AbortSignal) {
  rejectUnknownKeys(args, ["service"], "list_layers");
  if (typeof args.service === "string" && args.service.trim()) {
    return discoverLayers(client, args.service.trim(), { signal });
  }
  if (args.service !== undefined) throw new HonuaValidationError("service must be a non-empty string");
  return discoverServices(client, { signal });
}

async function runQueryFeatures(
  client: HonuaClient,
  args: Readonly<Record<string, unknown>>,
  config: { readonly maxLimit: number; readonly signal?: AbortSignal },
): Promise<LayerQueryToolResult> {
  rejectUnknownKeys(args, ["service", "layerId", "where", "limit"], "query_features");
  const { service, layerId } = requireLayerArgs(args);
  const rawLimit = args.limit ?? DEFAULT_QUERY_LIMIT;
  if (typeof rawLimit !== "number" || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > config.maxLimit) {
    throw new HonuaValidationError(`limit must be an integer between 1 and ${config.maxLimit}`);
  }
  if (args.where !== undefined && typeof args.where !== "string") {
    throw new HonuaValidationError("where must be a string");
  }
  const result = await client
    .layer(service, layerId)
    .query({ where: args.where, limit: rawLimit }, { signal: config.signal });
  return { service, layerId, count: result.features.length, truncated: result.truncated, features: result.features };
}

async function runSummarizeLayer(
  client: HonuaClient,
  args: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<LayerSummaryToolResult> {
  rejectUnknownKeys(args, ["service", "layerId", "field"], "summarize_layer");
  const { service, layerId } = requireLayerArgs(args);
  const layer = client.layer(service, layerId);
  const [metadata, rowCount] = await Promise.all([layer.inspect({ signal }), layer.count({}, { signal })]);
  if (args.field === undefined) {
    return { service, layerId, rowCount, fieldCount: metadata.fields.length, fields: metadata.fields };
  }
  if (typeof args.field !== "string" || !metadata.fields.some((entry) => entry.name === args.field)) {
    throw new HonuaValidationError(`Unknown field "${String(args.field)}" on ${service}/${layerId}`);
  }
  const sample = await layer.query({ fields: [args.field], limit: DEFAULT_SUMMARY_LIMIT }, { signal });
  return {
    service,
    layerId,
    rowCount,
    fieldCount: metadata.fields.length,
    fields: metadata.fields,
    numericStats: computeNumericStats(sample.features, args.field),
  };
}

/** Create four validated, read-only data tools wired to an existing `HonuaClient`. */
export function createReadOnlyDataTools(client: HonuaClient, options: AgentToolsOptions = {}): ReadOnlyDataTools {
  const maxLimit = options.maxQueryLimit ?? MAX_QUERY_LIMIT;
  return {
    definitions: TOOL_DEFINITIONS,
    async execute(name, args = {}) {
      if (name === "list_layers") return runListLayers(client, args, options.signal);
      if (name === "describe_layer") {
        rejectUnknownKeys(args, ["service", "layerId"], "describe_layer");
        const { service, layerId } = requireLayerArgs(args);
        return client.layer(service, layerId).inspect({ signal: options.signal });
      }
      if (name === "query_features") return runQueryFeatures(client, args, { maxLimit, signal: options.signal });
      if (name === "summarize_layer") return runSummarizeLayer(client, args, options.signal);
      throw new HonuaValidationError(`Unknown or disallowed read-only tool: "${name}"`);
    },
  };
}
