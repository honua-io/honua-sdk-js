import type { Geometry } from "geojson";
import { bboxToGeometry } from "./bbox-geometry.js";
import { requestedEpsg } from "./crs.js";
import { HonuaCapabilityNotSupportedError } from "./errors.js";
import { compileFilter } from "./filter.js";
import { operationUrl } from "./http.js";
import { compileODataFilter } from "./odata/codec.js";
import type { HonuaQuery, SourceField, SourceProtocol } from "./types.js";
import { toWkt } from "./wkt.js";

export function buildWhereClause(query: HonuaQuery, dialect: "sql" | "cql2" | "odata"): string | undefined {
  const parts: string[] = [];
  const rawWhere = query.where?.trim();
  if (rawWhere) parts.push(`(${rawWhere})`);
  if (query.filter)
    parts.push(dialect === "odata" ? compileODataFilter(query.filter) : compileFilter(query.filter, dialect));
  return parts.length ? parts.join(dialect === "odata" ? " and " : " AND ") : undefined;
}

const toEpochMs = (v: string | Date): string => {
  const ms = v instanceof Date ? +v : /^-?\d+$/.test(v) ? +v : Date.parse(v);
  return Number.isFinite(ms) ? String(ms) : String(v);
};

export interface QueryContext {
  readonly protocol: SourceProtocol;
  readonly base: string;
  readonly id: string;
  readonly wfsTypeName: string;
  readonly isStatic: boolean;
  readonly isNextPage?: boolean;
  readonly geometryProperty?: string;
  /** Conformance classes that an OGC API server declares, read once. */
  readonly conformance: () => Promise<readonly string[]>;
}

function requireSupportedQuery(query: HonuaQuery, { protocol, id }: QueryContext): void {
  const reject = (option: string): never => {
    throw new HonuaCapabilityNotSupportedError(option, protocol, id);
  };
  if (protocol === "geoservices") {
    if ([query.intersects, query.within, query.contains, query.bbox].filter(Boolean).length > 1)
      reject("multiple spatial predicates");
    return;
  }
  if (query.within) reject("within");
  if (query.contains) reject("contains");
  if (protocol === "odata" || protocol === "wfs") {
    if (query.intersects && protocol === "wfs") reject("intersects");
    if (query.time) reject("time");
  } else if (query.orderBy?.length) reject("orderBy");
}

/** OData writes shapes as geography literals, in longitude and latitude. */
function odataConditions(query: HonuaQuery, geometryProperty = "Geometry"): string | undefined {
  const shapes = [query.intersects, query.bbox && bboxToGeometry(query.bbox)].filter((shape) => !!shape);
  const spatial = shapes.map((shape) => `geo.intersects(${geometryProperty},geography'SRID=4326;${toWkt(shape)}')`);
  return [buildWhereClause(query, "odata"), ...spatial].filter(Boolean).join(" and ") || undefined;
}

type SetParam = (key: string, value: string, tag?: string) => void;

function setFilters(query: HonuaQuery, { protocol, geometryProperty }: QueryContext, set: SetParam): void {
  const gs = protocol === "geoservices";
  const where =
    protocol === "odata"
      ? odataConditions(query, geometryProperty)
      : buildWhereClause(query, protocol === "wfs" ? "cql2" : "sql");
  const fields = query.fields?.join(",");
  const [wKey, fKey, lKey, oKey] =
    protocol === "odata"
      ? ["$filter", "$select", "$top", "$skip"]
      : protocol === "wfs"
        ? ["cql_filter", "propertyName", "count", "startIndex"]
        : gs
          ? ["where", "outFields", "resultRecordCount", "resultOffset"]
          : ["where", "fields", "limit", "offset"];
  if (where) set(wKey, where, "filter");
  else if (gs) set(wKey, "1=1");
  if (fields) set(fKey, fields, "fields");
  else if (gs) set(fKey, "*");
  if (query.limit !== undefined) set(lKey, String(query.limit), "limit");
  if (query.offset !== undefined) set(oKey, String(query.offset), "offset");
  // Without a coordinate system a WFS reads the box in the axis order of the layer.
  if (protocol === "wfs" && query.bbox) set("bbox", [...query.bbox, "urn:ogc:def:crs:OGC:1.3:CRS84"].join(","), "bbox");
}

function setOrder(query: HonuaQuery, protocol: SourceProtocol, set: SetParam): void {
  if (!query.orderBy?.length) return;
  const key = protocol === "odata" ? "$orderby" : protocol === "wfs" ? "sortBy" : "orderByFields";
  const order = query.orderBy.map(({ field, dir = "asc" }) => {
    const direction = protocol === "odata" ? dir : (protocol === "wfs" ? dir[0] : dir).toUpperCase();
    return `${field} ${direction}`;
  });
  set(key, order.join(","), "orderBy");
}

function setWfs(query: HonuaQuery, typeName: string, set: SetParam): void {
  set("service", "WFS");
  set("version", "2.0.0");
  set("request", "GetFeature");
  set("typeNames", typeName);
  set("outputFormat", "application/json");
  set("srsName", `EPSG:${requestedEpsg(query)}`, query.crs !== undefined ? "crs" : undefined);
}

function setGeoServicesSpatial(query: HonuaQuery, id: string, set: SetParam): void {
  const code = requestedEpsg(query);
  set("outSR", String(code), query.crs !== undefined ? "crs" : undefined);
  // GeoJSON replies stay in longitude and latitude, whatever outSR asks for.
  if (code !== 4326) set("f", "json");
  const shape = query.intersects ?? query.within ?? query.contains;
  if (!shape && !query.bbox) return;
  const [xmin, ymin, xmax, ymax] = query.bbox ?? [];
  const [gt, geom] = shape ? toGsGeom(shape, id) : (["esriGeometryEnvelope", { xmin, ymin, xmax, ymax }] as const);
  const tag = query.within ? "within" : query.contains ? "contains" : shape ? "intersects" : "bbox";
  set("geometry", JSON.stringify(geom), tag);
  set("geometryType", gt);
  set("inSR", "4326");
  // GeoServices evaluates the relation from the filter geometry to each feature.
  const relation = query.within ? "Contains" : query.contains ? "Within" : "Intersects";
  set("spatialRel", `esriSpatialRel${relation}`);
}

function setGeoJson(query: HonuaQuery, { protocol, id }: QueryContext, set: SetParam): void {
  const gs = protocol === "geoservices";
  set("f", "geojson");
  if (query.includeGeometry === false) set(gs ? "returnGeometry" : "includeGeometry", "false");
  if (query.time) {
    set(
      gs ? "time" : "datetime",
      query.time.map((v) => (gs ? toEpochMs(v) : v instanceof Date ? v.toISOString() : v)).join(gs ? "," : "/"),
      "time",
    );
  }
  if (gs) {
    setGeoServicesSpatial(query, id, set);
    return;
  }
  if (query.crs !== undefined) set("crs", String(query.crs), "crs");
  if (query.intersects) set("intersects", JSON.stringify(query.intersects), "intersects");
}

export function buildQueryUrl(
  query: HonuaQuery,
  context: QueryContext,
): { readonly url: string; readonly pushdown: string[] } {
  const { protocol, base, wfsTypeName, isStatic } = context;
  if (isStatic) return { url: base, pushdown: [] };
  requireSupportedQuery(query, context);
  const suffix = protocol === "honua" || protocol === "geoservices" ? "query" : "";
  const parsed = operationUrl(base, suffix);
  const pushdown: string[] = [];
  const set: SetParam = (k, v, tag) => {
    parsed.searchParams.set(k, v);
    if (tag) pushdown.push(tag);
  };
  setFilters(query, context, set);
  setOrder(query, protocol, set);
  if (protocol === "wfs") {
    parsed.searchParams.delete("typeName");
    setWfs(query, wfsTypeName, set);
  } else if (protocol !== "odata") {
    setGeoJson(query, context, set);
  }
  return { url: parsed.toString(), pushdown };
}

const WGS84_SR = { wkid: 4326 } as const;

export function toGsGeom(g: Geometry, id: string): [string, Record<string, unknown>] {
  const t = g.type;
  let suffix: string = t;
  let body: Record<string, unknown>;
  if (t === "Point") {
    const [x, y, z] = g.coordinates;
    body = z !== undefined ? { x, y, z } : { x, y };
  } else if (t === "MultiPoint") {
    suffix = "Multipoint";
    body = { points: g.coordinates };
  } else if (t === "LineString" || t === "MultiLineString") {
    suffix = "Polyline";
    body = { paths: t === "LineString" ? [g.coordinates] : g.coordinates };
  } else if (t === "Polygon" || t === "MultiPolygon") {
    suffix = "Polygon";
    body = { rings: t === "Polygon" ? g.coordinates : g.coordinates.flat(1) };
  } else {
    throw new HonuaCapabilityNotSupportedError(`geometry "${t}"`, "geoservices", id);
  }
  return [`esriGeometry${suffix}`, { ...body, spatialReference: WGS84_SR }];
}

export function mapFieldType(raw?: string): SourceField["type"] {
  if (raw) {
    if (/^(number|boolean|date|string)$/.test(raw)) return raw as SourceField["type"];
    if (raw.startsWith("esriFieldType")) {
      const s = raw.slice(13);
      if (/^(OID|(Small)?Integer|Single|Double)$/.test(s)) return "number";
      if (/^(String|GUID|GlobalID)$/.test(s)) return "string";
      if (s === "Date") return "date";
    }
  }
  return "unknown";
}
