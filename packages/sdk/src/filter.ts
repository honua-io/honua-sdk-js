import type { BBox, Feature, Geometry, Position } from "geojson";
import { HonuaValidationError } from "./errors.js";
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
  /** Match a pattern where `%` stands for any text and `_` for one character. Upper and lower case differ. */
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

/** SQL LIKE, which tells upper from lower case as servers do. */
function matchLike(s: string, p: string): boolean {
  let si = 0;
  let pi = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === "_" || p[pi] === s[si])) {
      si += 1;
      pi += 1;
    } else if (pi < p.length && p[pi] === "%") {
      starIdx = pi;
      matchIdx = si;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      si = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === "%") pi += 1;
  return pi === p.length;
}

function getProperty(feature: Feature<Geometry | null> | Record<string, unknown>, field: string): unknown {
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

export function evaluateFilter(feature: Feature<Geometry | null> | Record<string, unknown>, expr: FilterExpr): boolean {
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
        matchLike(String(v), String(expr.value ?? ""))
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

export function hasGeometry<P>(feature: Feature<Geometry | null, P>): feature is Feature<Geometry, P> {
  return feature.geometry != null;
}

export function computeFeaturesBBox(features: readonly Feature<Geometry | null>[]): BBox | null {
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

function segmentsProperlyCross(
  a1: readonly number[],
  a2: readonly number[],
  b1: readonly number[],
  b2: readonly number[],
): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  return (
    ((o1 > 1e-12 && o2 < -1e-12) || (o1 < -1e-12 && o2 > 1e-12)) &&
    ((o3 > 1e-12 && o4 < -1e-12) || (o3 < -1e-12 && o4 > 1e-12))
  );
}

function pointInOrOnPolygon(point: readonly number[], rings: readonly (readonly (readonly number[])[])[]): boolean {
  if (rings.length === 0) return false;
  if (pointOnLine(point, rings[0])) return true;
  if (!pointInRing(point, rings[0])) return false;
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(point, rings[i]) && !pointOnLine(point, rings[i])) return false;
  }
  return true;
}

function pointStrictlyInPolygon(point: readonly number[], rings: readonly (readonly (readonly number[])[])[]): boolean {
  if (!pointInPolygon(point, rings)) return false;
  for (const ring of rings) {
    if (pointOnLine(point, ring)) return false;
  }
  return true;
}

function lineWithinPolygon(
  line: readonly (readonly number[])[],
  rings: readonly (readonly (readonly number[])[])[],
): boolean {
  if (line.length === 0) return false;
  for (const pt of line) {
    if (!pointInOrOnPolygon(pt, rings)) return false;
  }
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    const mid: readonly [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!pointInOrOnPolygon(mid, rings)) return false;
    for (const ring of rings) {
      for (let j = 0; j + 1 < ring.length; j += 1) {
        if (segmentsProperlyCross(a, b, ring[j], ring[j + 1])) return false;
      }
    }
  }
  return true;
}

function polygonWithinPolygon(
  inner: readonly (readonly (readonly number[])[])[],
  outer: readonly (readonly (readonly number[])[])[],
): boolean {
  if (inner.length === 0 || outer.length === 0) return false;
  if (!lineWithinPolygon(inner[0], outer)) return false;
  for (let h = 1; h < outer.length; h += 1) {
    const hole = outer[h];
    for (let i = 0; i < hole.length; i += 1) {
      if (pointStrictlyInPolygon(hole[i], inner)) return false;
      if (i + 1 < hole.length) {
        const mid: readonly [number, number] = [(hole[i][0] + hole[i + 1][0]) / 2, (hole[i][1] + hole[i + 1][1]) / 2];
        if (pointStrictlyInPolygon(mid, inner)) return false;
      }
    }
  }
  return true;
}

function bboxContains(outer: BBox, inner: BBox): boolean {
  return (
    inner[0] >= outer[0] - 1e-12 &&
    inner[1] >= outer[1] - 1e-12 &&
    inner[2] <= outer[2] + 1e-12 &&
    inner[3] <= outer[3] + 1e-12
  );
}

function atomicGeometryWithin(inner: Geometry, outer: Geometry): boolean {
  const bi = computeGeometryBBox(inner);
  const bo = computeGeometryBBox(outer);
  if (!bi || !bo || !bboxContains(bo, bi)) return false;

  if (inner.type === "Point" && outer.type === "Point") {
    return (
      Math.abs(inner.coordinates[0] - outer.coordinates[0]) <= 1e-12 &&
      Math.abs(inner.coordinates[1] - outer.coordinates[1]) <= 1e-12
    );
  }
  if (inner.type === "Point" && outer.type === "LineString") {
    return pointOnLine(inner.coordinates, outer.coordinates);
  }
  if (inner.type === "Point" && outer.type === "Polygon") {
    return pointInOrOnPolygon(inner.coordinates, outer.coordinates);
  }
  if (inner.type === "LineString" && outer.type === "Point") {
    return inner.coordinates.every(
      (p) => Math.abs(p[0] - outer.coordinates[0]) <= 1e-12 && Math.abs(p[1] - outer.coordinates[1]) <= 1e-12,
    );
  }
  if (inner.type === "LineString" && outer.type === "LineString") {
    if (inner.coordinates.length === 0) return false;
    for (let i = 0; i < inner.coordinates.length; i += 1) {
      if (!pointOnLine(inner.coordinates[i], outer.coordinates)) return false;
      if (i + 1 < inner.coordinates.length) {
        const mid: readonly [number, number] = [
          (inner.coordinates[i][0] + inner.coordinates[i + 1][0]) / 2,
          (inner.coordinates[i][1] + inner.coordinates[i + 1][1]) / 2,
        ];
        if (!pointOnLine(mid, outer.coordinates)) return false;
      }
    }
    return true;
  }
  if (inner.type === "LineString" && outer.type === "Polygon") {
    return lineWithinPolygon(inner.coordinates, outer.coordinates);
  }
  if (inner.type === "Polygon" && outer.type === "Polygon") {
    return polygonWithinPolygon(inner.coordinates, outer.coordinates);
  }
  return false;
}

export function geometryWithin(inner: Geometry | null | undefined, outer: Geometry | null | undefined): boolean {
  if (!inner || !outer) return false;
  const bi = computeGeometryBBox(inner);
  const bo = computeGeometryBBox(outer);
  if (!bi || !bo || !bboxContains(bo, bi)) return false;

  const atomsInner = flattenAtomicGeometries(inner);
  const atomsOuter = flattenAtomicGeometries(outer);
  if (atomsInner.length === 0 || atomsOuter.length === 0) return false;
  return atomsInner.every((ga) => atomsOuter.some((gb) => atomicGeometryWithin(ga, gb)));
}

type WhereToken =
  | { readonly kind: "op"; readonly value: string }
  | { readonly kind: "punct"; readonly value: "(" | ")" | "," }
  | { readonly kind: "kw"; readonly value: string }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "literal"; readonly value: string | number | boolean | null };

const WHERE_KEYWORDS = new Set(["AND", "OR", "NOT", "IS", "NULL", "IN", "BETWEEN", "LIKE", "ILIKE", "TRUE", "FALSE"]);

function tokenizeWhere(clause: string): WhereToken[] {
  const tokens: WhereToken[] = [];
  let i = 0;
  while (i < clause.length) {
    const ch = clause[i];
    if (ch <= " ") {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === ",") {
      tokens.push({ kind: "punct", value: ch });
      i += 1;
      continue;
    }
    const two = clause.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>" || two === "!=") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if (ch === "=" || ch === "<" || ch === ">") {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "'") {
      let str = "";
      i += 1;
      let closed = false;
      while (i < clause.length) {
        if (clause[i] === "'") {
          if (clause[i + 1] === "'") {
            str += "'";
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          str += clause[i];
          i += 1;
        }
      }
      if (!closed) throw new HonuaValidationError(`Unterminated string literal in where clause: ${clause}`);
      tokens.push({ kind: "literal", value: str });
      continue;
    }
    if (ch === '"') {
      let ident = "";
      i += 1;
      let closed = false;
      while (i < clause.length) {
        if (clause[i] === '"') {
          if (clause[i + 1] === '"') {
            ident += '"';
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          ident += clause[i];
          i += 1;
        }
      }
      if (!closed || !ident) throw new HonuaValidationError(`Invalid quoted identifier in where clause: ${clause}`);
      tokens.push({ kind: "ident", value: ident });
      continue;
    }
    if (
      (ch >= "0" && ch <= "9") ||
      (ch === "-" && i + 1 < clause.length && clause[i + 1] >= "0" && clause[i + 1] <= "9")
    ) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < clause.length && clause[i] >= "0" && clause[i] <= "9") i += 1;
      if (clause[i] === ".") {
        i += 1;
        while (i < clause.length && clause[i] >= "0" && clause[i] <= "9") i += 1;
      }
      const num = Number(clause.slice(start, i));
      if (!Number.isFinite(num)) throw new HonuaValidationError(`Invalid numeric literal in where clause: ${clause}`);
      tokens.push({ kind: "literal", value: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < clause.length && /[A-Za-z0-9_.-]/.test(clause[i])) i += 1;
      const word = clause.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        tokens.push({ kind: "literal", value: upper === "TRUE" });
      } else if (upper === "NULL") {
        tokens.push({ kind: "literal", value: null });
      } else if (WHERE_KEYWORDS.has(upper)) {
        tokens.push({ kind: "kw", value: upper });
      } else {
        tokens.push({ kind: "ident", value: word });
      }
      continue;
    }
    throw new HonuaValidationError(`Unsupported SQL where clause syntax near "${clause.slice(i, i + 12)}"`);
  }
  return tokens;
}

type WherePredicate = (feature: Feature<Geometry | null> | Record<string, unknown>) => boolean;
type WhereOperand = (feature: Feature<Geometry | null> | Record<string, unknown>) => unknown;

function compileWherePredicate(clause: string): WherePredicate {
  const tokens = tokenizeWhere(clause);
  if (tokens.length === 0) return () => true;
  let pos = 0;
  function fail(reason: string): never {
    throw new HonuaValidationError(`Invalid SQL where clause (${reason}): ${clause}`);
  }

  const peek = (): WhereToken | undefined => tokens[pos];
  const consume = (): WhereToken => {
    const tok = tokens[pos];
    pos += 1;
    return tok;
  };
  const matchKw = (kw: string): boolean => {
    const tok = peek();
    if (tok?.kind === "kw" && tok.value === kw) {
      pos += 1;
      return true;
    }
    return false;
  };

  function parseOperand(): { readonly eval: WhereOperand; readonly literalBool?: boolean } {
    const tok = peek();
    if (!tok) fail("unexpected end");
    if (tok.kind === "literal") {
      consume();
      const val = tok.value;
      return { eval: () => val, ...(typeof val === "boolean" ? { literalBool: val } : {}) };
    }
    if (tok.kind === "ident") {
      consume();
      const field = tok.value;
      return { eval: (f) => getProperty(f, field) };
    }
    fail("unsupported expression");
  }

  function parseOr(): WherePredicate {
    let left = parseAnd();
    while (matchKw("OR")) {
      const right = parseAnd();
      const prev = left;
      left = (f) => prev(f) || right(f);
    }
    return left;
  }

  function parseAnd(): WherePredicate {
    let left = parseNot();
    while (matchKw("AND")) {
      const right = parseNot();
      const prev = left;
      left = (f) => prev(f) && right(f);
    }
    return left;
  }

  function parseNot(): WherePredicate {
    if (matchKw("NOT")) {
      const inner = parseNot();
      return (f) => !inner(f);
    }
    return parsePrimary();
  }

  function parsePrimary(): WherePredicate {
    const tok = peek();
    if (tok?.kind === "punct" && tok.value === "(") {
      consume();
      const inner = parseOr();
      const close = peek();
      if (close?.kind !== "punct" || close.value !== ")") fail('expected ")"');
      consume();
      return inner;
    }

    const lhs = parseOperand();

    if (matchKw("IS")) {
      const negated = matchKw("NOT");
      const next = peek();
      if (next?.kind !== "literal" || next.value !== null) fail("expected NULL");
      consume();
      return (f) => {
        const v = lhs.eval(f);
        const isNil = v === null || v === undefined;
        return negated ? !isNil : isNil;
      };
    }

    const negated = matchKw("NOT");
    if (matchKw("IN")) {
      const open = peek();
      if (open?.kind !== "punct" || open.value !== "(") fail('expected "("');
      consume();
      const items: WhereOperand[] = [];
      if (peek()?.kind !== "punct" || (peek() as { value: string }).value !== ")") {
        do {
          items.push(parseOperand().eval);
        } while (peek()?.kind === "punct" && (peek() as { value: string }).value === "," && Boolean(consume()));
      }
      const close = peek();
      if (close?.kind !== "punct" || close.value !== ")") fail('expected ")"');
      consume();
      return (f) => {
        const v = lhs.eval(f);
        const matched = items.some((item) => item(f) === v);
        return negated ? !matched : matched;
      };
    }

    if (matchKw("BETWEEN")) {
      const low = parseOperand().eval;
      if (!matchKw("AND")) fail("expected AND");
      const high = parseOperand().eval;
      return (f) => {
        const v = lhs.eval(f);
        const lo = low(f);
        const hi = high(f);
        const matched =
          (typeof v === "number" && typeof lo === "number" && typeof hi === "number" && v >= lo && v <= hi) ||
          (typeof v === "string" && typeof lo === "string" && typeof hi === "string" && v >= lo && v <= hi);
        return negated ? !matched : matched;
      };
    }

    const ignoresCase = matchKw("ILIKE");
    if (ignoresCase || matchKw("LIKE")) {
      const comparable = (text: string) => (ignoresCase ? text.toLowerCase() : text);
      const pat = parseOperand().eval;
      return (f) => {
        const v = lhs.eval(f);
        const p = pat(f);
        const matched =
          (typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
          typeof p === "string" &&
          matchLike(comparable(String(v)), comparable(p));
        return negated ? !matched : matched;
      };
    }

    if (negated) fail("unexpected NOT");

    const opTok = peek();
    if (opTok?.kind === "op") {
      consume();
      const rhs = parseOperand().eval;
      const op = opTok.value;
      return (f) => {
        const lv = lhs.eval(f);
        const rv = rhs(f);
        if (lv === null || lv === undefined || rv === null || rv === undefined) return false;
        if (op === "=") return lv === rv;
        if (op === "<>" || op === "!=") return lv !== rv;
        if ((typeof lv === "number" && typeof rv === "number") || (typeof lv === "string" && typeof rv === "string")) {
          if (op === "<") return lv < rv;
          if (op === "<=") return lv <= rv;
          if (op === ">") return lv > rv;
          if (op === ">=") return lv >= rv;
        }
        return false;
      };
    }

    if (lhs.literalBool !== undefined) {
      const b = lhs.literalBool;
      return () => b;
    }

    fail("unsupported predicate");
  }

  const predicate = parseOr();
  if (pos < tokens.length) fail("trailing tokens");
  return predicate;
}

export function applyQueryInMemory<P extends Record<string, unknown>>(
  features: readonly Feature<Geometry | null, P>[],
  query: HonuaQuery = {},
): { readonly features: Feature<Geometry | null, P>[]; readonly truncated: boolean; readonly nextOffset?: number } {
  let list = features.slice();

  if (query.where && query.where.trim().length > 0) {
    const predicate = compileWherePredicate(query.where);
    list = list.filter((f) => predicate(f));
  }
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
    list = list.filter((f) => geometryWithin(f.geometry, container));
  }
  if (query.contains) {
    const inner = query.contains;
    list = list.filter((f) => geometryWithin(inner, f.geometry));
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
      geometry: query.includeGeometry === false ? null : feature.geometry,
      properties: props,
    };
  });

  return {
    features: projected,
    truncated,
    ...(truncated && limit !== undefined ? { nextOffset: offset + limit } : {}),
  };
}
