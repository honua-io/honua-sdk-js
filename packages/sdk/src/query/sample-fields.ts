import { isHonuaError } from "../errors.js";
import { filter } from "../filter.js";
import { inferFields } from "../infer-fields.js";
import type { FilterExpr, HonuaSource, QueryFeature, SourceField } from "../types.js";

const SAMPLED_ROWS = 64;

type Rows = readonly QueryFeature[];

/** The names among these of which no row has a value. */
function emptyIn(rows: Rows, names: readonly string[]): string[] {
  const filled = new Set(inferFields(rows).map(({ name }) => name));
  return names.filter((name) => !filled.has(name));
}

/**
 * The fields of a source that does not list them, as some of its rows show them. The fields without a value in the first
 * rows are looked for once more, so that only one without any value is left out, or one that the server does not filter by.
 */
export async function sampleFields(source: HonuaSource<any>, signal?: AbortSignal): Promise<SourceField[]> {
  const read = async (condition?: FilterExpr): Promise<Rows> =>
    (await source.query({ filter: condition, limit: SAMPLED_ROWS, includeGeometry: false }, { signal })).features;
  const readFilled = async (names: readonly string[]): Promise<Rows> => {
    if (!names.length) return [];
    try {
      const rows = await read(filter.or(...names.map(filter.isNotNull)));
      return rows.length ? [...rows, ...(await readFilled(emptyIn(rows, names)))] : rows;
    } catch (error) {
      if (signal?.aborted || (isHonuaError(error) && error.retryable)) throw error;
      const half = names.length / 2;
      const halves = names.length > 1 ? [names.slice(0, half), names.slice(half)] : [];
      return (await Promise.all(halves.map(readFilled))).flat();
    }
  };
  const rows = await read();
  const names = [...new Set(rows.flatMap(({ properties }) => Object.keys(properties ?? {})))];
  return inferFields([...rows, ...(await readFilled(emptyIn(rows, names)))]);
}
