import type { BBox, Feature, Geometry, Position } from "geojson";
import { reachesOver180, sidesMeet, turnGeometry } from "./bbox-geometry.js";
import { compareCells, isSameValue } from "./cell-value.js";
import { type Answer, joinAnswers, opposite } from "./sql-answer.js";
import type { FilterExpr, FilterValue } from "./types.js";

const SAFE_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

export const filter = {
  eq(field: string, value: FilterValue): FilterExpr {
    return { op: "eq", field, value };
  },
  /** Rows without a value are not selected, as in a database. Add `isNull` with `or` to have them too. */
  neq(field: string, value: FilterValue): FilterExpr {
    return { op: "neq", field, value };
  },
  gt(field: string, value: number | string, per?: string): FilterExpr {
    return { op: "gt", field, value, ...(per && { per }) };
  },
  gte(field: string, value: number | string, per?: string): FilterExpr {
    return { op: "gte", field, value, ...(per && { per }) };
  },
  lt(field: string, value: number | string, per?: string): FilterExpr {
    return { op: "lt", field, value, ...(per && { per }) };
  },
  lte(field: string, value: number | string, per?: string): FilterExpr {
    return { op: "lte", field, value, ...(per && { per }) };
  },
  in(field: string, values: readonly FilterValue[]): FilterExpr {
    return { op: "in", field, values };
  },
  /** Match a pattern where `%` stands for any text and `_` for one character. Upper and lower case differ. */
  like(field: string, pattern: string): FilterExpr {
    return { op: "like", field, value: pattern };
  },
  /**
   * Match a value that has this text anywhere in it, in upper or lower case. No character is a wildcard. An OGC API
   * needs the `CASEI` function of CQL2 for it, and one without it refuses the query.
   */
  containsText(field: string, text: string): FilterExpr {
    return { op: "containsText", field, value: text };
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

/** Whether a filter for a server can name a field. */
export const isFilterName = (field: string): boolean => SAFE_FIELD_RE.test(field);

function quoteField(field: string, dialect: "sql" | "cql2"): string {
  if (!isFilterName(field)) {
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

export const COMPARISON_SIGNS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

/** Both sides are folded by the server, so that the exact text matches whatever its rules for letters are. */
function compileContainsText(field: string, text: string, dialect: "sql" | "cql2"): string {
  const column = quoteField(field, dialect);
  if (dialect === "cql2") return `CASEI(${column}) LIKE CASEI(${sqlLiteral(`%${text.replace(/[\\%_]/g, "\\$&")}%`)})`;
  return /[\\%_]/.test(text)
    ? `POSITION(LOWER(${sqlLiteral(text)}) IN LOWER(${column})) > 0`
    : `LOWER(${column}) LIKE LOWER(${sqlLiteral(`%${text}%`)})`;
}

function joinConditions({ op, exprs }: Extract<FilterExpr, { op: "and" | "or" }>, dialect: "sql" | "cql2"): string {
  if (exprs.length === 0) return op === "and" ? "1 = 1" : "1 = 0";
  return `(${exprs.map((one) => compileFilter(one, dialect)).join(op === "and" ? " AND " : " OR ")})`;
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
    case "gte":
    case "lt":
    case "lte": {
      const comparison = `${quoteField(expr.field, dialect)} ${COMPARISON_SIGNS[expr.op]} ${sqlLiteral(expr.value)}`;
      if (!expr.per) return comparison;
      const divisor = quoteField(expr.per, dialect);
      return `(${divisor} > 0 AND ${comparison} * ${divisor})`;
    }
    case "like":
      return `${quoteField(expr.field, dialect)} LIKE ${sqlLiteral(expr.value)}`;
    case "containsText":
      return compileContainsText(expr.field, expr.value, dialect);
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
    case "or":
      return joinConditions(expr, dialect);
    case "not":
      return `(NOT (${compileFilter(expr.expr, dialect)}))`;
  }
}

/** SQL LIKE, which tells upper from lower case as servers do. */
export function matchLike(s: string, p: string): boolean {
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

export function getProperty(feature: Feature<Geometry | null> | Record<string, unknown>, field: string): unknown {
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

const isTextOrNumber = (value: unknown): boolean => typeof value === "string" || typeof value === "number";
const isText = (value: unknown): boolean => isTextOrNumber(value) || typeof value === "boolean";
/** A server that stores a truth value as a number compares it as one. */
const isSameCell = (value: unknown, wanted: unknown): boolean =>
  isSameValue(typeof value === "boolean" && typeof wanted === "number" ? Number(value) : value, wanted);
const writtenText = (value: unknown): string => (typeof value === "object" ? JSON.stringify(value) : String(value));

/** Order a value and a bound. The text of a number has an order with a number. */
function filterOrder(value: unknown, bound: unknown): number {
  const order = compareCells(value, bound);
  if (!Number.isNaN(order) || !isTextOrNumber(value) || !isTextOrNumber(bound)) return order;
  return compareCells(Number(value), Number(bound));
}

type FilterRow = Feature<Geometry | null> | Record<string, unknown>;

type FieldCondition = Exclude<FilterExpr, { op: "and" | "or" | "not" }>;

function answerCondition(value: unknown, condition: FieldCondition): Answer {
  const isMissing = value === null || value === undefined;
  if (condition.op === "isNull") return isMissing;
  if (condition.op === "isNotNull") return !isMissing;
  if (condition.op === "in" && condition.values.length === 0) return false;
  if (condition.op === "eq" && condition.value === null) return isMissing;
  if (condition.op === "neq" && condition.value === null) return !isMissing;
  if (isMissing || ("value" in condition && condition.value === null)) return null;
  switch (condition.op) {
    case "eq":
      return isSameCell(value, condition.value);
    case "neq":
      return !isSameCell(value, condition.value);
    case "gt":
      return filterOrder(value, condition.value) > 0;
    case "gte":
      return filterOrder(value, condition.value) >= 0;
    case "lt":
      return filterOrder(value, condition.value) < 0;
    case "lte":
      return filterOrder(value, condition.value) <= 0;
    case "in": {
      const { values } = condition;
      return values.some((one) => one !== null && isSameCell(value, one)) || (values.includes(null) ? null : false);
    }
    case "like":
      return isText(value) && matchLike(String(value), String(condition.value ?? ""));
    case "containsText":
      return writtenText(value).toLowerCase().includes(condition.value.toLowerCase());
    case "between":
      return filterOrder(value, condition.min) >= 0 && filterOrder(value, condition.max) <= 0;
  }
}

function answerRatio(value: unknown, divisor: unknown, condition: FieldCondition): Answer {
  if (divisor === null || divisor === undefined) return null;
  if (!(Number(divisor) > 0)) return false;
  return answerCondition(value == null ? null : Number(value) / Number(divisor), condition);
}

function answerFilter(row: FilterRow, expr: FilterExpr): Answer {
  if ("exprs" in expr) return joinAnswers(expr.op, expr.exprs, (one) => answerFilter(row, one));
  if (expr.op === "not") return opposite(answerFilter(row, expr.expr));
  const value = getProperty(row, expr.field);
  return "per" in expr && expr.per
    ? answerRatio(value, getProperty(row, expr.per), expr)
    : answerCondition(value, expr);
}

/** Whether a filter selects a row. As in a database, no comparison and no opposite of one selects a missing value. */
export const evaluateFilter = (feature: FilterRow, expr: FilterExpr): boolean => answerFilter(feature, expr) === true;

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

/** Whether two segments share a place, their ends included. */
export function segmentsIntersect(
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
  if (!ba || !bb || !sidesMeet(ba, bb)) return false;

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

type MaybeGeometry = Geometry | null | undefined;

/** Compare two shapes, and once around the world to each side when one of them reaches over 180° of longitude. */
const onGlobe =
  (compare: (a: Geometry, b: Geometry) => boolean) =>
  (a: MaybeGeometry, b: MaybeGeometry): boolean => {
    if (!a || !b) return false;
    if (compare(a, b)) return true;
    const reachesOver = [a, b].some((shape) => {
      const box = computeGeometryBBox(shape);
      return box !== null && reachesOver180(box);
    });
    return reachesOver && [-360, 360].some((turn) => compare(turnGeometry(a, turn), b));
  };

export const geometryIntersects = onGlobe(intersectsFlat);
export const geometryWithin = onGlobe(isWithinFlat);

function intersectsFlat(a: Geometry, b: Geometry): boolean {
  const ba = computeGeometryBBox(a);
  const bb = computeGeometryBBox(b);
  if (!ba || !bb || !sidesMeet(ba, bb)) return false;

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

function isWithinFlat(inner: Geometry, outer: Geometry): boolean {
  const bi = computeGeometryBBox(inner);
  const bo = computeGeometryBBox(outer);
  if (!bi || !bo || !bboxContains(bo, bi)) return false;

  const atomsInner = flattenAtomicGeometries(inner);
  const atomsOuter = flattenAtomicGeometries(outer);
  if (atomsInner.length === 0 || atomsOuter.length === 0) return false;
  return atomsInner.every((ga) => atomsOuter.some((gb) => atomicGeometryWithin(ga, gb)));
}
