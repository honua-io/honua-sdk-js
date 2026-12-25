import { isHonuaError } from "../errors.js";
import { filter } from "../filter.js";
import { inferFields } from "../infer-fields.js";
import type { FilterExpr, HonuaSource, QueryFeature, SourceField } from "../types.js";

const SAMPLED_ROWS = 64;
/** A server that refuses to filter by several fields is asked about smaller and smaller groups of them. */
const MOST_SEARCHES = 32;

export interface SampleOptions {
  readonly signal?: AbortSignal;
  /** Called when the server did not answer about the empty fields. Asking again can find more of them. */
  readonly onFailure?: (error: unknown) => void;
}

type Rows = readonly QueryFeature[];

/** The names among these of which no row has a value. */
function emptyIn(rows: Rows, names: readonly string[]): string[] {
  const filled = new Set(inferFields(rows).map(({ name }) => name));
  return names.filter((name) => !filled.has(name));
}

/**
 * The fields of a source that does not list them, as some of its rows show them. The fields without a value in the first
 * rows are looked for in a limited number of further queries. A field stays out when none of them shows a value of it.
 */
export async function sampleFields(
  source: HonuaSource<any>,
  { signal, onFailure }: SampleOptions = {},
): Promise<SourceField[]> {
  const read = async (condition?: FilterExpr): Promise<Rows> =>
    (await source.query({ filter: condition, limit: SAMPLED_ROWS, includeGeometry: false }, { signal })).features;
  let searches = 0;
  const readFilled = async (names: readonly string[]): Promise<Rows> => {
    searches += 1;
    if (!names.length || searches > MOST_SEARCHES) return [];
    try {
      const rows = await read(filter.or(...names.map(filter.isNotNull)));
      const others = emptyIn(rows, names);
      // A server can take a value for filled that it sends as null, such as a moment that no date can hold.
      return others.length < names.length ? [...rows, ...(await readFilled(others))] : rows;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (isHonuaError(error) && error.retryable) {
        onFailure?.(error);
        return [];
      }
      const half = names.length / 2;
      const halves = names.length > 1 ? [names.slice(0, half), names.slice(half)] : [];
      return (await Promise.all(halves.map(readFilled))).flat();
    }
  };
  const rows = await read();
  const names = [...new Set(rows.flatMap(({ properties }) => Object.keys(properties ?? {})))];
  return inferFields([...rows, ...(await readFilled(emptyIn(rows, names)))]);
}
