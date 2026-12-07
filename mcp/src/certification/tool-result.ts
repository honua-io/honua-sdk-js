function parseJsonTextPart(part: unknown): unknown {
  if (!part || typeof part !== "object") return undefined;
  const candidate = part as { type?: string; text?: unknown };
  if (candidate.type !== "text" || typeof candidate.text !== "string") return undefined;
  try {
    return JSON.parse(candidate.text);
  } catch {
    return undefined;
  }
}

export function toolResultPayload(result: { structuredContent?: unknown; content?: unknown }): unknown {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  if (!Array.isArray(result.content)) {
    return undefined;
  }
  for (const part of result.content) {
    const parsed = parseJsonTextPart(part);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

export function queryPagePayload(result: { isError?: boolean; structuredContent?: unknown; content?: unknown }): Record<
  string,
  unknown
> {
  if (result.isError) {
    throw new Error("query tool returned isError=true");
  }
  const payload = toolResultPayload(result);
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as Record<string, unknown>).features)) {
    throw new Error("query result must contain a features array");
  }
  const page = payload as Record<string, unknown>;
  if (
    (page.features as unknown[]).some((feature) => !feature || typeof feature !== "object" || Array.isArray(feature))
  ) {
    throw new Error("query result features must be objects");
  }
  if (page.nextCursor != null && (typeof page.nextCursor !== "string" || page.nextCursor.length === 0)) {
    throw new Error("query nextCursor must be a nonempty string or null");
  }
  return page;
}
