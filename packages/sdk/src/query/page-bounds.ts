import { HonuaValidationError } from "../errors.js";
import type { HonuaQuery } from "../types.js";

const isRowNumber = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

export function requirePageBounds({ offset = 0, limit = 0 }: HonuaQuery): void {
  if (!isRowNumber(offset) || !isRowNumber(limit))
    throw new HonuaValidationError("Offset and limit must be non-negative safe integers");
}

/** The query for every row that matches, without what only shapes a page of them. */
export const everyMatch = (query: HonuaQuery = {}): HonuaQuery => ({
  ...query,
  fields: undefined,
  orderBy: undefined,
  limit: undefined,
  offset: undefined,
  includeGeometry: undefined,
});
