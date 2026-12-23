import { LOOKS_LIKE_SERVER_ID } from "../edit-batches.js";
import type { EditResult, FeatureEdits, FeatureUpdate } from "../types.js";
import {
  type AssignedId,
  type BatchRecord,
  type BatchRecords,
  type QueuedEditBatch,
  createIdempotencyKey,
} from "./queue-records.js";

/** Server IDs by the temporary ID, as text, that a feature was created with. */
type AssignedIds = ReadonlyMap<string, AssignedId>;

function readAssignedIds({ adds = [] }: FeatureEdits, result: EditResult, idField: string): AssignedIds {
  const ids = new Map<string, AssignedId>();
  if (!result.committed) return ids;
  for (const [index, { id: temporaryId }] of adds.entries()) {
    const { success, id } = result.adds[index];
    if (temporaryId === undefined) continue;
    if (success && id !== undefined && String(id) !== String(temporaryId))
      ids.set(String(temporaryId), { id, idField });
    else ids.delete(String(temporaryId));
  }
  return ids;
}

function followUpdate(update: FeatureUpdate, ids: AssignedIds): FeatureUpdate {
  const { properties } = update;
  const repeated = Object.entries(properties ?? {}).find(
    ([name, value]) => ids.get(String(value))?.idField.toLowerCase() === name.toLowerCase(),
  );
  const temporaryId = update.id ?? repeated?.[1];
  const assigned = temporaryId === undefined ? undefined : ids.get(String(temporaryId));
  if (!assigned) return update;
  if (!repeated || String(repeated[1]) !== String(temporaryId)) return { ...update, id: assigned.id };
  return { ...update, id: assigned.id, properties: { ...properties, [repeated[0]]: assigned.id } };
}

/** Point updates and deletes at the assigned IDs. The changed batch is a new edit to the server, so it gets a new key. */
export function followAssignedIds(batch: QueuedEditBatch, ids: AssignedIds): QueuedEditBatch {
  const { adds = [], updates = [], deletes = [] } = batch.edits;
  const createdAgain = new Set(adds.map(({ id }) => String(id)));
  const known = new Map([...ids].filter(([temporaryId]) => !createdAgain.has(temporaryId)));
  const followed = {
    updates: updates.map((update) => followUpdate(update, known)),
    deletes: deletes.map((id) => known.get(String(id))?.id ?? id),
  };
  const isUnchanged =
    followed.updates.every((update, index) => update === updates[index]) &&
    followed.deletes.every((id, index) => id === deletes[index]);
  if (isUnchanged) return batch;
  const edits = {
    ...batch.edits,
    ...(updates.length ? { updates: followed.updates } : {}),
    ...(deletes.length ? { deletes: followed.deletes } : {}),
  };
  return { ...batch, edits, idempotencyKey: createIdempotencyKey() };
}

/** Before a created feature leaves the queue, point the edits queued after it at the ID the server assigned. */
export function linkCreatedFeatures(
  { key, batch }: BatchRecord,
  result: EditResult,
  { records, idField }: { readonly records: BatchRecords; readonly idField: string },
): AssignedIds {
  const { sourceId } = batch;
  const assigned = readAssignedIds(batch.edits, result, idField);
  const current = new Map(assigned);
  for (const later of assigned.size ? records.list(sourceId).filter((record) => record.key > key) : []) {
    const followed = followAssignedIds(later.batch, current);
    if (followed !== later.batch) records.replace(later.key, followed);
    for (const { id } of later.batch.edits.adds ?? []) current.delete(String(id));
  }
  for (const [temporaryId, entry] of current) {
    if (!LOOKS_LIKE_SERVER_ID.test(temporaryId)) records.assignedIds.save(sourceId, temporaryId, entry);
  }
  return assigned;
}

/** Edits made after a created feature was sent may still carry its temporary ID. */
export function followEarlierCreates(batch: QueuedEditBatch, { assignedIds }: BatchRecords): QueuedEditBatch {
  const { updates = [], deletes = [] } = batch.edits;
  const candidates = [
    ...deletes,
    ...updates.flatMap(({ id, properties }) => [id, ...(id === undefined ? Object.values(properties ?? {}) : [])]),
  ];
  const ids = new Map<string, AssignedId>();
  for (const candidate of candidates) {
    if (typeof candidate !== "string" && typeof candidate !== "number") continue;
    const entry = assignedIds.read(batch.sourceId, String(candidate));
    if (entry) ids.set(String(candidate), entry);
  }
  return ids.size ? followAssignedIds(batch, ids) : batch;
}

/** A temporary ID that is used again names the newer feature from now on. */
export function releaseReusedIds({ sourceId, edits }: QueuedEditBatch, { assignedIds }: BatchRecords): void {
  for (const { id } of edits.adds ?? []) if (id !== undefined) assignedIds.forget(sourceId, String(id));
}

const changedIds = ({ updates = [], deletes = [] }: FeatureEdits): string[] => [
  ...updates.flatMap(({ id }) => (id === undefined ? [] : [String(id)])),
  ...deletes.map(String),
];

const isUnapplied = ({ key, batch }: BatchRecord, { beingSent }: BatchRecords): boolean =>
  !batch.mayBeApplied && !batch.needsReconciliation && !beingSent.has(key);

export function clearQueue(records: BatchRecords, sourceId?: string): void {
  const queued = records.list(sourceId);
  for (const { key } of queued) records.remove(key);
  records.assignedIds.forgetUnapplied(queued.filter((record) => isUnapplied(record, records)));
  records.assignedIds.clear(sourceId);
}

/** Remove one batch, and forget the features that only this batch would have created. */
export function removeBatch(record: BatchRecord, records: BatchRecords): void {
  const { key, batch } = record;
  records.remove(key);
  if (!isUnapplied(record, records)) return;
  const others = records.list(batch.sourceId).flatMap((other) => other.batch.edits.adds ?? []);
  const createdElsewhere = new Set(others.map(({ id }) => String(id)));
  const adds = batch.edits.adds?.filter(({ id }) => !createdElsewhere.has(String(id)));
  records.assignedIds.forgetUnapplied([{ key, batch: { ...batch, edits: { adds } } }]);
}

/** The edits as the server can apply them, and whether it can apply them now. */
export function prepareUnqueued(batch: QueuedEditBatch, records: BatchRecords) {
  const { sourceId, edits } = followEarlierCreates(batch, records);
  return {
    edits,
    waitsForCreate: waitsForCreate(sourceId, edits, records),
    hasForgottenId: changesForgotten(sourceId, edits, records),
  };
}

/** Whether the edits change a feature by an ID that the queue has forgotten. */
function changesForgotten(sourceId: string, edits: FeatureEdits, { assignedIds }: BatchRecords): boolean {
  for (const { id } of edits.adds ?? []) if (id !== undefined) assignedIds.reuse(sourceId, String(id));
  return changedIds(edits).some((id) => assignedIds.isForgotten(sourceId, id));
}

/** Whether the edits change a feature that is still waiting to be created. */
function waitsForCreate(sourceId: string, edits: FeatureEdits, records: BatchRecords) {
  const changed = new Set(changedIds(edits));
  return records.list(sourceId).some(({ batch }) => batch.edits.adds?.some(({ id }) => changed.has(String(id))));
}
