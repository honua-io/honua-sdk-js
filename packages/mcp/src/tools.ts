export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
}

export interface HonuaMcpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly requiresServer: boolean;
  readonly annotations: McpToolAnnotations;
}

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^fe80:/i,
];

/** RFC 6890 private/loopback/link-local SSRF guard for agent-supplied URLs. */
export function assertSafeOriginUrl(rawUrl: string, allowLoopback = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Disallowed URL scheme "${parsed.protocol}"`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are forbidden");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!allowLoopback && PRIVATE_IP_PATTERNS.some((re) => re.test(host))) {
    throw new Error(`OriginGuard blocked private or loopback host "${host}"`);
  }
  return parsed;
}

export const COMPACT_MCP_TOOLS: readonly HonuaMcpToolDefinition[] = [
  {
    name: "honua_docs_search",
    description: "Search bundled Honua SDK v1 documentation and skills offline.",
    requiresServer: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "honua_inspect_source",
    description: "Inspect metadata, fields, CRS, bbox, and capabilities for any Honua or cloud-native source.",
    requiresServer: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "honua_query_features",
    description: "Query features using protocol-neutral filters, bbox, fields, and limit.",
    requiresServer: true,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "honua_count_features",
    description: "Count features matching a filter or bounding box.",
    requiresServer: true,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "honua_get_extent",
    description: "Compute the WGS84 bounding box of a layer or filtered subset.",
    requiresServer: true,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "honua_apply_edits_plan",
    description: "Create a dry-run cryptographic AgentPlanV1 before applying atomic feature edits.",
    requiresServer: true,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
];
