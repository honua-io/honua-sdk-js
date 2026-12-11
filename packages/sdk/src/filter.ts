import type { BBox, Feature, Geometry, Position } from "geojson";
import type { FilterExpr, FilterValue, HonuaQuery } from "./types.js";

const SAFE_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

export const filter = {
  eq(field: string, value: FilterValue): FilterExpr {
    return { op: "eq", field, value };
  },
  neq(field: string, value: FilterValue): FilterExpr {
    return { op: "neq", field, value };
  },
  gt(field: string, value: number | string): FilterExpr {
    return { op: "gt", field, value };
  },
  gte(field: string, value: number | string): FilterExpr {
    return { op: "gte", field, value };
  },
  lt(field: string, value: number | string): FilterExpr {
    return { op: "lt", field, value };
  },
  lte(field: string, value: number | string): FilterExpr {
    return { op: "lte", field, value };
  },
  in(field: string, values: readonly FilterValue[]): FilterExpr {
    return { op: "in", field, values };
  },
  like(field: string, pattern: string): FilterExpr {
    return { op: "like", field, value: pattern };
  },
  between(field: string, min: number | string, max: number | string): FilterExpr {
    return { op: "between", field, min, max };
  },
  isNull(field: string): FilterExpr {
    return { op: "isNull", field };
  },
  isNotNull(field: string): FilterExpr {
    return { op: "isNotNull", field };
  },
  and(...exprs: readonly FilterExpr[]): FilterExpr {
    const flat = exprs.flatMap((e) => (e.op === "and" ? e.exprs : [e]));
    return { op: "and", exprs: flat };
  },
  or(...exprs: readonly FilterExpr[]): FilterExpr {
    const flat = exprs.flatMap((e) => (e.op === "or" ? e.exprs : [e]));
    return { op: "or", exprs: flat };
  },
  not(expr: FilterExpr): FilterExpr {
    return { op: "not", expr };
  },
} as const;

function quoteField(field: string, dialect: "sql" | "cql2"): string {
  if (!SAFE_FIELD_RE.test(field)) {
    throw new Error(`Invalid filter field name: "${field}"`);
  }
  return dialect === "sql" ? `"${field}"` : field;
}

function sqlLiteral(value: FilterValue): string {
  if (value === null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite numeric literal in filter");
    return String(value);
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return `'${value.replaceAll("'", "''")}'`;
}

export function compileFilter(expr: FilterExpr, dialect: "sql" | "cql2" = "sql"): string {
  switch (expr.op) {
    case "eq":
      return expr.value === null
        ? `${quoteField(expr.field, dialect)} IS NULL`
        : `${quoteField(expr.field, dialect)} = ${sqlLiteral(expr.value)}`;
    case "neq":
      return expr.value === null
        ? `${quoteField(expr.field, dialect)} IS NOT NULL`
        : `${quoteField(expr.field, dialect)} <> ${sqlLiteral(expr.value)}`;
    case "gt":
      return `${quoteField(expr.field, dialect)} > ${sqlLiteral(expr.value)}`;
    case "gte":
      return `${quoteField(expr.field, dialect)} >= ${sqlLiteral(expr.value)}`;
    case "lt":
      return `${quoteField(expr.field, dialect)} < ${sqlLiteral(expr.value)}`;
    case "lte":
      return `${quoteField(expr.field, dialect)} <= ${sqlLiteral(expr.value)}`;
    case "like":
      return `${quoteField(expr.field, dialect)} LIKE ${sqlLiteral(expr.value)}`;
    case "in":
      if (expr.values.length === 0) return "1 = 0";
      return `${quoteField(expr.field, dialect)} IN (${expr.values.map(sqlLiteral).join(", ")})`;
    case "between":
      return `${quoteField(expr.field, dialect)} BETWEEN ${sqlLiteral(expr.min)} AND ${sqlLiteral(expr.max)}`;
    case "isNull":
      return `${quoteField(expr.field, dialect)} IS NULL`;
    case "isNotNull":
      return `${quoteField(expr.field, dialect)} IS NOT NULL`;
    case "and":
      if (expr.exprs.length === 0) return "1 = 1";
      return `(${expr.exprs.map((e) => compileFilter(e, dialect)).join(" AND ")})`;
    case "or":
      if (expr.exprs.length === 0) return "1 = 0";
      return `(${expr.exprs.map((e) => compileFilter(e, dialect)).join(" OR ")})`;
    case "not":
      return `(NOT (${compileFilter(expr.expr, dialect)}))`;
  }
}

function likeToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("%", ".*")
    .replaceAll("_", ".");
  return new RegExp(`^${escaped}$`, "i");
}

function getProperty(feature: Feature | Record<string, unknown>, field: string): unknown {
  const props =
    "type" in feature && feature.type === "Feature" && "properties" in feature
      ? ((feature.properties as Record<string, unknown> | null) ?? {})
      : (feature as Record<string, unknown>);
  if (Object.hasOwn(props, field)) return props[field];
  if (field.includes(".")) {
    let cur: unknown = props;
    for (const part of field.split(".")) {
      if (cur && typeof cur === "object" && Object.hasOwn(cur, part)) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return undefined;
      }
    }
    return cur;
  }
  return undefined;
}

export function evaluateFilter(feature: Feature | Record<string, unknown>, expr: FilterExpr): boolean {
  switch (expr.op) {
    case "eq":
      return getProperty(feature, expr.field) === expr.value;
    case "neq":
      return getProperty(feature, expr.field) !== expr.value;
    case "gt": {
      const v = getProperty(feature, expr.field);
      return (typeof v === "number" || typeof v === "string") && v > (expr.value as number | string);
    }
    case "gte": {
      const v = getProperty(feature, expr.field);
      return (typeof v === "number" || typeof v === "string") && v >= (expr.value as number | string);
    }
    case "lt": {
      const v = getProperty(feature, expr.field);
      return (typeof v === "number" || typeof v === "string") && v < (expr.value as number | string);
    }
    case "lte": {
      const v = getProperty(feature, expr.field);
      return (typeof v === "number" || typeof v === "string") && v <= (expr.value as number | string);
    }
    case "in":
      return expr.values.includes(getProperty(feature, expr.field) as FilterValue);
    case "like": {
      const v = getProperty(feature, expr.field);
      return (
        (typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
        likeToRegExp(String(expr.value ?? "")).test(String(v))
      );
    }
    case "between": {
      const v = getProperty(feature, expr.field);
      return (typeof v === "number" || typeof v === "string") && v >= expr.min && v <= expr.max;
    }
    case "isNull": {
      const v = getProperty(feature, expr.field);
      return v === null || v === undefined;
    }
    case "isNotNull": {
      const v = getProperty(feature, expr.field);
      return v !== null && v !== undefined;
    }
    case "and":
      return expr.exprs.every((child) => evaluateFilter(feature, child));
    case "or":
      return expr.exprs.some((child) => evaluateFilter(feature, child));
    case "not":
      return !evaluateFilter(feature, expr.expr);
  }
}

export function visitPositions(geometry: Geometry, fn: (pos: Position) => void): void {
  switch (geometry.type) {
    case "Point":
      fn(geometry.coordinates);
      break;
    case "MultiPoint":
    case "LineString":
      for (const p of geometry.coordinates) fn(p);
      break;
    case "MultiLineString":
    case "Polygon":
      for (const ring of geometry.coordinates) {
        for (const p of ring) fn(p);
      }
      break;
    case "MultiPolygon":
      for (const poly of geometry.coordinates) {
        for (const ring of poly) {
          for (const p of ring) fn(p);
        }
      }
      break;
    case "GeometryCollection":
      for (const child of geometry.geometries) visitPositions(child, fn);
      break;
  }
}

export function computeGeometryBBox(geometry: Geometry | null | undefined): BBox | null {
  if (!geometry) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let seen = false;
  visitPositions(geometry, (pos) => {
    const x = pos[0];
    const y = pos[1];
    if (typeof x !== "number" || typeof y !== "number") return;
    seen = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  });
  return seen ? [minX, minY, maxX, maxY] : null;
}

export function computeFeaturesBBox(features: readonly Feature[]): BBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let seen = false;
  for (const f of features) {
    const b = computeGeometryBBox(f.geometry);
    if (!b) continue;
    seen = true;
    if (b[0] < minX) minX = b[0];
    if (b[1] < minY) minY = b[1];
    if (b[2] > maxX) maxX = b[2];
    if (b[3] > maxY) maxY = b[3];
  }
  return seen ? [minX, minY, maxX, maxY] : null;
}

export function bboxesIntersect(a: BBox, b: BBox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function pointInRing(point: readonly number[], ring: readonly (readonly number[])[]): boolean {
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(point: readonly number[], rings: readonly (readonly (readonly number[])[])[]): boolean {
  if (rings.length === 0 || !pointInRing(point, rings[0])) return false;
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(point, rings[i])) return false;
  }
  return true;
}

export function representativePoint(geometry: Geometry): Position | null {
  if (geometry.type === "Point") return geometry.coordinates;
  const b = computeGeometryBBox(geometry);
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
}

function orient2d(a: readonly number[], b: readonly number[], c: readonly number[]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(p: readonly number[], a: readonly number[], b: readonly number[]): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - 1e-12 &&
    p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-12 &&
    p[1] <= Math.max(a[1], b[1]) + 1e-12
  );
}

function segmentsIntersect(
  a1: readonly number[],
  a2: readonly number[],
  b1: readonly number[],
  b2: readonly number[],
): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  if ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) {
    if ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0)) return true;
  }
  if (Math.abs(o1) <= 1e-12 && onSegment(b1, a1, a2)) return true;
  if (Math.abs(o2) <= 1e-12 && onSegment(b2, a1, a2)) return true;
  if (Math.abs(o3) <= 1e-12 && onSegment(a1, b1, b2)) return true;
  if (Math.abs(o4) <= 1e-12 && onSegment(a2, b1, b2)) return true;
  return false;
}

function lineIntersectsLine(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): boolean {
  for (let i = 0; i + 1 < a.length; i += 1) {
    for (let j = 0; j + 1 < b.length; j += 1) {
      if (segmentsIntersect(a[i], a[i + 1], b[j], b[j + 1])) return true;
    }
  }
  return false;
}

function lineIntersectsPolygon(
  line: readonly (readonly number[])[],
  rings: readonly (readonly (readonly number[])[])[],
): boolean {
  for (const pt of line) {
    if (pointInPolygon(pt, rings)) return true;
  }
  for (const ring of rings) {
    if (lineIntersectsLine(line, ring)) return true;
  }
  return false;
}

function polygonIntersectsPolygon(
  polyA: readonly (readonly (readonly number[])[])[],
  polyB: readonly (readonly (readonly number[])[])[],
): boolean {
  if (polyA.length === 0 || polyB.length === 0) return false;
  for (const pt of polyA[0]) {
    if (pointInPolygon(pt, polyB)) return true;
  }
  for (const pt of polyB[0]) {
    if (pointInPolygon(pt, polyA)) return true;
  }
  for (const ringA of polyA) {
    for (const ringB of polyB) {
      if (lineIntersectsLine(ringA, ringB)) return true;
    }
  }
  return false;
}

function pointOnLine(point: readonly number[], line: readonly (readonly number[])[]): boolean {
  for (let i = 0; i + 1 < line.length; i += 1) {
    if (Math.abs(orient2d(line[i], line[i + 1], point)) <= 1e-10 && onSegment(point, line[i], line[i + 1])) {
      return true;
    }
  }
  return false;
}

function flattenAtomicGeometries(geometry: Geometry): Geometry[] {
  switch (geometry.type) {
    case "GeometryCollection":
      return geometry.geometries.flatMap(flattenAtomicGeometries);
    case "MultiPoint":
      return geometry.coordinates.map((coordinates) => ({ type: "Point", coordinates }));
    case "MultiLineString":
      return geometry.coordinates.map((coordinates) => ({ type: "LineString", coordinates }));
    case "MultiPolygon":
      return geometry.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }));
    default:
      return [geometry];
  }
}

function atomicGeometryIntersects(a: Geometry, b: Geometry): boolean {
  const ba = computeGeometryBBox(a);
  const bb = computeGeometryBBox(b);
  if (!ba || !bb || !bboxesIntersect(ba, bb)) return false;

  if (a.type === "Point" && b.type === "Point") {
    return a.coordinates[0] === b.coordinates[0] && a.coordinates[1] === b.coordinates[1];
  }
  if (a.type === "Point" && b.type === "LineString") return pointOnLine(a.coordinates, b.coordinates);
  if (b.type === "Point" && a.type === "LineString") return pointOnLine(b.coordinates, a.coordinates);
  if (a.type === "Point" && b.type === "Polygon") return pointInPolygon(a.coordinates, b.coordinates);
  if (b.type === "Point" && a.type === "Polygon") return pointInPolygon(b.coordinates, a.coordinates);
  if (a.type === "LineString" && b.type === "LineString") return lineIntersectsLine(a.coordinates, b.coordinates);
  if (a.type === "LineString" && b.type === "Polygon") return lineIntersectsPolygon(a.coordinates, b.coordinates);
  if (b.type === "LineString" && a.type === "Polygon") return lineIntersectsPolygon(b.coordinates, a.coordinates);
  if (a.type === "Polygon" && b.type === "Polygon") return polygonIntersectsPolygon(a.coordinates, b.coordinates);
  return true;
}

export function geometryIntersects(a: Geometry | null | undefined, b: Geometry | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = computeGeometryBBox(a);
  const bb = computeGeometryBBox(b);
  if (!ba || !bb || !bboxesIntersect(ba, bb)) return false;

  const atomsA = flattenAtomicGeometries(a);
  const atomsB = flattenAtomicGeometries(b);
  for (const ga of atomsA) {
    for (const gb of atomsB) {
      if (atomicGeometryIntersects(ga, gb)) return true;
    }
  }
  return false;
}

export function applyQueryInMemory<P extends Record<string, unknown>>(
  features: readonly Feature<Geometry, P>[],
  query: HonuaQuery = {},
): { readonly features: Feature<Geometry, P>[]; readonly truncated: boolean; readonly nextOffset?: number } {
  let list = features.slice();

  if (query.filter) {
    list = list.filter((f) => evaluateFilter(f, query.filter!));
  }
  if (query.bbox) {
    const qb = query.bbox;
    list = list.filter((f) => {
      const fb = computeGeometryBBox(f.geometry);
      return fb !== null && bboxesIntersect(fb, qb);
    });
  }
  if (query.intersects) {
    const target = query.intersects;
    list = list.filter((f) => geometryIntersects(f.geometry, target));
  }
  if (query.within) {
    const container = query.within;
    list = list.filter((f) => geometryIntersects(f.geometry, container));
  }
  if (query.contains) {
    const inner = query.contains;
    list = list.filter((f) => geometryIntersects(inner, f.geometry));
  }
  if (query.orderBy && query.orderBy.length > 0) {
    const order = query.orderBy;
    list.sort((a, b) => {
      for (const spec of order) {
        const av = getProperty(a, spec.field);
        const bv = getProperty(b, spec.field);
        if (av === bv) continue;
        const dir = spec.dir === "desc" ? -1 : 1;
        if (av === undefined || av === null) return 1 * dir;
        if (bv === undefined || bv === null) return -1 * dir;
        return av < bv ? -1 * dir : 1 * dir;
      }
      return 0;
    });
  }

  const offset = query.offset ?? 0;
  const sliced = offset > 0 ? list.slice(offset) : list;
  const limit = query.limit;
  const truncated = limit !== undefined && sliced.length > limit;
  const page = limit !== undefined ? sliced.slice(0, limit) : sliced;

  const projected = page.map((feature) => {
    const props = query.fields
      ? (Object.fromEntries(query.fields.map((k) => [k, feature.properties?.[k]])) as P)
      : feature.properties;
    return {
      ...feature,
      geometry: query.includeGeometry === false ? (null as unknown as Geometry) : feature.geometry,
      properties: props,
    };
  });

  return {
    features: projected,
    truncated,
    ...(truncated && limit !== undefined ? { nextOffset: offset + limit } : {}),
  };
}
