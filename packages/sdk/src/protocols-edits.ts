import { indeterminateEdit, indeterminateEditError, isLostReply, verifyReceipt } from "./edit-receipts.js";
import { HonuaValidationError, assertNotAborted } from "./errors.js";
import { parseFeatureJson } from "./feature-json.js";
import { type HttpTransport, operationPath } from "./http.js";
import { toGsGeom } from "./protocols.js";
import { failureIn, parseBody } from "./server-reply.js";
import type {
  EditItemResult,
  EditOptions,
  EditResult,
  FeatureEdits,
  FeatureUpdate,
  OpenOptions,
  SourceProtocol,
} from "./types.js";

const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object");
const isId = (v: unknown): v is string | number => isStr(v) || typeof v === "number";

function toGsFeat(f: FeatureUpdate, id: string, field: string): Record<string, unknown> {
  const attributes: Record<string, unknown> = { ...f.properties };
  if (f.id !== undefined && !Object.keys(attributes).some((key) => key.toLowerCase() === field.toLowerCase())) {
    attributes[field] = f.id;
  }
  return f.geometry ? { attributes, geometry: toGsGeom(f.geometry, id)[1] } : { attributes };
}

function parseEditItems(items: unknown, results: unknown): EditItemResult[] {
  if (items != null && results != null) indeterminateEdit();
  const raw = items ?? results;
  if (raw == null) return [];
  if (!Array.isArray(raw)) indeterminateEdit();
  return raw.map((e) => {
    const r = isObj(e) ? e : {};
    if (typeof r.success !== "boolean" || (r.success && r.error != null)) indeterminateEdit();
    const itemId = r.id ?? r.objectId ?? r.globalId;
    if (itemId !== undefined && !isId(itemId)) indeterminateEdit();
    if (r.id != null && r.objectId != null && String(r.id) !== String(r.objectId)) indeterminateEdit();
    const err = r.error as Record<string, unknown> | string | undefined;
    const msg = isStr(err)
      ? err
      : err
        ? String(err.description ?? err.message ?? err.code ?? "Edit failed")
        : undefined;
    return { ...(isId(itemId) ? { id: itemId } : {}), success: r.success, ...(msg ? { error: msg } : {}) };
  });
}

function parseJsonEdits(
  text: string,
  edits: FeatureEdits,
  { protocol, rollbackOnFailure }: { protocol: SourceProtocol; rollbackOnFailure: boolean },
): EditResult {
  let raw: unknown;
  try {
    raw = parseFeatureJson(text);
  } catch {
    indeterminateEdit();
  }
  if (!isObj(raw) || Array.isArray(raw)) indeterminateEdit();
  if (protocol === "geoservices" && isObj(raw.error) && raw.error.code === 499) {
    throw indeterminateEditError("GeoServices 499 requires authentication.");
  }
  if (raw.error != null || (raw.committed !== undefined && typeof raw.committed !== "boolean")) indeterminateEdit();
  const adds = parseEditItems(raw.adds, raw.addResults);
  const updates = parseEditItems(raw.updates, raw.updateResults);
  const deletes = parseEditItems(raw.deletes, raw.deleteResults);
  const failed = [...adds, ...updates, ...deletes].some((r) => !r.success);
  if (raw.success !== undefined && (typeof raw.success !== "boolean" || (!raw.success && !failed))) indeterminateEdit();
  const committed = raw.committed ?? (!rollbackOnFailure || !failed);
  return verifyReceipt(edits, { rollbackOnFailure, committed, adds, updates, deletes });
}

/** An edit that was answered with an error keeps an unknown outcome; the server's explanation is the cause. */
async function readJsonReceipt(
  reply: { readonly text: string; readonly url: string },
  edits: FeatureEdits,
  context: { protocol: SourceProtocol; rollbackOnFailure: boolean },
): Promise<EditResult> {
  try {
    return parseJsonEdits(reply.text, edits, context);
  } catch (error) {
    const cause = await failureIn(parseBody(reply.text), { url: reply.url, method: "POST" });
    if (!cause || !(error instanceof HonuaValidationError)) throw error;
    throw new HonuaValidationError(error.message, { code: error.code, cause });
  }
}

function buildRemoteEditPayload<P extends Record<string, unknown>>(
  protocol: SourceProtocol,
  edits: FeatureEdits<P>,
  ctx: { readonly base: string; readonly field: string; readonly id: string; readonly rollbackOnFailure: boolean },
): { readonly endpoint: string; readonly contentType: string; readonly body: string } {
  const { base, id, rollbackOnFailure } = ctx;
  if (protocol === "geoservices") {
    const form = new URLSearchParams({ f: "json", rollbackOnFailure: String(rollbackOnFailure) });
    for (const k of ["adds", "updates"] as const) {
      if (edits[k]?.length) form.set(k, JSON.stringify(edits[k].map((f) => toGsFeat(f, id, ctx.field))));
    }
    if (edits.deletes?.length) form.set("deletes", edits.deletes.join(","));
    return {
      endpoint: operationPath(base, "applyEdits"),
      contentType: "application/x-www-form-urlencoded",
      body: form.toString(),
    };
  }
  const shared = {
    rollbackOnFailure,
    adds: edits.adds ?? [],
    updates: (edits.updates ?? []).map(({ geometry, ...update }) => (geometry ? { ...update, geometry } : update)),
    deletes: edits.deletes ?? [],
  };
  return {
    endpoint: operationPath(base, "edits"),
    contentType: "application/json",
    body: JSON.stringify(shared),
  };
}

interface EditContext {
  readonly base: string;
  readonly protocol: SourceProtocol;
  readonly id: string;
  readonly field: string;
  readonly wfsTypeName: string;
  readonly options: OpenOptions;
  readonly transport: HttpTransport;
}

async function readEditReceipt(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    // The server returned success and may have committed the edit already.
    indeterminateEdit();
  }
}

interface EditRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal?: AbortSignal;
  /** The server recognises a repeat of these edits by their key. */
  readonly isRepeatable: boolean;
}

async function sendEdits(transport: HttpTransport, { url, isRepeatable, ...request }: EditRequest): Promise<string> {
  try {
    return await transport.request(url, { method: "POST", retries: 0, ...request }, readEditReceipt);
  } catch (error) {
    if (isLostReply(error) && !isRepeatable) throw indeterminateEditError(undefined, error);
    throw error;
  }
}

async function postWfs(
  edits: FeatureEdits,
  ctx: EditContext,
  request: { rollbackOnFailure: boolean; signal?: AbortSignal; headers: Record<string, string> },
): Promise<EditResult> {
  const { serializeWfsTransaction, parseWfsTransactionResponse } = await import("./protocols-wfs-t.js");
  const { rollbackOnFailure, signal } = request;
  const headers = {
    "Content-Type": "application/xml",
    Accept: "application/xml,application/json",
    ...request.headers,
  };
  const body = serializeWfsTransaction(ctx.wfsTypeName, edits, {
    sourceId: ctx.id,
    namespaceUri: ctx.options.namespaceUri,
    geometryProperty: ctx.options.geometryProperty,
  });
  const text = await sendEdits(ctx.transport, { url: ctx.base, headers, body, signal, isRepeatable: false });
  return text.trimStart().startsWith("{")
    ? readJsonReceipt({ text, url: ctx.base }, edits, { protocol: ctx.protocol, rollbackOnFailure })
    : parseWfsTransactionResponse(text, edits, { rollbackOnFailure });
}

export async function postEdits(edits: FeatureEdits, editOpts: EditOptions, ctx: EditContext): Promise<EditResult> {
  const { base, id, protocol, field, transport, options } = ctx;
  const rollbackOnFailure = editOpts.rollbackOnFailure ?? true;
  const signal = editOpts.signal ?? options.signal;
  assertNotAborted(signal);
  if (!edits.adds?.length && !edits.updates?.length && !edits.deletes?.length) {
    return { rollbackOnFailure, committed: true, adds: [], updates: [], deletes: [] };
  }
  const headers: Record<string, string> = {
    ...options.headers,
    ...(editOpts.idempotencyKey ? { "Idempotency-Key": editOpts.idempotencyKey } : {}),
  };
  if (protocol === "wfs") return postWfs(edits, ctx, { rollbackOnFailure, signal, headers });
  const payload = buildRemoteEditPayload(protocol, edits, { base, id, rollbackOnFailure, field });
  headers["Content-Type"] ??= payload.contentType;
  headers.Accept ??= "application/json";

  const text = await sendEdits(transport, {
    url: payload.endpoint,
    headers,
    body: payload.body,
    signal,
    isRepeatable: Boolean(headers["Idempotency-Key"]),
  });
  return readJsonReceipt({ text, url: payload.endpoint }, edits, { protocol, rollbackOnFailure });
}
