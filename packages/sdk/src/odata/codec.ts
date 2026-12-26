import type { Feature, Geometry } from "geojson";
import { HonuaValidationError } from "../errors.js";
import type { FilterExpr } from "../types.js";

/** A property of the entity, or a path to one, such as `Address/City`, `$it/Name` or `Items/$count`. */
const PROPERTY_PATH =
  /^(?:\$it\/)?[\p{L}\p{Nl}_][\p{L}\p{N}\p{M}\p{Pc}\p{Cf}]*(?:[/.][\p{L}\p{Nl}_][\p{L}\p{N}\p{M}\p{Pc}\p{Cf}]*)*(?:\/\$count)?$/u;

function requireProperty(name: string): string {
  if (!PROPERTY_PATH.test(name)) throw new HonuaValidationError(`Invalid OData property name: "${name}"`);
  return name;
}

function odataLiteral(value: string | number | boolean | null): string {
  if (value === null) return "null";
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new HonuaValidationError("Non-finite numeric literal in OData filter");
  }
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
  if ("field" in expr) requireProperty(expr.field);
  switch (expr.op) {
    case "eq":
    case "neq":
      return `${expr.field} ${expr.op === "eq" ? "eq" : "ne"} ${odataLiteral(expr.value)}`;
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const map = { gt: "gt", gte: "ge", lt: "lt", lte: "le" } as const;
      if (expr.per) requireProperty(expr.per);
      const comparison = `${expr.field} ${map[expr.op]} ${odataLiteral(expr.value)}`;
      return expr.per ? `(${expr.per} gt 0 and ${comparison} mul ${expr.per})` : comparison;
    }
    case "like":
      return compileODataLike(expr.field, expr.value);
    case "containsText":
      return `contains(tolower(${expr.field}),tolower(${odataLiteral(expr.value)}))`;
    case "in":
      return expr.values.length ? `${expr.field} in (${expr.values.map(odataLiteral).join(",")})` : "1 eq 0";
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
      if (!expr.exprs.length) return expr.op === "and" ? "1 eq 1" : "1 eq 0";
      return `(${expr.exprs.map(compileODataFilter).join(` ${expr.op} `)})`;
  }
}

function isGeoJsonGeometry(value: unknown): value is Geometry {
  if (!value || typeof value !== "object" || !("type" in value)) return false;
  if (value.type === "GeometryCollection") {
    return "geometries" in value && Array.isArray(value.geometries) && value.geometries.every(isGeoJsonGeometry);
  }
  return typeof value.type === "string" && "coordinates" in value;
}

function odataCoordinate(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function rowToFeature<P extends Record<string, unknown>>(
  row: Record<string, unknown>,
  geomField?: string,
  idField?: string,
): Feature<Geometry | null, P> {
  let geometry: Geometry | null = null;
  let foundKey: string | null = null;
  const candidates = geomField ? [geomField] : ["Geometry", "geometry", "geom", "location", "shape"];
  for (const key of candidates) {
    if (row[key] === null || isGeoJsonGeometry(row[key])) {
      geometry = row[key];
      foundKey = key;
      break;
    }
  }
  if (!foundKey && !geomField) {
    const lng = odataCoordinate(row.longitude ?? row.lng ?? row.lon);
    const lat = odataCoordinate(row.latitude ?? row.lat);
    if (lng !== undefined && lat !== undefined) {
      geometry = { type: "Point", coordinates: [lng, lat] };
    }
  }
  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k !== foundKey && !k.includes("@odata.")) properties[k] = v;
  }
  const objectId = row.ObjectId ?? row.objectId ?? row.OBJECTID;
  const compositeId = row.LayerId != null && objectId != null ? `${row.LayerId}:${objectId}` : objectId;
  const rawId = idField ? row[idField] : (compositeId ?? row.id ?? row.ID ?? row.Id);
  return {
    type: "Feature",
    ...(rawId !== undefined && rawId !== null ? { id: typeof rawId === "number" ? rawId : String(rawId) } : {}),
    geometry,
    properties: properties as P,
  };
}
