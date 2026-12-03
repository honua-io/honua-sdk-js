import type { HonuaOdataBatchOperation, HonuaOdataBatchOutcome, HonuaOdataEntitySet } from "../../core/odata.js";
import type { EditEnvelope, EditOutcome, EditResult, FeatureId } from "../types.js";
import {
  type PreparedOdataBody,
  type PreparedOdataEdits,
  type PreparedOdataUpdate,
  canonicalKeyToOdata,
  featureToOdataBody,
  loadOdataWriteCodec,
  prepareLosslessOdataEdits,
  readKey,
  readKeyFromBody,
  urlKeyFields,
} from "./odata-keys.js";

export { loadOdataWriteCodec, prepareLosslessOdataEdits };
import { editErrorFromCatch } from "./shared.js";

export interface OdataApplyEditsInput<T> {
  readonly entity: HonuaOdataEntitySet;
  readonly envelope: EditEnvelope<T>;
  readonly keyFields: ReadonlyArray<string>;
  readonly prepared?: PreparedOdataEdits;
}

async function runSingleOdataAdd<T>(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly add: NonNullable<EditEnvelope<T>["adds"]>[number];
  readonly encoded?: PreparedOdataBody;
  readonly keyFields: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}): Promise<EditOutcome> {
  const { entity, add, encoded, keyFields, signal } = input;
  try {
    const created = await entity.add<Record<string, unknown>>(encoded?.body ?? featureToOdataBody(add), {
      ...(signal ? { signal } : {}),
      ...(encoded ? { contentType: encoded.contentType } : {}),
    });
    const id = readKey(created, keyFields, add.id);
    return id !== undefined ? { id, success: true } : { success: true };
  } catch (err) {
    return { success: false, error: editErrorFromCatch(err) };
  }
}

async function runSingleOdataUpdate<T>(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly update: NonNullable<EditEnvelope<T>["updates"]>[number];
  readonly encoded?: PreparedOdataUpdate;
  readonly keyFields: ReadonlyArray<string>;
  readonly urlKeys: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}): Promise<EditOutcome> {
  const { entity, update, encoded, keyFields, urlKeys, signal } = input;
  const key = encoded?.key.literal ?? canonicalKeyToOdata(update, urlKeys);
  if (key === undefined) {
    return { success: false, error: { code: 400, description: "update.id is required" } };
  }
  try {
    await entity.update(key, encoded?.body ?? featureToOdataBody(update), {
      ...(signal ? { signal } : {}),
      ...(encoded ? { contentType: encoded.contentType } : {}),
    });
    return { id: update.id ?? readKeyFromBody(update.attributes, keyFields), success: true };
  } catch (err) {
    return { id: update.id, success: false, error: editErrorFromCatch(err) };
  }
}

async function runSingleOdataDelete(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly id: FeatureId;
  readonly encodedLiteral?: string;
  readonly urlKeys: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}): Promise<EditOutcome> {
  const { entity, id, encodedLiteral, urlKeys, signal } = input;
  const key = encodedLiteral ?? canonicalKeyToOdata({ id, attributes: {} }, urlKeys);
  if (key === undefined) {
    return { success: false, error: { code: 400, description: "delete id is required" } };
  }
  try {
    await entity.delete(key, { ...(signal ? { signal } : {}) });
    return { id, success: true };
  } catch (err) {
    return { id, success: false, error: editErrorFromCatch(err) };
  }
}

/**
 * Per-call OData edits — issues independent POST/PATCH/DELETE requests
 * and collects per-row outcomes.
 */
export async function perCallOdataApplyEdits<T>(input: OdataApplyEditsInput<T>): Promise<EditResult> {
  const { entity, envelope, keyFields, prepared } = input;
  const { signal } = envelope;
  const urlKeys = urlKeyFields(entity.entitySet, keyFields);
  const added: EditOutcome[] = [];
  for (const [index, add] of (envelope.adds ?? []).entries()) {
    added.push(await runSingleOdataAdd({ entity, add, encoded: prepared?.adds[index], keyFields, signal }));
  }
  const updated: EditOutcome[] = [];
  for (const [index, update] of (envelope.updates ?? []).entries()) {
    updated.push(
      await runSingleOdataUpdate({ entity, update, encoded: prepared?.updates[index], keyFields, urlKeys, signal }),
    );
  }
  const deleted: EditOutcome[] = [];
  for (const [index, id] of (envelope.deletes ?? []).entries()) {
    deleted.push(
      await runSingleOdataDelete({
        entity,
        id,
        encodedLiteral: prepared?.deletes[index]?.key.literal,
        urlKeys,
        signal,
      }),
    );
  }
  return { added, updated, deleted };
}

interface BatchSlot {
  readonly opId?: string;
  readonly fallbackId?: FeatureId;
  readonly preflightError?: EditOutcome;
}

interface BuiltOdataBatchPlan {
  readonly operations: HonuaOdataBatchOperation[];
  readonly addSlots: BatchSlot[];
  readonly updateSlots: BatchSlot[];
  readonly deleteSlots: BatchSlot[];
}

function buildUpdateBatchSlots<T>(input: {
  readonly entitySet: string;
  readonly updates: ReadonlyArray<NonNullable<EditEnvelope<T>["updates"]>[number]>;
  readonly prepared?: PreparedOdataEdits;
  readonly urlKeys: ReadonlyArray<string>;
  readonly startSeq: number;
}): { operations: HonuaOdataBatchOperation[]; slots: BatchSlot[]; nextSeq: number } {
  const { entitySet, updates, prepared, urlKeys, startSeq } = input;
  const operations: HonuaOdataBatchOperation[] = [];
  const slots: BatchSlot[] = [];
  let seq = startSeq;
  for (const [index, update] of updates.entries()) {
    const encoded = prepared?.updates[index];
    const opId = String(seq++);
    const key = encoded?.key.literal ?? canonicalKeyToOdata(update, urlKeys);
    if (key === undefined) {
      slots.push({
        fallbackId: update.id,
        preflightError: { success: false, error: { code: 400, description: "update.id is required" } },
      });
      continue;
    }
    operations.push({
      id: opId,
      method: "PATCH",
      url: `${entitySet}(${encoded?.key.pathSegment ?? key})`,
      body: encoded?.body ?? featureToOdataBody(update),
      ...(encoded ? { headers: { "Content-Type": encoded.contentType } } : {}),
    });
    slots.push({ opId, fallbackId: update.id });
  }
  return { operations, slots, nextSeq: seq };
}

function buildDeleteBatchSlots(input: {
  readonly entitySet: string;
  readonly deletes: ReadonlyArray<FeatureId>;
  readonly prepared?: PreparedOdataEdits;
  readonly urlKeys: ReadonlyArray<string>;
  readonly startSeq: number;
}): { operations: HonuaOdataBatchOperation[]; slots: BatchSlot[] } {
  const { entitySet, deletes, prepared, urlKeys, startSeq } = input;
  const operations: HonuaOdataBatchOperation[] = [];
  const slots: BatchSlot[] = [];
  let seq = startSeq;
  for (const [index, rawId] of deletes.entries()) {
    const encoded = prepared?.deletes[index];
    const opId = String(seq++);
    const key = encoded?.key.literal ?? canonicalKeyToOdata({ id: rawId, attributes: {} }, urlKeys);
    if (key === undefined) {
      slots.push({
        fallbackId: rawId,
        preflightError: { success: false, error: { code: 400, description: "delete id is required" } },
      });
      continue;
    }
    operations.push({ id: opId, method: "DELETE", url: `${entitySet}(${encoded?.key.pathSegment ?? key})` });
    slots.push({ opId, fallbackId: rawId });
  }
  return { operations, slots };
}

function buildAddBatchSlots<T>(
  entitySet: string,
  adds: ReadonlyArray<NonNullable<EditEnvelope<T>["adds"]>[number]>,
  prepared?: PreparedOdataEdits,
): { operations: HonuaOdataBatchOperation[]; slots: BatchSlot[]; nextSeq: number } {
  const operations: HonuaOdataBatchOperation[] = [];
  const slots: BatchSlot[] = [];
  let seq = 1;
  for (const [index, add] of adds.entries()) {
    const encoded = prepared?.adds[index];
    const opId = String(seq++);
    operations.push({
      id: opId,
      method: "POST",
      url: stripLeadingSlashLocal(entitySet),
      body: encoded?.body ?? featureToOdataBody(add),
      ...(encoded ? { headers: { "Content-Type": encoded.contentType } } : {}),
    });
    slots.push({ opId, fallbackId: add.id });
  }
  return { operations, slots, nextSeq: seq };
}

function buildOdataBatchPlan<T>(input: OdataApplyEditsInput<T>): BuiltOdataBatchPlan {
  const { entity, envelope, keyFields, prepared } = input;
  const urlKeys = urlKeyFields(entity.entitySet, keyFields);
  const adds = buildAddBatchSlots(entity.entitySet, envelope.adds ?? [], prepared);
  const updates = buildUpdateBatchSlots({
    entitySet: entity.entitySet,
    updates: envelope.updates ?? [],
    prepared,
    urlKeys,
    startSeq: adds.nextSeq,
  });
  const deletes = buildDeleteBatchSlots({
    entitySet: entity.entitySet,
    deletes: envelope.deletes ?? [],
    prepared,
    urlKeys,
    startSeq: updates.nextSeq,
  });
  return {
    operations: [...adds.operations, ...updates.operations, ...deletes.operations],
    addSlots: adds.slots,
    updateSlots: updates.slots,
    deleteSlots: deletes.slots,
  };
}

function resolveBatchSlots(
  slots: readonly BatchSlot[],
  byId: ReadonlyMap<string, HonuaOdataBatchOutcome>,
  keyFields: ReadonlyArray<string>,
): EditOutcome[] {
  return slots.map((slot) => {
    if (slot.preflightError) return slot.preflightError;
    const outcome = slot.opId !== undefined ? byId.get(slot.opId) : undefined;
    return batchOutcomeToEdit(outcome, slot.fallbackId, keyFields);
  });
}

function failBatchSlots(
  slots: readonly BatchSlot[],
  error: { code: number; description: string },
  mode: "omit-id" | "keep-id",
): EditOutcome[] {
  return slots.map((slot) => {
    if (slot.preflightError) return slot.preflightError;
    if (mode === "keep-id") return { id: slot.fallbackId, success: false, error };
    return { success: false, error };
  });
}

/**
 * Atomic OData edits — collapses the envelope into a single `$batch` request
 * with a shared `atomicityGroup`.
 */
export async function atomicOdataApplyEdits<T>(input: OdataApplyEditsInput<T>): Promise<EditResult> {
  const { entity, envelope, keyFields } = input;
  const plan = buildOdataBatchPlan(input);
  if (plan.operations.length === 0) {
    const empty = new Map<string, HonuaOdataBatchOutcome>();
    return {
      added: resolveBatchSlots(plan.addSlots, empty, keyFields),
      updated: resolveBatchSlots(plan.updateSlots, empty, keyFields),
      deleted: resolveBatchSlots(plan.deleteSlots, empty, keyFields),
    };
  }
  try {
    const batchResult = await entity.batch(plan.operations, {
      atomicity: "all",
      ...(envelope.signal ? { signal: envelope.signal } : {}),
    });
    const byId = new Map<string, HonuaOdataBatchOutcome>();
    for (const r of batchResult.responses) byId.set(String(r.id), r);
    return {
      added: resolveBatchSlots(plan.addSlots, byId, keyFields),
      updated: resolveBatchSlots(plan.updateSlots, byId, keyFields),
      deleted: resolveBatchSlots(plan.deleteSlots, byId, keyFields),
    };
  } catch (err) {
    const error = editErrorFromCatch(err);
    return {
      added: failBatchSlots(plan.addSlots, error, "omit-id"),
      updated: failBatchSlots(plan.updateSlots, error, "keep-id"),
      deleted: failBatchSlots(plan.deleteSlots, error, "keep-id"),
    };
  }
}

function batchOutcomeToEdit(
  outcome: HonuaOdataBatchOutcome | undefined,
  fallbackId: FeatureId | undefined,
  keyFields: ReadonlyArray<string>,
): EditOutcome {
  if (!outcome) {
    return {
      ...(fallbackId !== undefined ? { id: fallbackId } : {}),
      success: false,
      error: { code: 0, description: "missing batch response" },
    };
  }
  if (outcome.status >= 200 && outcome.status < 300) {
    const body =
      outcome.body && typeof outcome.body === "object" ? (outcome.body as Record<string, unknown>) : undefined;
    const id = body ? readKey(body, keyFields, fallbackId) : fallbackId;
    return id !== undefined ? { id, success: true } : { success: true };
  }
  return {
    ...(fallbackId !== undefined ? { id: fallbackId } : {}),
    success: false,
    error: { code: outcome.status, description: describeBatchError(outcome.body, outcome.status) },
  };
}

function describeBatchError(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const err = (body as { error?: { message?: string } }).error;
    if (err && typeof err.message === "string") return err.message;
  }
  return `HTTP ${status}`;
}

function stripLeadingSlashLocal(url: string): string {
  return url.startsWith("/") ? url.slice(1) : url;
}
