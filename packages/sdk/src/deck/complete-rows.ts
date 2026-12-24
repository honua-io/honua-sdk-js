import type { SharedDeckLayerOptions } from "./types.js";

const keptRows = new WeakMap<object, readonly unknown[]>();

export const isPosition = (value: ArrayLike<number> | null | undefined): boolean =>
  Number.isFinite(value?.[0]) && Number.isFinite(value?.[1]);

/**
 * The rows that a layer can draw. The same rows give the same array again, because a layer uploads a new one to the
 * graphics card.
 */
function rowsToDraw<T>(data: readonly T[], isComplete: (row: T) => boolean): readonly T[] {
  const rows = data.filter(isComplete);
  if (rows.length === data.length) return data;
  const earlier = keptRows.get(data) as readonly T[] | undefined;
  if (earlier?.length === rows.length && earlier.every((row, index) => row === rows[index])) return earlier;
  keptRows.set(data, rows);
  return rows;
}

/** Leave out the rows without the value or the position that a layer needs, and report how many these are. */
export function completeRows<T>(
  data: readonly T[],
  { onRowsSkipped }: SharedDeckLayerOptions,
  isComplete: (row: T) => boolean,
): readonly T[] {
  const rows = rowsToDraw(data, isComplete);
  onRowsSkipped?.(data.length - rows.length);
  return rows;
}
