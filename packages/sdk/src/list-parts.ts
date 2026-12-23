import type { BBox } from "geojson";
import { loadOnce } from "./page-tracker.js";
import type { FilterExpr, HonuaQuery, QueryResult, SourceProtocol } from "./types.js";

/** The longest list that one request can carry: a limit of the service, or of the address for OGC API Features. */
const LONGEST_LIST: Partial<Record<SourceProtocol, number>> = { odata: 2_000, grpc: 2_000, ogc: 150 };

/** Divide a query with a longer list into queries whose rows do not overlap. An order or offset spans them all. */
export function splitLongList(query: HonuaQuery, protocol: SourceProtocol): readonly HonuaQuery[] {
  const { filter, orderBy, offset } = query;
  const size = LONGEST_LIST[protocol] ?? Number.POSITIVE_INFINITY;
  const terms: readonly FilterExpr[] = filter?.op === "and" ? filter.exprs : filter ? [filter] : [];
  const list = terms.find((term) => term.op === "in" && term.values.length > size);
  if (list?.op !== "in" || orderBy?.length || offset) return [query];
  const values = [...new Set(list.values)];
  const others = terms.filter((term) => term !== list);
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => ({
    ...query,
    filter: { op: "and", exprs: [...others, { ...list, values: values.slice(i * size, (i + 1) * size) }] },
  }));
}

/** Read the parts one after the other, as the pages of one result. */
export async function readPartPages<P extends Record<string, unknown>>(
  [first, ...rest]: readonly HonuaQuery[],
  read: (part: HonuaQuery) => Promise<QueryResult<P>>,
): Promise<QueryResult<P>> {
  const result = await read(first);
  if (!rest.length || first.limit === 0) return result;
  const withRest = ({ nextOffset: _ofPart, nextPage, ...page }: QueryResult<P>): QueryResult<P> => ({
    ...page,
    truncated: true,
    receipt: { ...page.receipt, truncated: true },
    nextPage: loadOnce(async () => (nextPage ? withRest(await nextPage()) : readPartPages(rest, read))),
  });
  return withRest(result);
}

/** The rows a count or an extent covers, in parts and without what only shapes a page of them. */
export const splitMatches = (query: HonuaQuery, protocol: SourceProtocol): readonly HonuaQuery[] =>
  splitLongList(
    { ...query, fields: undefined, orderBy: undefined, limit: undefined, offset: undefined, includeGeometry: false },
    protocol,
  );

export async function sumParts(parts: readonly HonuaQuery[], count: (part: HonuaQuery) => Promise<number>) {
  let total = 0;
  for (const part of parts) total += await count(part);
  return total;
}

export function unionBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a || !b) return a ?? b;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
