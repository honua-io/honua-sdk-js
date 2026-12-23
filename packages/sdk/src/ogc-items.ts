import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "./errors.js";
import { operationUrl } from "./http.js";
import { type QueryContext, buildWhereClause } from "./protocols.js";
import type { HonuaQuery } from "./types.js";
import { toWkt } from "./wkt.js";

type GetJson = (url: string) => Promise<{ readonly payload: Record<string, unknown> }>;

const CQL2_FILTER = [/\/ogcapi-features-3\/[\d.]+\/conf\/features-filter$/, /\/conf\/cql2-text$/];
/** The conformance classes without which a server may refuse the parameter. */
const REQUIRED_CLASSES = {
  filter: CQL2_FILTER,
  intersects: [...CQL2_FILTER, /\/conf\/basic-spatial-functions$/],
  within: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  contains: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  fields: [/\/conf\/properties-parameter$/],
} as const;
type Extension = keyof typeof REQUIRED_CLASSES;

/** Read what the server of a collection declares. A server without a declaration has only the core standard. */
export async function readConformance(collectionUrl: string, getJson: GetJson): Promise<readonly string[]> {
  const url = new URL(collectionUrl);
  const root = url.pathname.split(/\/collections\//i)[0];
  if (root === url.pathname) return [];
  url.pathname = `${root}/conformance`;
  try {
    const { conformsTo } = (await getJson(url.href)).payload;
    return Array.isArray(conformsTo) ? conformsTo.map(String) : [];
  } catch (error) {
    if (error instanceof HonuaHttpError && error.status === 404) return [];
    throw error;
  }
}

function conditions(query: HonuaQuery, geometryProperty = "geometry"): Partial<Record<Extension, string>> {
  const spatial = (relation: string, shape: HonuaQuery["intersects"]) =>
    shape && `S_${relation}(${geometryProperty},${toWkt(shape)})`;
  return {
    filter: buildWhereClause(query, "cql2"),
    intersects: spatial("INTERSECTS", query.intersects),
    within: spatial("WITHIN", query.within),
    contains: spatial("CONTAINS", query.contains),
  };
}

const instant = (value: string | Date): string => (value instanceof Date ? value.toISOString() : value);

/** Address one page of items with the core parameters, and with an extension only where the server declares it. */
export async function buildItemsRequest(query: HonuaQuery, ctx: QueryContext) {
  const url = operationUrl(ctx.base, "items");
  const pushdown: string[] = [];
  const set = (option: string, value: unknown, parameter = option) => {
    if (value === undefined) return;
    url.searchParams.set(parameter, String(value));
    pushdown.push(option);
  };
  const declares = async (option: Extension) => {
    const classes = await ctx.conformance();
    return REQUIRED_CLASSES[option].every((required) => classes.some((name) => required.test(name)));
  };
  if (query.orderBy?.length) throw new HonuaCapabilityNotSupportedError("orderBy", ctx.protocol, ctx.id);
  const wanted = Object.entries(conditions(query, ctx.geometryProperty)).filter(([, condition]) => condition);
  for (const [option] of wanted) {
    if (!(await declares(option as Extension)))
      throw new HonuaCapabilityNotSupportedError(option, ctx.protocol, ctx.id);
    pushdown.push(option);
  }
  if (wanted.length) {
    url.searchParams.set("filter", wanted.map(([, condition]) => condition).join(" AND "));
    url.searchParams.set("filter-lang", "cql2-text");
  }
  set("limit", query.limit);
  set("offset", query.offset);
  set("bbox", query.bbox);
  set("time", query.time?.map(instant).join("/"), "datetime");
  if (query.fields?.length && (await declares("fields"))) set("fields", query.fields, "properties");
  return { url: url.href, pushdown };
}
