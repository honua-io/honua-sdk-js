import { flatBBox } from "./bbox-geometry.js";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "./errors.js";
import { parseFeatureJson } from "./feature-json.js";
import { LON_LAT, fesFilter } from "./fes-filter.js";
import { isUnreadableFilter } from "./ogc-extensions.js";
import { matchedRows } from "./page-signals.js";
import { type QueryContext, buildQueryUrl, buildWhereClause } from "./protocols.js";
import type { FilterExpr, HonuaQuery } from "./types.js";

/** What is known of a server after it was asked. */
export interface WfsServer {
  readsCql?: boolean;
}

interface WfsContext extends QueryContext {
  readonly wfsServer: WfsServer;
  readonly signal?: AbortSignal;
  readonly getJson: (
    url: string,
    signal?: AbortSignal,
    parse?: (text: string) => unknown,
  ) => Promise<{ readonly payload: Readonly<Record<string, unknown>> }>;
}

type Parameters = Readonly<Record<string, string>>;

/** The parameters with which a server reports the number of matching rows without sending them. */
export const HITS_ONLY: Parameters = { resultType: "hits" };

/** Read a number of matches, which a WFS may give in XML whatever format was asked for. */
export function parseCount(text: string): unknown {
  if (!text.trimStart().startsWith("<")) return parseFeatureJson(text);
  return { numberMatched: /\snumber(?:Matched|OfFeatures)="(\d+)"/.exec(text)?.[1] };
}

function withParameters(url: string, parameters: Parameters): string {
  const target = new URL(url);
  for (const [name, value] of Object.entries(parameters)) target.searchParams.set(name, value);
  return target.href;
}

/** The codes with which a WFS says that it does not take a parameter, also in a reply with the status 200. */
const REFUSED_PARAMETER = /^(?:InvalidParameterValue|OptionNotSupported|OperationNotSupported|OperationParsingFailed)$/;
const refusesParameter = (error: unknown): boolean =>
  isUnreadableFilter(error) || (error instanceof HonuaHttpError && REFUSED_PARAMETER.test(error.serverCode ?? ""));

/**
 * Whether the server applies `cql_filter`, which is no part of the standard. One that does not know it sends every row
 * without a word, or refuses it. So it is asked how many rows match a condition that no row meets.
 */
async function readsCql(ctx: WfsContext): Promise<boolean> {
  const { wfsServer, getJson, signal } = ctx;
  if (wfsServer.readsCql !== undefined) return wfsServer.readsCql;
  const everyRow = buildQueryUrl({}, ctx).url;
  const countOf = async (condition: Parameters) => {
    const url = withParameters(everyRow, { ...HITS_ONLY, ...condition });
    return matchedRows((await getJson(url, signal, parseCount)).payload);
  };
  const matched = await countOf({ cql_filter: "1 = 0" }).catch((error) => {
    if (refusesParameter(error)) return undefined;
    throw error;
  });
  const isApplied = matched === 0;
  // A layer without rows gives the right answer now, and tells nothing about later.
  if (isApplied && (await countOf({})) === 0) return true;
  wfsServer.readsCql = isApplied;
  return isApplied;
}

const isBlank = (value: unknown): boolean => typeof value === "string" && !value.trim();

/** Whether a filter compares with text that XML readers can drop. Some servers then compare with no value at all. */
function comparesWithBlank(expr: FilterExpr): boolean {
  if ("exprs" in expr) return expr.exprs.some(comparesWithBlank);
  if ("expr" in expr) return comparesWithBlank(expr.expr);
  if ("values" in expr) return expr.values.some(isBlank);
  if ("min" in expr) return isBlank(expr.min) || isBlank(expr.max);
  return "value" in expr && isBlank(expr.value);
}

/** The standard filter, or the name of the part of the query that the standard cannot say. */
function standardFilter({ where, filter, bbox }: HonuaQuery): { xml?: string | null; refused?: string } {
  if (where?.trim()) return { refused: "where (use `filter` instead)" };
  try {
    return { xml: filter && fesFilter(filter, bbox) };
  } catch (error) {
    if (error instanceof HonuaCapabilityNotSupportedError) return { refused: error.capability };
    throw error;
  }
}

/** The parameters that select rows, or null when no row can match. A standard request has a filter or a box, not both. */
async function conditionsOf(query: HonuaQuery, ctx: WfsContext): Promise<Parameters | null> {
  const { xml, refused } = standardFilter(query);
  if (xml === null) return null;
  const box = query.bbox && { bbox: [...flatBBox(query.bbox), LON_LAT].join(",") };
  if (!xml && !refused) return { ...box };
  const isBetterInCql = refused || (query.filter && comparesWithBlank(query.filter));
  if (isBetterInCql && (await readsCql(ctx))) return { cql_filter: buildWhereClause(query, "cql2") ?? "", ...box };
  if (!xml) throw new HonuaCapabilityNotSupportedError(refused ?? "filter", ctx.protocol, ctx.id);
  return { filter: xml };
}

/** Address one page of a WFS. The address is undefined when the filter selects no row, which needs no request. */
export async function buildWfsRequest(
  query: HonuaQuery,
  ctx: WfsContext,
): Promise<{ readonly url?: string; readonly pushdown: string[] }> {
  const { where, filter, bbox, ...page } = query;
  const { url, pushdown } = buildQueryUrl(page, ctx);
  const conditions = await conditionsOf(query, ctx);
  const selected = [...(where?.trim() || filter ? ["filter"] : []), ...(bbox ? ["bbox"] : [])];
  return { url: conditions ? withParameters(url, conditions) : undefined, pushdown: [...selected, ...pushdown] };
}
