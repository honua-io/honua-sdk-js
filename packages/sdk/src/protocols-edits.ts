import { foldIntoCreates } from "./edit-batches.js";
import {
  beforeSending,
  indeterminateEdit,
  indeterminateEditError,
  isLostReply,
  verifyReceipt,
} from "./edit-receipts.js";
import { HonuaValidationError, assertNotAborted } from "./errors.js";
import { parseFeatureJson } from "./feature-json.js";
import { heightAndMeasure } from "./geometry-dimension.js";
import { type HttpTransport, operationPath } from "./http.js";
import type { LayerDescription } from "./layer-description.js";
import { keepMeasures } from "./measured-shapes.js";
import { toGsGeom } from "./protocols.js";
import { redactServerText, secretsIn } from "./server-redaction.js";
import { type RequestContext, failureIn, parseBody, readReplyText } from "./server-reply.js";
import type {
  EditItemResult,
  EditOptions,
  EditResult,
  FeatureEdits,
  FeatureUpdate,
  HonuaSource,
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
  if (!f.geometry) return { attributes };
  const { hasZ, hasM } = heightAndMeasure(f.geometry);
  const [, shape] = toGsGeom(f.geometry, id);
  return { attributes, geometry: { ...shape, ...(hasZ && { hasZ }), ...(hasM && { hasM }) } };
}

function parseEditItems([items, results]: readonly unknown[], secrets: readonly string[]): EditItemResult[] {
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
    return {
      ...(isId(itemId) ? { id: itemId } : {}),
      success: r.success,
      ...(msg ? { error: redactServerText(msg, secrets) } : {}),
    };
  });
}

/** The body of an answered edit, and the request that it answers. */
interface EditReply {
  readonly text: string;
  readonly request: RequestContext;
}

function parseJsonEdits(
  { text, request }: EditReply,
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
  const secrets = secretsIn(request.sentHeaders);
  const adds = parseEditItems([raw.adds, raw.addResults], secrets);
  const updates = parseEditItems([raw.updates, raw.updateResults], secrets);
  const deletes = parseEditItems([raw.deletes, raw.deleteResults], secrets);
  const failed = [...adds, ...updates, ...deletes].some((r) => !r.success);
  if (raw.success !== undefined && (typeof raw.success !== "boolean" || (!raw.success && !failed))) indeterminateEdit();
  const committed = raw.committed ?? (!rollbackOnFailure || !failed);
  return verifyReceipt(edits, { rollbackOnFailure, committed, adds, updates, deletes });
}

/** An edit that was answered with an error keeps an unknown outcome; the server's explanation is the cause. */
async function readJsonReceipt(
  reply: EditReply,
  edits: FeatureEdits,
  context: { protocol: SourceProtocol; rollbackOnFailure: boolean },
): Promise<EditResult> {
  try {
    return parseJsonEdits(reply, edits, context);
  } catch (error) {
    const cause = await failureIn(parseBody(reply.text), reply.request);
    if (!cause || !(error instanceof HonuaValidationError)) throw error;
    throw new HonuaValidationError(error.message, { code: error.code, cause });
  }
}

function buildEditForm(edits: FeatureEdits, { id, field }: EditContext, settings: Record<string, string>): string {
  const form = new URLSearchParams({ f: "json", ...settings });
  for (const k of ["adds", "updates"] as const) {
    if (edits[k]?.length) form.set(k, JSON.stringify(edits[k].map((f) => toGsFeat(f, id, field))));
  }
  if (edits.deletes?.length) form.set("deletes", edits.deletes.join(","));
  return form.toString();
}

interface EditContext {
  readonly base: string;
  readonly protocol: SourceProtocol;
  readonly id: string;
  readonly field: string;
  readonly wfsTypeName: string;
  readonly options: OpenOptions;
  readonly transport: HttpTransport;
  readonly describe: () => Promise<LayerDescription>;
  readonly readObjectIdField: () => Promise<string | undefined>;
  readonly query: HonuaSource<any>["query"];
}

async function readEditReceipt(response: Response, request: RequestContext): Promise<EditReply> {
  try {
    return { text: await readReplyText(response, request), request };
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

async function sendEdits(transport: HttpTransport, { url, isRepeatable, ...request }: EditRequest): Promise<EditReply> {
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
  const reply = await sendEdits(ctx.transport, { url: ctx.base, headers, body, signal, isRepeatable: false });
  return reply.text.trimStart().startsWith("{")
    ? readJsonReceipt(reply, edits, { protocol: ctx.protocol, rollbackOnFailure })
    : parseWfsTransactionResponse(reply.text, edits, { rollbackOnFailure });
}

export async function postEdits(edits: FeatureEdits, editOpts: EditOptions, ctx: EditContext): Promise<EditResult> {
  const batch = foldIntoCreates(edits);
  return batch.unfold(await postBatch(batch.edits, editOpts, ctx));
}

async function postBatch(edits: FeatureEdits, editOpts: EditOptions, ctx: EditContext): Promise<EditResult> {
  const { base, protocol, transport, options } = ctx;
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
  headers["Content-Type"] ??= "application/x-www-form-urlencoded";
  headers.Accept ??= "application/json";

  const updates =
    protocol === "geoservices"
      ? await beforeSending(() => keepMeasures(edits.updates, { ...ctx, signal }))
      : edits.updates;
  const url = operationPath(base, "applyEdits");
  const reply = await sendEdits(transport, {
    url,
    headers,
    body: buildEditForm({ ...edits, updates }, ctx, { rollbackOnFailure: String(rollbackOnFailure) }),
    signal,
    isRepeatable: Boolean(headers["Idempotency-Key"]),
  });
  return readJsonReceipt(reply, edits, { protocol, rollbackOnFailure });
}
