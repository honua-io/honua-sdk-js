import type { EditItemResult, EditResult, FeatureEdits } from "./types.js";

/** A copied feature can carry an ID like this of another row, so an edit with it may mean that row. */
export const LOOKS_LIKE_SERVER_ID = /(?:^|\.)\d+$/;

interface FoldedBatch {
  readonly edits: FeatureEdits;
  /** Give every row of the original batch its result. */
  readonly unfold: (result: EditResult) => EditResult;
}

type Id = string | number | undefined;
/** Finds the create in the batch that made up this ID. */
type FindCreate = (id: Id) => number | undefined;

function findCreates(adds: NonNullable<FeatureEdits["adds"]>): FindCreate {
  const createdAt = new Map(
    adds.flatMap(({ id }, index) =>
      id === undefined || LOOKS_LIKE_SERVER_ID.test(String(id)) ? [] : [[String(id), index] as const],
    ),
  );
  return (id) => createdAt.get(String(id));
}

function applyUpdates({ adds = [], updates = [] }: FeatureEdits, createOf: FindCreate) {
  const creates = [...adds];
  for (const { id, geometry, properties } of updates) {
    const index = createOf(id);
    if (index === undefined) continue;
    const create = creates[index];
    creates[index] = {
      ...create,
      geometry: geometry !== undefined ? geometry : create.geometry,
      properties: { ...create.properties, ...properties },
    };
  }
  return creates;
}

function unfoldResult(
  { adds = [], updates = [], deletes = [] }: FeatureEdits,
  createOf: FindCreate,
  result: EditResult,
) {
  const removed = new Set(deletes.map(createOf));
  const [added, updated, deleted] = [result.adds, result.updates, result.deletes].map((rows) => rows.values());
  const next = (rows: Iterator<EditItemResult>) => rows.next().value as EditItemResult;
  const addRows = adds.map((_, index) => (removed.has(index) ? { success: result.committed } : next(added)));
  const rowOf = (id: Id, sent: Iterator<EditItemResult>) => {
    const index = createOf(id);
    return index === undefined ? next(sent) : { ...addRows[index], id };
  };
  return {
    ...result,
    adds: addRows,
    updates: updates.map(({ id }) => rowOf(id, updated)),
    deletes: deletes.map((id) => rowOf(id, deleted)),
  };
}

/** Create each feature as the batch leaves it, because the server cannot find it by the temporary ID it has here. */
export function foldIntoCreates(edits: FeatureEdits): FoldedBatch {
  const { adds = [], updates = [], deletes = [] } = edits;
  const createOf = findCreates(adds);
  const isStored = (id: Id) => createOf(id) === undefined;
  if (updates.every(({ id }) => isStored(id)) && deletes.every(isStored)) return { edits, unfold: (result) => result };
  const removed = new Set(deletes.map(createOf));
  return {
    edits: {
      adds: applyUpdates(edits, createOf).filter((_, index) => !removed.has(index)),
      updates: updates.filter(({ id }) => isStored(id)),
      deletes: deletes.filter(isStored),
    },
    unfold: (result) => unfoldResult(edits, createOf, result),
  };
}
