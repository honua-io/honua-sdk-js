import { requestedEpsg } from "./crs.js";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "./errors.js";
import { operationUrl } from "./http.js";
import { type QueryContext, buildWhereClause } from "./protocols.js";
import type { HonuaQuery } from "./types.js";
import { toWkt } from "./wkt.js";

type GetJson = (url: string) => Promise<{ readonly payload: Record<string, unknown> }>;

const CQL2_FILTER = [/\/ogcapi-features-3\/[\d.]+\/conf\/features-filter$/, /\/conf\/cql2-text$/];
const HONUA_EXTENSIONS = "//honua\\.dev/spec/ogcapi-features/";
/** The conformance classes without which a server may refuse the parameter. */
const REQUIRED_CLASSES = {
  filter: CQL2_FILTER,
  intersects: [...CQL2_FILTER, /\/conf\/basic-spatial-functions$/],
  within: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  contains: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  fields: [/\/conf\/properties-parameter$/],
  orderBy: [new RegExp(`/conf/sorting$|${HONUA_EXTENSIONS}`)],
  crs: [/\/ogcapi-features-2\/[\d.]+\/conf\/crs$/],
  offset: [new RegExp(HONUA_EXTENSIONS)],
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

function declarationsOf({ conformance, protocol, id }: QueryContext) {
  const declares = async (option: Extension) => {
    const classes = await conformance();
    return REQUIRED_CLASSES[option].every((required) => classes.some((name) => required.test(name)));
  };
  const requireDeclared = async (option: Extension) => {
    if (!(await declares(option))) throw new HonuaCapabilityNotSupportedError(option, protocol, id);
  };
  return { declares, requireDeclared };
}

/** Address one page of items with the core parameters, and with an extension only where the server declares it. */
export async function buildItemsRequest(query: HonuaQuery, ctx: QueryContext) {
  const url = operationUrl(ctx.base, "items");
  const pushdown: string[] = [];
  const set = (option: string, value: unknown, parameter = option) => {
    if (value === undefined) return;
    url.searchParams.set(parameter, String(value));
    pushdown.push(option);
  };
  const { declares, requireDeclared } = declarationsOf(ctx);
  const order = query.orderBy?.map(({ field, dir }) => (dir === "desc" ? `-${field}` : field));
  const wanted = Object.entries(conditions(query, ctx.geometryProperty)).filter(([, condition]) => condition);
  for (const [option] of wanted) {
    await requireDeclared(option as Extension);
    pushdown.push(option);
  }
  if (wanted.length) {
    url.searchParams.set("filter", wanted.map(([, condition]) => condition).join(" AND "));
    url.searchParams.set("filter-lang", "cql2-text");
  }
  if (order?.length) await requireDeclared("orderBy");
  // A server that reports more rows without a link leaves the offset as the only way on.
  // A STAC API declares no class for the offset that its own next links may carry.
  if (query.offset && ctx.protocol === "ogc" && !ctx.isNextPage) await requireDeclared("offset");
  // Items come as longitude and latitude by default, and asking for EPSG:4326 would turn the axes round.
  const epsg = requestedEpsg(query);
  if (epsg !== 4326) await requireDeclared("crs");
  set("crs", epsg === 4326 ? undefined : `http://www.opengis.net/def/crs/EPSG/0/${epsg}`);
  set("limit", query.limit);
  set("offset", query.offset || undefined);
  set("bbox", query.bbox);
  set("time", query.time?.map(instant).join("/"), "datetime");
  if (order?.length) set("orderBy", order, "sortby");
  if (query.fields?.length && (await declares("fields"))) set("fields", query.fields, "properties");
  return { url: url.href, pushdown };
}
