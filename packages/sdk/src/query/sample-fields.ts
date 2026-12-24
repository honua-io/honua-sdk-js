import { isHonuaError } from "../errors.js";
import { filter } from "../filter.js";
import { inferFields } from "../infer-fields.js";
import type { HonuaSource, QueryFeature, SourceField } from "../types.js";

const SAMPLED_ROWS = 64;

/**
 * The fields of a source that does not list them, as some of its rows show them. A field without a value in the first
 * rows is looked for once more, so that only one without any value is left out, or one that the server does not filter by.
 */
export async function sampleFields(source: HonuaSource<any>, signal?: AbortSignal): Promise<SourceField[]> {
  const read = async (query: Parameters<typeof source.query>[0]): Promise<readonly QueryFeature[]> =>
    (await source.query({ ...query, includeGeometry: false }, { signal })).features;
  const rows = await read({ limit: SAMPLED_ROWS });
  const known = new Set(inferFields(rows).map(({ name }) => name));
  const names = new Set(rows.flatMap(({ properties }) => Object.keys(properties ?? {})));
  const readFilled = async (name: string) => {
    try {
      return await read({ filter: filter.isNotNull(name), limit: 1 });
    } catch (error) {
      if (signal?.aborted || (isHonuaError(error) && error.retryable)) throw error;
      return [];
    }
  };
  const filled = await Promise.all([...names].filter((name) => !known.has(name)).map(readFilled));
  return inferFields([...rows, ...filled.flat()]);
}
