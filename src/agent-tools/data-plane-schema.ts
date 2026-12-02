import type { Dataset, Source } from "../contract/types.js";
import type { HonuaAgentJsonSchema, HonuaAgentToolDefinitionLike } from "./index.js";
import type { mapAnthropicToolDefinitions } from "./provider-adapters.js";

export const DATA_PLANE_AGENT_TOOL_NAMES = [
  "inspectSourceSchema",
  "querySourceFeatures",
  "summarizeSourceFeatures",
  "exportSourceFeatures",
] as const;

export type DataPlaneAgentToolName = (typeof DATA_PLANE_AGENT_TOOL_NAMES)[number];

/** Minimal headless source registry accepted by `createDataPlaneAgentTools`. */
export type DataPlaneAgentTarget = Source | Dataset | ReadonlyMap<string, Source> | Readonly<Record<string, Source>>;

export interface DataPlaneAgentToolsOptions {
  /** Maximum features returned by `querySourceFeatures`. Defaults to 100. */
  readonly maxQueryFeatures?: number;
  /** Maximum features serialized by `exportSourceFeatures`. Defaults to 500. */
  readonly maxExportFeatures?: number;
  /** Maximum UTF-8 JSON response byte size. Defaults to 262144 (256 KiB). */
  readonly maxResponseBytes?: number;
  /** Allowlist of source IDs that tools may access. */
  readonly allowedSourceIds?: readonly string[];
}

export interface DataPlaneAgentToolResult {
  readonly tool: DataPlaneAgentToolName;
  readonly status: "ok" | "denied" | "error";
  readonly data?: unknown;
  readonly error?: string;
}

export interface DataPlaneAgentToolset {
  readonly definitions: readonly HonuaAgentToolDefinitionLike[];
  listSourceIds(): readonly string[];
  execute(
    tool: DataPlaneAgentToolName,
    args?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<DataPlaneAgentToolResult>;
  toMcpTools(): readonly {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: HonuaAgentJsonSchema;
  }[];
  toOpenAiTools(): readonly {
    readonly type: "function";
    readonly function: {
      readonly name: string;
      readonly description: string;
      readonly parameters: HonuaAgentJsonSchema;
    };
  }[];
  toAnthropicTools(): ReturnType<typeof mapAnthropicToolDefinitions>;
}

export const DATA_PLANE_DEFINITIONS: readonly HonuaAgentToolDefinitionLike[] = Object.freeze<
  readonly HonuaAgentToolDefinitionLike[]
>([
  {
    name: "inspectSourceSchema",
    title: "Inspect Source Schema",
    description: "Inspect a headless Source's metadata, capabilities, field schema, and spatial extent.",
    mode: "read",
    requiresOptIn: false,
    inputSchema: {
      type: "object",
      properties: {
        sourceId: { type: "string", description: "Target source identifier (optional when a single source is bound)." },
        includeExtent: { type: "boolean", description: "Compute matching spatial extent when supported." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "querySourceFeatures",
    title: "Query Source Features",
    description: "Run a bounded attribute or bounding-box query directly against a headless Source.",
    mode: "read",
    requiresOptIn: false,
    inputSchema: {
      type: "object",
      properties: {
        sourceId: { type: "string", description: "Target source identifier." },
        where: { type: "string", description: "Optional source-native filter predicate." },
        fields: { type: "array", items: { type: "string" }, description: "Subset of attribute fields to return." },
        bbox: {
          type: "array",
          items: { type: "number" },
          description: "Bounding box [xmin, ymin, xmax, ymax] in WGS84.",
        },
        limit: { type: "integer", minimum: 1, description: "Maximum number of features to return." },
        offset: { type: "integer", minimum: 0, description: "Pagination offset." },
        includeGeometry: { type: "boolean", description: "Include feature geometry in returned records." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "summarizeSourceFeatures",
    title: "Summarize Source Features",
    description: "Compute grouped counts or numeric statistics (count, sum, avg, min, max) over a headless Source.",
    mode: "read",
    requiresOptIn: false,
    inputSchema: {
      type: "object",
      properties: {
        sourceId: { type: "string", description: "Target source identifier." },
        where: { type: "string", description: "Optional filter predicate." },
        groupBy: { type: "array", items: { type: "string" }, description: "Attribute fields to group by." },
        field: { type: "string", description: "Numeric field to summarize (defaults to object count)." },
        operation: { type: "string", enum: ["count", "sum", "avg", "min", "max"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "exportSourceFeatures",
    title: "Export Source Features",
    description: "Export bounded matching features from a headless Source as GeoJSON or CSV text.",
    mode: "read",
    requiresOptIn: false,
    inputSchema: {
      type: "object",
      properties: {
        sourceId: { type: "string", description: "Target source identifier." },
        format: { type: "string", enum: ["geojson", "csv"], description: "Output serialization format." },
        where: { type: "string", description: "Optional filter predicate." },
        fields: { type: "array", items: { type: "string" }, description: "Subset of attribute fields." },
        limit: { type: "integer", minimum: 1, description: "Maximum number of features to export." },
      },
      required: ["format"],
      additionalProperties: false,
    },
  },
]);
