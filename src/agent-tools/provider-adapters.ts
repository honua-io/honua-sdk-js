/**
 * Provider-native tool adapters (Anthropic Messages API and Vercel AI SDK)
 * plus deterministic JSON tool envelopes for `@honua/sdk-js/agent-tools`.
 *
 * All adapters are zero-dependency structural projections so callers can pass
 * Honua tools straight into `@anthropic-ai/sdk` or Vercel AI SDK `generateText`
 * without installing mandatory provider SDK dependencies.
 *
 * @module
 */

import type {
  HonuaAgentJsonSchema,
  HonuaAgentRuntime,
  HonuaAgentToolCall,
  HonuaAgentToolDefinitionLike,
  HonuaAgentToolName,
  HonuaAgentToolResult,
  HonuaAgentToolStatus,
  HonuaAiMapKitPolicy,
} from "./index.js";

export interface HonuaAnthropicToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly input_schema: HonuaAgentJsonSchema;
}

export interface HonuaAnthropicToolResultBlock {
  readonly type: "tool_result";
  readonly tool_use_id: string;
  readonly content: string;
  readonly is_error: boolean;
}

export type HonuaAgentToolErrorKind = "safety" | "validation" | "not_found" | "runtime" | "unknown";

export interface HonuaAgentToolErrorDetail {
  readonly code: string;
  readonly kind: HonuaAgentToolErrorKind;
  readonly message: string;
  readonly retryable: boolean;
  readonly guidance: string;
}

export interface HonuaAgentToolEnvelopeMetadata {
  readonly status: HonuaAgentToolStatus;
  readonly dryRun: boolean;
  readonly action: boolean;
  readonly timestamp: string;
  readonly actor?: string;
  readonly sourceId?: string;
  readonly layerId?: string;
}

export interface HonuaAgentToolEnvelope<TData = unknown> {
  readonly tool: string;
  readonly ok: boolean;
  readonly data?: TData;
  readonly error?: HonuaAgentToolErrorDetail;
  readonly metadata: HonuaAgentToolEnvelopeMetadata;
}

export const HONUA_VERCEL_AI_SCHEMA_SYMBOL: unique symbol = Symbol.for(
  "vercel.ai.schema",
) as unknown as typeof HONUA_VERCEL_AI_SCHEMA_SYMBOL;

export interface HonuaVercelAiJsonSchema {
  readonly [HONUA_VERCEL_AI_SCHEMA_SYMBOL]: true;
  readonly _type?: Readonly<Record<string, unknown>>;
  readonly jsonSchema: HonuaAgentJsonSchema;
}

export interface HonuaVercelAiToolDefinition {
  readonly description: string;
  readonly parameters: HonuaVercelAiJsonSchema;
  readonly inputSchema: HonuaVercelAiJsonSchema;
  readonly execute?: (args: Readonly<Record<string, unknown>>) => Promise<HonuaAgentToolEnvelope>;
}

export interface HonuaVercelAiNamedToolDefinition extends HonuaVercelAiToolDefinition {
  readonly name: string;
}

export type HonuaVercelAiToolSet = Readonly<Record<string, HonuaVercelAiToolDefinition>>;

export interface HonuaVercelAiToolsOptions {
  readonly definitions?: ReadonlyArray<HonuaAgentToolDefinitionLike>;
  readonly runtime?: HonuaAgentRuntime;
  readonly policy?: HonuaAiMapKitPolicy;
  readonly execute?: (call: HonuaAgentToolCall) => Promise<HonuaAgentToolResult>;
  readonly now?: () => string;
}

interface VercelAiToolBuildContext {
  readonly definitions: ReadonlyArray<HonuaAgentToolDefinitionLike>;
  readonly knownToolNames: ReadonlySet<string>;
  readonly execute?: (call: HonuaAgentToolCall) => Promise<HonuaAgentToolResult>;
  readonly now?: () => string;
}

function normalizeObjectSchema(schema: HonuaAgentJsonSchema): HonuaAgentJsonSchema {
  if (schema.type !== undefined) return schema;
  return { type: "object", ...schema };
}

function toVercelAiJsonSchema(schema: HonuaAgentJsonSchema): HonuaVercelAiJsonSchema {
  return {
    [HONUA_VERCEL_AI_SCHEMA_SYMBOL]: true,
    jsonSchema: normalizeObjectSchema(schema),
  };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (isPlainObject(data) && typeof data.message === "string" && data.message.length > 0) {
    return data.message;
  }
  return fallback;
}

function classifyErrorDetail(result: HonuaAgentToolResult): HonuaAgentToolErrorDetail {
  if (result.status === "denied") {
    return {
      code: "policy_denied",
      kind: "safety",
      message: result.deniedReason ?? `Tool "${result.tool}" was denied by policy.`,
      retryable: false,
      guidance:
        "Use a read-only tool, pass dryRun=true to preview, or explicitly enable allowActions and widen allowedTools/allowedSourceIds/allowedLayerIds.",
    };
  }
  const message = extractErrorMessage(result.data, `Tool "${result.tool}" failed.`);
  if (isPlainObject(result.data) && Array.isArray(result.data.issues)) {
    return {
      code: "invalid_arguments",
      kind: "validation",
      message,
      retryable: false,
      guidance: "Inspect the validation issues and adjust arguments to match the tool JSON Schema.",
    };
  }
  if (message.includes("does not implement tool")) {
    return {
      code: "missing_runtime_method",
      kind: "runtime",
      message,
      retryable: false,
      guidance: "Verify runtime capabilities before calling this tool, or choose an alternative supported tool.",
    };
  }
  return {
    code: "tool_execution_error",
    kind: "runtime",
    message,
    retryable: false,
    guidance: "Inspect the error message and tool arguments before retrying.",
  };
}

function buildEnvelopeMetadata(result: HonuaAgentToolResult): HonuaAgentToolEnvelopeMetadata {
  return {
    status: result.status,
    dryRun: result.audit.dryRun,
    action: result.audit.action,
    timestamp: result.audit.timestamp,
    ...(result.audit.actor ? { actor: result.audit.actor } : {}),
    ...(result.audit.sourceId ? { sourceId: result.audit.sourceId } : {}),
    ...(result.audit.layerId ? { layerId: result.audit.layerId } : {}),
  };
}

export function toHonuaAgentToolEnvelope<TData = unknown>(
  result: HonuaAgentToolResult<TData>,
): HonuaAgentToolEnvelope<TData> {
  const metadata = buildEnvelopeMetadata(result);
  if (result.status === "ok" || result.status === "dry-run") {
    return {
      tool: result.tool,
      ok: true,
      ...(result.data !== undefined ? { data: result.data } : {}),
      metadata,
    };
  }
  return {
    tool: result.tool,
    ok: false,
    error: classifyErrorDetail(result),
    metadata,
  };
}

const MAX_CANONICAL_DEPTH = 32;

function canonicalizeJsonValue(value: unknown, depth = 0, ancestors: ReadonlySet<object> = new Set()): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth > MAX_CANONICAL_DEPTH) {
    return "[MaxDepthExceeded]";
  }
  if (ancestors.has(value)) {
    return "[Circular]";
  }
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(value);
  const toJson = (value as { readonly toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") {
    return canonicalizeJsonValue(toJson.call(value), depth + 1, nextAncestors);
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item, depth + 1, nextAncestors));
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined && typeof entryValue !== "function")
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const sorted: Record<string, unknown> = {};
  for (const [key, entryValue] of entries) {
    sorted[key] = canonicalizeJsonValue(entryValue, depth + 1, nextAncestors);
  }
  return sorted;
}

export function serializeHonuaAgentToolEnvelope(
  resultOrEnvelope: HonuaAgentToolResult | HonuaAgentToolEnvelope,
): string {
  const envelope = "audit" in resultOrEnvelope ? toHonuaAgentToolEnvelope(resultOrEnvelope) : resultOrEnvelope;
  return JSON.stringify(canonicalizeJsonValue(envelope));
}

export function mapAnthropicToolDefinitions(
  definitions: ReadonlyArray<HonuaAgentToolDefinitionLike>,
): ReadonlyArray<HonuaAnthropicToolDefinition> {
  return definitions.map((definition) => ({
    name: definition.name,
    description: definition.description,
    input_schema: normalizeObjectSchema(definition.inputSchema),
  }));
}

export function toHonuaAnthropicToolResult(
  toolUseId: string,
  result: HonuaAgentToolResult,
): HonuaAnthropicToolResultBlock {
  const envelope = toHonuaAgentToolEnvelope(result);
  return {
    type: "tool_result",
    tool_use_id: toolUseId,
    content: serializeHonuaAgentToolEnvelope(envelope),
    is_error: !envelope.ok,
  };
}

interface LocalFailureInput {
  readonly tool: string;
  readonly error: HonuaAgentToolErrorDetail;
  readonly mode: "read" | "action";
  readonly now?: () => string;
}

function buildLocalFailureEnvelope(input: LocalFailureInput): HonuaAgentToolEnvelope {
  return {
    tool: input.tool,
    ok: false,
    error: input.error,
    metadata: {
      status: "error",
      dryRun: false,
      action: input.mode === "action",
      timestamp: input.now?.() ?? new Date().toISOString(),
    },
  };
}

function nonRetryableError(error: Omit<HonuaAgentToolErrorDetail, "retryable">): HonuaAgentToolErrorDetail {
  return { ...error, retryable: false };
}

function validateVercelInvocation(
  toolName: string,
  normalizedArgs: unknown,
  knownToolNames: ReadonlySet<string>,
): Omit<HonuaAgentToolErrorDetail, "retryable"> | undefined {
  if (!isPlainObject(normalizedArgs)) {
    return {
      code: "invalid_arguments",
      kind: "validation",
      message: `Tool "${toolName}" arguments must be a JSON object.`,
      guidance: "Pass a JSON object matching the tool inputSchema.",
    };
  }
  if (!knownToolNames.has(toolName)) {
    return {
      code: "unknown_tool",
      kind: "not_found",
      message: `Unknown Honua agent tool "${toolName}".`,
      guidance: "Inspect the registered tool definitions before invoking a tool.",
    };
  }
  return undefined;
}

function readToolErrorCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return undefined;
  if ("reason" in error) return (error as { readonly reason?: unknown }).reason;
  if ("code" in error) return (error as { readonly code?: unknown }).code;
  return undefined;
}

function createBoundVercelExecutor(
  definition: HonuaAgentToolDefinitionLike,
  context: VercelAiToolBuildContext,
): ((args: Readonly<Record<string, unknown>>) => Promise<HonuaAgentToolEnvelope>) | undefined {
  const run = context.execute;
  if (!run) return undefined;
  const mode = definition.mode === "action" ? "action" : "read";
  const fail = (error: Omit<HonuaAgentToolErrorDetail, "retryable">): HonuaAgentToolEnvelope =>
    buildLocalFailureEnvelope({ tool: definition.name, error: nonRetryableError(error), mode, now: context.now });

  return async (rawArgs: Readonly<Record<string, unknown>>): Promise<HonuaAgentToolEnvelope> => {
    const normalizedArgs = rawArgs === undefined ? {} : rawArgs;
    const validationError = validateVercelInvocation(definition.name, normalizedArgs, context.knownToolNames);
    if (validationError) return fail(validationError);
    try {
      const call = { name: definition.name as HonuaAgentToolName, args: normalizedArgs } as HonuaAgentToolCall;
      return toHonuaAgentToolEnvelope(await run(call));
    } catch (error) {
      if (readToolErrorCode(error) === "unknown-tool") {
        return fail({
          code: "unknown_tool",
          kind: "not_found",
          message: error instanceof Error ? error.message : String(error),
          guidance: "Inspect the registered tool definitions before invoking a tool.",
        });
      }
      return fail({
        code: "tool_execution_error",
        kind: "unknown",
        message: error instanceof Error ? error.message : String(error),
        guidance: "Inspect the error message and tool arguments before retrying.",
      });
    }
  };
}

export function mapVercelAiNamedToolDefinitions(
  context: VercelAiToolBuildContext,
): ReadonlyArray<HonuaVercelAiNamedToolDefinition> {
  return context.definitions.map((definition) => {
    const schema = toVercelAiJsonSchema(definition.inputSchema);
    const execute = createBoundVercelExecutor(definition, context);
    return {
      name: definition.name,
      description: definition.description,
      parameters: schema,
      inputSchema: schema,
      ...(execute ? { execute } : {}),
    };
  });
}

export function buildVercelAiToolSet(context: VercelAiToolBuildContext): HonuaVercelAiToolSet {
  const entries: Record<string, HonuaVercelAiToolDefinition> = {};
  for (const definition of context.definitions) {
    const schema = toVercelAiJsonSchema(definition.inputSchema);
    const execute = createBoundVercelExecutor(definition, context);
    entries[definition.name] = {
      description: definition.description,
      parameters: schema,
      inputSchema: schema,
      ...(execute ? { execute } : {}),
    };
  }
  return entries;
}

interface VercelAiToolsFactoryDefaults {
  readonly defaultDefinitions: ReadonlyArray<HonuaAgentToolDefinitionLike>;
  readonly knownToolNames: ReadonlySet<string>;
  readonly createExecutor: (
    runtime: HonuaAgentRuntime,
    policy?: HonuaAiMapKitPolicy,
  ) => (call: HonuaAgentToolCall) => Promise<HonuaAgentToolResult>;
  readonly wrapCustomExecutor?: (
    execute: (call: HonuaAgentToolCall) => Promise<HonuaAgentToolResult>,
    policy: HonuaAiMapKitPolicy,
    definitions: ReadonlyArray<HonuaAgentToolDefinitionLike>,
  ) => (call: HonuaAgentToolCall) => Promise<HonuaAgentToolResult>;
  readonly normalizePolicy: (policy?: HonuaAiMapKitPolicy) => HonuaAiMapKitPolicy;
}

export function createVercelAiToolSet(
  input: ReadonlyArray<HonuaAgentToolDefinitionLike> | HonuaVercelAiToolsOptions | undefined,
  extra: Omit<HonuaVercelAiToolsOptions, "definitions"> | undefined,
  defaults: VercelAiToolsFactoryDefaults,
): HonuaVercelAiToolSet {
  const options: HonuaVercelAiToolsOptions = Array.isArray(input)
    ? { ...extra, definitions: input }
    : ((input as HonuaVercelAiToolsOptions | undefined) ?? {});
  const policy = options.policy ? defaults.normalizePolicy(options.policy) : undefined;
  const rawDefinitions = options.definitions ?? defaults.defaultDefinitions;
  const definitions = policy?.allowedTools
    ? rawDefinitions.filter((item) => policy.allowedTools?.includes(item.name as HonuaAgentToolName))
    : rawDefinitions;
  const baseExecute = options.execute
    ? policy && defaults.wrapCustomExecutor
      ? defaults.wrapCustomExecutor(options.execute, policy, definitions)
      : options.execute
    : options.runtime
      ? defaults.createExecutor(options.runtime, policy)
      : undefined;
  const knownToolNames =
    options.definitions && options.execute
      ? new Set([...defaults.knownToolNames, ...definitions.map((item) => item.name)])
      : defaults.knownToolNames;
  return buildVercelAiToolSet({
    definitions,
    knownToolNames,
    ...(baseExecute ? { execute: baseExecute } : {}),
    now: options.now ?? policy?.now,
  });
}
