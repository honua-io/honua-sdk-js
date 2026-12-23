import type { EditItemResult, EditResult, FeatureEdits } from "./types.js";

/** A copied feature can carry an ID like this of another row, so an edit with it may mean that row. */
export const LOOKS_LIKE_SERVER_ID = /(?:^|\.)\d+$/;

interface FoldedBatch {
  readonly edits: FeatureEdits;
  /** Give every row of the original batch its result. */
  readonly unfold: (result: EditResult) => EditResult;
}

/** Create each feature as the batch leaves it, because the server cannot find it by the temporary ID it has here. */
export function foldIntoCreates(edits: FeatureEdits): FoldedBatch {
  const { adds = [], updates = [], deletes = [] } = edits;
  const createdAt = new Map(
    adds.flatMap(({ id }, index) =>
      id === undefined || LOOKS_LIKE_SERVER_ID.test(String(id)) ? [] : [[String(id), index] as const],
    ),
  );
  const createOf = (id?: string | number) => createdAt.get(String(id));
  const isStored = (id?: string | number) => createOf(id) === undefined;
  if (updates.every(({ id }) => isStored(id)) && deletes.every(isStored)) return { edits, unfold: (result) => result };

  const creates = [...adds];
  for (const { id, geometry, properties } of updates) {
    const index = createOf(id);
    if (index === undefined) continue;
    const create = creates[index];
    creates[index] = {
      ...create,
      geometry: geometry ?? create.geometry,
      properties: { ...create.properties, ...properties },
    };
  }
  const removed = new Set(deletes.map(createOf));
  const unfold = (result: EditResult): EditResult => {
    const [added, updated, deleted] = [result.adds, result.updates, result.deletes].map((rows) => rows.values());
    const next = (rows: Iterator<EditItemResult>) => rows.next().value as EditItemResult;
    const unsent = { success: result.committed };
    const addRows = adds.map((_, index) => (removed.has(index) ? unsent : next(added)));
    const rowOf = (id: string | number | undefined, sent: Iterator<EditItemResult>) => {
      const index = createOf(id);
      return index === undefined ? next(sent) : { ...addRows[index], id };
    };
    return {
      ...result,
      adds: addRows,
      updates: updates.map(({ id }) => rowOf(id, updated)),
      deletes: deletes.map((id) => rowOf(id, deleted)),
    };
  };
  return {
    edits: {
      adds: creates.filter((_, index) => !removed.has(index)),
      updates: updates.filter(({ id }) => isStored(id)),
      deletes: deletes.filter(isStored),
    },
    unfold,
  };
}
