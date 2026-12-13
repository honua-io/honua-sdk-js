import type { Feature, FeatureCollection, Geometry } from "geojson";
import { type RequestClientLike, sendClientJson } from "../client-request.js";
import { HonuaValidationError } from "../errors.js";
import { trimTrailingSlashes } from "../http.js";
import type { FilterExpr, HonuaClient, HonuaOptions } from "../types.js";

export type ODataClientLike = RequestClientLike;

export type ODataClientInput = string | HonuaClient | HonuaOptions | ODataClientLike;

export interface ODataQueryOptions {
  readonly basePath?: string;
  readonly filter?: string | FilterExpr;
  readonly select?: readonly string[];
  readonly orderBy?: string;
  readonly top?: number;
  readonly skip?: number;
  readonly count?: boolean;
  readonly geometryField?: string;
  readonly idField?: string;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ODataQueryResult<P extends Record<string, unknown> = Record<string, unknown>>
  extends FeatureCollection<Geometry | null, P> {
  readonly count?: number;
  readonly nextLink?: string;
  readonly raw: Record<string, unknown>;
}

function odataLiteral(value: string | number | boolean | null): string {
  if (value === null) return "null";
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  return String(value);
}

function compileODataLike(field: string, rawPattern: unknown): string {
  const pattern = String(rawPattern ?? "");
  if (pattern.includes("_")) {
    throw new HonuaValidationError("OData $filter does not support '_' single-character LIKE wildcards");
  }
  const hasLead = pattern.startsWith("%");
  const hasTrail = pattern.endsWith("%");
  let start = 0;
  while (start < pattern.length && pattern.charCodeAt(start) === 37) start += 1;
  let end = pattern.length;
  while (end > start && pattern.charCodeAt(end - 1) === 37) end -= 1;
  const inner = pattern.slice(start, end);
  if (inner.includes("%")) {
    throw new HonuaValidationError("OData $filter does not support internal '%' LIKE wildcards");
  }
  if (hasLead && hasTrail) return `contains(${field},${odataLiteral(inner)})`;
  if (hasLead) return `endswith(${field},${odataLiteral(inner)})`;
  if (hasTrail) return `startswith(${field},${odataLiteral(inner)})`;
  return `${field} eq ${odataLiteral(inner)}`;
}

/** Compile a Honua `FilterExpr` to an OData v4 `$filter` expression string. */
export function compileODataFilter(expr: FilterExpr): string {
  switch (expr.op) {
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const map = { eq: "eq", neq: "ne", gt: "gt", gte: "ge", lt: "lt", lte: "le" } as const;
      return `${expr.field} ${map[expr.op]} ${odataLiteral(expr.value)}`;
    }
    case "like":
      return compileODataLike(expr.field, expr.value);
    case "in":
      return `${expr.field} in (${expr.values.map(odataLiteral).join(",")})`;
    case "between":
      return `(${expr.field} ge ${odataLiteral(expr.min)} and ${expr.field} le ${odataLiteral(expr.max)})`;
    case "isNull":
      return `${expr.field} eq null`;
    case "isNotNull":
      return `${expr.field} ne null`;
    case "not":
      return `not (${compileODataFilter(expr.expr)})`;
    case "and":
    case "or":
      return expr.exprs.length ? `(${expr.exprs.map(compileODataFilter).join(` ${expr.op} `)})` : "true";
  }
}

function isGeoJsonGeometry(value: unknown): value is Geometry {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as Geometry).type === "string" &&
      "coordinates" in (value as Record<string, unknown>),
  );
}

function rowToFeature<P extends Record<string, unknown>>(
  row: Record<string, unknown>,
  geomField?: string,
  idField?: string,
): Feature<Geometry | null, P> {
  let geometry: Geometry | null = null;
  let foundKey: string | null = null;
  const candidates = geomField ? [geomField] : ["geometry", "geom", "location", "shape"];
  for (const key of candidates) {
    if (isGeoJsonGeometry(row[key])) {
      geometry = row[key];
      foundKey = key;
      break;
    }
  }
  if (!geometry) {
    const lng = Number(row.longitude ?? row.lng ?? row.lon);
    const lat = Number(row.latitude ?? row.lat);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      geometry = { type: "Point", coordinates: [lng, lat] };
    }
  }
  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k !== foundKey && !k.startsWith("@odata.")) properties[k] = v;
  }
  const rawId = idField ? row[idField] : (row.id ?? row.ID ?? row.Id);
  return {
    type: "Feature",
    ...(rawId !== undefined && rawId !== null ? { id: String(rawId) } : {}),
    geometry,
    properties: properties as P,
  };
}

function buildODataPath(collectionName: string, options: ODataQueryOptions): string {
  const cleanName = collectionName.trim();
  if (!cleanName) throw new HonuaValidationError("collectionName must be a non-empty string");
  const params = new URLSearchParams();
  if (options.filter) {
    params.set("$filter", typeof options.filter === "string" ? options.filter : compileODataFilter(options.filter));
  }
  if (options.select?.length) params.set("$select", options.select.join(","));
  if (options.orderBy) params.set("$orderby", options.orderBy);
  if (options.top !== undefined) params.set("$top", String(options.top));
  if (options.skip !== undefined) params.set("$skip", String(options.skip));
  if (options.count) params.set("$count", "true");
  const basePath = trimTrailingSlashes(options.basePath ?? "/odata");
  const qs = params.toString();
  return `${basePath}/${encodeURIComponent(cleanName)}${qs ? `?${qs}` : ""}`;
}

/** Query an OData v4 spatial collection (`$filter`, `$select`, `$top`, `$skip`, `$count`) and return GeoJSON. */
export async function queryODataCollection<P extends Record<string, unknown> = Record<string, unknown>>(
  clientOrUrl: ODataClientInput,
  collectionName: string,
  options: ODataQueryOptions = {},
): Promise<ODataQueryResult<P>> {
  const path = buildODataPath(collectionName, options);
  const raw = await sendClientJson<Record<string, unknown>>(clientOrUrl, path, {
    method: "GET",
    headers: options.headers,
    signal: options.signal,
  });

  const rows = Array.isArray(raw.value) ? (raw.value as Record<string, unknown>[]) : [];
  const features = rows.map((row) => rowToFeature<P>(row, options.geometryField, options.idField));
  const count = typeof raw["@odata.count"] === "number" ? raw["@odata.count"] : undefined;
  const nextLink = typeof raw["@odata.nextLink"] === "string" ? raw["@odata.nextLink"] : undefined;

  return {
    type: "FeatureCollection",
    features,
    ...(count !== undefined ? { count } : {}),
    ...(nextLink ? { nextLink } : {}),
    raw,
  };
}
