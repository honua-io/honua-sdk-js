import { CAPABILITIES, type Capability, type SourceId } from "../contract/index.js";
import { isSourceQualifiedSelectionTarget } from "../exploration/index.js";
import type {
  HonuaAgentAuditEvent,
  HonuaAgentLayerSummary,
  HonuaAgentMapSnapshot,
  HonuaAgentSelectionSummary,
  HonuaAgentSemanticMapContext,
  HonuaAgentSourceSummary,
  HonuaAgentToolExecutorOptions,
  HonuaAgentToolName,
  HonuaAgentToolResult,
  HonuaAgentToolStatus,
  HonuaGeneratedAppRuntimeLikeForAgents,
} from "./index.js";
import { measureUtf8JsonBytes, sanitizeAgentRecord, sanitizeAgentValue, scrubSensitiveString } from "./sanitize.js";
import type { AgentArgValidationIssue } from "./validate-args.js";

export const DEFAULT_MAX_RESPONSE_BYTES = 262_144;

export function isCapability(value: unknown): value is Capability {
  return typeof value === "string" && CAPABILITIES.includes(value as Capability);
}

export function positiveLimit(value: number | undefined, fallback: number): number {
  return value && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

export function isDryRun(args: Readonly<Record<string, unknown>>, options: HonuaAgentToolExecutorOptions): boolean {
  return options.dryRun === true || args.dryRun === true;
}

export function argumentRejection(
  tool: HonuaAgentToolName,
  issues: ReadonlyArray<AgentArgValidationIssue>,
): {
  readonly message: string;
  readonly issues: ReadonlyArray<AgentArgValidationIssue>;
} {
  return {
    message: `Invalid arguments for "${tool}": ${issues.map((issue) => `${issue.path}: ${issue.message}`).join(" ")}`,
    issues,
  };
}

export function applyResponseByteLimit(spec: {
  readonly tool: HonuaAgentToolName;
  readonly status: HonuaAgentToolStatus;
  readonly sanitizedData: unknown;
  readonly maxBytes: number;
}): { readonly status: HonuaAgentToolStatus; readonly data: unknown } {
  if (spec.sanitizedData === undefined) return { status: spec.status, data: undefined };
  const byteLength = measureUtf8JsonBytes(spec.sanitizedData);
  if (byteLength <= spec.maxBytes) return { status: spec.status, data: spec.sanitizedData };
  return {
    status: "error",
    data: {
      message: `Tool "${spec.tool}" response exceeded maxResponseBytes (${spec.maxBytes} bytes).`,
      byteLength,
      maxResponseBytes: spec.maxBytes,
    },
  };
}

export function sanitizeAndBoundToolResult(
  outcome: HonuaAgentToolResult,
  options: HonuaAgentToolExecutorOptions,
): HonuaAgentToolResult {
  const sanitizedData = outcome.data !== undefined ? sanitizeAgentValue(outcome.data) : undefined;
  const maxBytes = positiveLimit(options.maxResponseBytes, DEFAULT_MAX_RESPONSE_BYTES);
  const bounded = applyResponseByteLimit({
    tool: outcome.tool,
    status: outcome.status,
    sanitizedData,
    maxBytes,
  });
  const nextAudit =
    bounded.status !== outcome.status
      ? { ...outcome.audit, status: bounded.status, outcome: auditOutcome(bounded.status) }
      : outcome.audit;
  return {
    ...outcome,
    status: bounded.status,
    ...(bounded.data !== undefined ? { data: bounded.data } : {}),
    ...(outcome.deniedReason ? { deniedReason: scrubSensitiveString(outcome.deniedReason) } : {}),
    audit: nextAudit,
  };
}

export function enforceMaxResults(
  tool: HonuaAgentToolName,
  parameters: Readonly<Record<string, unknown>>,
  options: HonuaAgentToolExecutorOptions,
): Readonly<Record<string, unknown>> {
  if (tool !== "runWidgetQuery" || options.maxResults === undefined) return parameters;
  const limit =
    typeof parameters.limit === "number" && Number.isFinite(parameters.limit) ? parameters.limit : undefined;
  if (limit !== undefined && limit > 0 && limit <= options.maxResults) return parameters;
  return { ...parameters, limit: options.maxResults };
}

function extractStringValues(value: unknown): SourceId[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

export function sourceIdsFromParameters(parameters: Readonly<Record<string, unknown>>): ReadonlyArray<SourceId> {
  const ids: SourceId[] = [];
  if (typeof parameters.sourceId === "string") ids.push(parameters.sourceId);
  const widget = asRecord(parameters.widget);
  if (typeof widget?.sourceId === "string") ids.push(widget.sourceId);
  const layer = asRecord(parameters.layer);
  if (typeof layer?.source === "string") ids.push(layer.source);
  if (typeof layer?.sourceId === "string") ids.push(layer.sourceId);
  const clause = asRecord(parameters.clause);
  if (typeof clause?.sourceId === "string") ids.push(clause.sourceId);
  ids.push(...extractStringValues(clause?.appliesTo));
  return [...new Set(ids)];
}

export function sourceIdFromParameters(parameters: Readonly<Record<string, unknown>>): SourceId | undefined {
  return sourceIdsFromParameters(parameters)[0];
}

export function layerIdFromParameters(
  parameters: Readonly<Record<string, unknown>>,
  tool?: HonuaAgentToolName,
): string | undefined {
  if (typeof parameters.layerId === "string") return parameters.layerId;
  const layer = asRecord(parameters.layer);
  if (typeof layer?.id === "string") return layer.id;
  return tool === "setFilter" && typeof parameters.id === "string" ? parameters.id : undefined;
}

export function targetIdsFromParameters(parameters: Readonly<Record<string, unknown>>): ReadonlyArray<string> {
  const ids: string[] = [];
  if (parameters.id !== undefined && (typeof parameters.id === "string" || typeof parameters.id === "number")) {
    ids.push(String(parameters.id));
  }
  for (const key of ["widgetId", "interactionId"] as const) {
    if (typeof parameters[key] === "string") ids.push(parameters[key]);
  }
  const widget = asRecord(parameters.widget);
  if (typeof widget?.id === "string") ids.push(widget.id);
  const interaction = asRecord(parameters.interaction);
  if (typeof interaction?.id === "string") ids.push(interaction.id);
  const layerId = layerIdFromParameters(parameters);
  if (layerId) ids.push(layerId);
  const sourceId = sourceIdFromParameters(parameters);
  if (sourceId) ids.push(sourceId);
  return [...new Set(ids)];
}

export function auditOutcome(status: HonuaAgentToolStatus): HonuaAgentAuditEvent["outcome"] {
  if (status === "denied") return "denied";
  if (status === "dry-run") return "dry-run";
  if (status === "error") return "error";
  return "allowed";
}

export function filterSourcesByPolicy(
  sources: ReadonlyArray<HonuaAgentSourceSummary>,
  options: HonuaAgentToolExecutorOptions,
): ReadonlyArray<HonuaAgentSourceSummary> {
  if (!options.allowedSourceIds) return sources;
  return sources.filter((source) => options.allowedSourceIds?.includes(source.id));
}

export function filterSnapshotByPolicy(
  snapshot: HonuaAgentMapSnapshot,
  options: HonuaAgentToolExecutorOptions,
): HonuaAgentMapSnapshot {
  const sources = filterSourcesByPolicy(snapshot.sources, options);
  const layers = snapshot.layers.filter((layer) => {
    if (options.allowedLayerIds && !options.allowedLayerIds.includes(layer.id)) return false;
    if (options.allowedSourceIds && layer.sourceId && !options.allowedSourceIds.includes(layer.sourceId)) return false;
    return true;
  });
  const selection = options.allowedSourceIds
    ? snapshot.selection.filter(
        (target) => !isSourceQualifiedSelectionTarget(target) || options.allowedSourceIds?.includes(target.sourceId),
      )
    : snapshot.selection;
  return { ...snapshot, sources, layers, selection };
}

export function filterSelectionSummaryByPolicy(
  summary: HonuaAgentSelectionSummary,
  options: HonuaAgentToolExecutorOptions,
): HonuaAgentSelectionSummary {
  if (!options.allowedSourceIds) return summary;
  const allowed = options.allowedSourceIds;
  const bySource = summary.bySource.filter(
    (entry) => entry.sourceId === "unqualified" || allowed.includes(entry.sourceId),
  );
  const targets = summary.targets.filter(
    (target) => !isSourceQualifiedSelectionTarget(target) || allowed.includes(target.sourceId),
  );
  const count = bySource.reduce((total, entry) => total + entry.count, 0);
  return { count, bySource, targets };
}

export function sanitizeMapSnapshot(snapshot: HonuaAgentMapSnapshot): HonuaAgentMapSnapshot {
  return {
    ...snapshot,
    sources: snapshot.sources.map(sanitizeSourceSummary),
    layers: snapshot.layers.map(sanitizeLayerSummary),
    ...(snapshot.realtime ? { realtime: sanitizeRecord(snapshot.realtime) } : {}),
    ...(snapshot.metadata ? { metadata: sanitizeRecord(snapshot.metadata) } : {}),
  };
}

export function sanitizeSourceSummary(source: HonuaAgentSourceSummary): HonuaAgentSourceSummary {
  return {
    id: source.id,
    ...(source.title ? { title: source.title } : {}),
    ...(source.protocol ? { protocol: source.protocol } : {}),
    ...(source.capabilities ? { capabilities: [...source.capabilities].filter(isCapability) } : {}),
    ...(source.metadata ? { metadata: sanitizeRecord(source.metadata) } : {}),
  };
}

export function sanitizeLayerSummary(layer: HonuaAgentLayerSummary): HonuaAgentLayerSummary {
  return {
    id: layer.id,
    ...(layer.sourceId ? { sourceId: layer.sourceId } : {}),
    ...(layer.type ? { type: layer.type } : {}),
    ...(layer.title ? { title: layer.title } : {}),
    ...(layer.visible !== undefined ? { visible: layer.visible } : {}),
    ...(layer.metadata ? { metadata: sanitizeRecord(layer.metadata) } : {}),
  };
}

export function sanitizeRecord(record: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return sanitizeAgentRecord(record);
}

export function realtimeStateNote(snapshot: HonuaAgentMapSnapshot): string | undefined {
  if (!snapshot.realtime && !snapshot.snapshotTimestamp && !snapshot.sourceVersion) return undefined;
  const timestamp = snapshot.snapshotTimestamp ?? "unknown timestamp";
  const sourceVersion = snapshot.sourceVersion ?? "unknown source version";
  return `Snapshot timestamp: ${timestamp}; source version: ${sourceVersion}. Treat live state as bounded to this snapshot.`;
}

export function safeToolExamples(
  sources: ReadonlyArray<HonuaAgentSourceSummary>,
  layers: ReadonlyArray<HonuaAgentLayerSummary>,
): HonuaAgentSemanticMapContext["safeExamples"] {
  const sourceId = sources[0]?.id ?? "source-id";
  const layerId = layers[0]?.id ?? "layer-id";
  return [
    {
      user: "What sources and capabilities are available?",
      toolCall: { name: "listCapabilities", args: { sourceId } },
    },
    {
      user: "Preview a map move without changing state.",
      toolCall: { name: "setViewport", args: { zoom: 12, dryRun: true } },
    },
    {
      user: "Apply a source-scoped equality filter after approval.",
      toolCall: {
        name: "setFilter",
        args: { id: layerId, clause: { field: "status", operator: "=", value: "open", appliesTo: [sourceId] } },
      },
    },
  ];
}

export function firstWidgetId(runtime: HonuaGeneratedAppRuntimeLikeForAgents, kind: string): string | undefined {
  const widget = runtime.manifest?.layout?.widgets?.find((entry) => entry.kind === kind);
  return typeof widget?.id === "string" ? widget.id : undefined;
}
