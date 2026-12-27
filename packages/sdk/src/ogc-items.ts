import { requestedEpsg } from "./crs.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { operationUrl } from "./http.js";
import { type OgcExtension, SPATIAL_FUNCTIONS } from "./ogc-extensions.js";
import { type QueryContext, buildWhereClause } from "./protocols.js";
import { untilCancelled } from "./server-description.js";
import type { FilterExpr, HonuaQuery } from "./types.js";
import { toWkt } from "./wkt.js";

function conditions(query: HonuaQuery, geometryProperty = "geometry"): Partial<Record<OgcExtension, string>> {
  const spatial = (relation: keyof typeof SPATIAL_FUNCTIONS) => {
    const shape = query[relation];
    return shape && `${SPATIAL_FUNCTIONS[relation]}(${geometryProperty},${toWkt(shape)})`;
  };
  return {
    filter: buildWhereClause(query, "cql2"),
    intersects: spatial("intersects"),
    within: spatial("within"),
    contains: spatial("contains"),
  };
}

const usesContainsText = (expr?: FilterExpr): boolean =>
  expr !== undefined &&
  (expr.op === "containsText" ||
    ("exprs" in expr ? expr.exprs.some(usesContainsText) : "expr" in expr && usesContainsText(expr.expr)));

const instant = (value: string | Date): string => {
  if (!(value instanceof Date)) return value;
  if (!Number.isFinite(value.getTime())) throw new HonuaValidationError("Invalid Date in time range");
  return value.toISOString();
};

interface ItemsContext extends QueryContext {
  readonly signal?: AbortSignal;
}

/** Ask what the server supports. Other queries share the answers, so a cancelled one leaves them and does not stop them. */
async function supportFor({ extensions, signal }: ItemsContext) {
  const server = await untilCancelled(extensions(), signal);
  return (option: OgcExtension) => untilCancelled(server.supports(option), signal);
}

/** Address one page of items with the core parameters, and with an extension only where the server has it. */
export async function buildItemsRequest(query: HonuaQuery, ctx: ItemsContext) {
  const url = operationUrl(ctx.base, "items");
  const pushdown: string[] = [];
  const set = (option: string, value: unknown, parameter = option) => {
    if (value === undefined) return;
    url.searchParams.set(parameter, String(value));
    pushdown.push(option);
  };
  const supports = await supportFor(ctx);
  const requireSupport = async (option: OgcExtension) => {
    if (!(await supports(option))) throw new HonuaCapabilityNotSupportedError(option, ctx.protocol, ctx.id);
  };
  const order = query.orderBy?.map(({ field, dir }) => (dir === "desc" ? `-${field}` : field));
  const wanted = Object.entries(conditions(query, ctx.geometryProperty)).filter(([, condition]) => condition);
  for (const [option] of wanted) {
    await requireSupport(option as OgcExtension);
    pushdown.push(option);
  }
  if (usesContainsText(query.filter)) await requireSupport("caseInsensitive");
  if (wanted.length) {
    url.searchParams.set("filter", wanted.map(([, condition]) => condition).join(" AND "));
    url.searchParams.set("filter-lang", "cql2-text");
  }
  if (order?.length) await requireSupport("orderBy");
  // A server that reports more rows without a link leaves the offset as the only way on.
  // A STAC API declares no class for the offset that its own next links may carry.
  if (query.offset && ctx.protocol === "ogc" && !ctx.isNextPage) await requireSupport("offset");
  // Items come as longitude and latitude by default, and asking for EPSG:4326 would turn the axes round.
  const epsg = requestedEpsg(query);
  if (epsg !== 4326) await requireSupport("crs");
  set("crs", epsg === 4326 ? undefined : `http://www.opengis.net/def/crs/EPSG/0/${epsg}`);
  set("limit", query.limit);
  set("offset", query.offset || undefined);
  set("bbox", query.bbox);
  set("time", query.time?.map(instant).join("/"), "datetime");
  if (order?.length) set("orderBy", order, "sortby");
  if (query.fields?.length && (await supports("fields"))) set("fields", query.fields, "properties");
  return { url: url.href, pushdown };
}
