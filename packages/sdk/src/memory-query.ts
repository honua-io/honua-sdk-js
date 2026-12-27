import type { Feature, Geometry } from "geojson";
import { compareCells } from "./cell-value.js";
import { CRS84, requireRowsCrs } from "./crs.js";
import { HonuaCapabilityNotSupportedError } from "./errors.js";
import {
  computeFeaturesBBox,
  computeGeometryBBox,
  evaluateFilter,
  geometryIntersects,
  geometryWithin,
  getProperty,
} from "./filter.js";
import { requireAreaInRowUnits } from "./query/area-units.js";
import { boxComparisonFor } from "./query/degrees.js";
import { requirePageBounds } from "./query/page-bounds.js";
import { type TimedRows, timeAsFilter } from "./time-filter.js";
import type { HonuaQuery, HonuaSource, QueryFeature } from "./types.js";
import { compileWherePredicate } from "./where-clause.js";

type Row<P> = Feature<Geometry | null, P>;
type Props = Record<string, unknown>;

/** What a row has to satisfy, one condition for each part of the query. */
function conditionsOf({ where, filter, bbox, intersects, within, contains }: HonuaQuery, crs?: string | null) {
  const conditions: ((row: Row<Props>) => boolean)[] = [];
  if (where?.trim()) conditions.push(compileWherePredicate(where));
  if (filter) conditions.push((row) => evaluateFilter(row, filter));
  if (bbox) {
    const boxesMeet = boxComparisonFor(crs);
    conditions.push(({ geometry }) => {
      const box = computeGeometryBBox(geometry);
      return box !== null && boxesMeet(box, bbox);
    });
  }
  if (intersects) conditions.push(({ geometry }) => geometryIntersects(geometry, intersects));
  if (within) conditions.push(({ geometry }) => geometryWithin(geometry, within));
  if (contains) conditions.push(({ geometry }) => geometryWithin(contains, geometry));
  return conditions;
}

/** Rows without a value come last, or first in descending order. */
function compareRows(a: Row<Props>, b: Row<Props>, orderBy: NonNullable<HonuaQuery["orderBy"]>): number {
  for (const { field, dir } of orderBy) {
    const [left, right] = [getProperty(a, field), getProperty(b, field)];
    const order = Number(left == null) - Number(right == null) || compareCells(left, right);
    if (order) return dir === "desc" ? -order : order;
  }
  return 0;
}

const projectRow = <P extends Props>(row: Row<P>, { fields, includeGeometry }: HonuaQuery): Row<P> => ({
  ...row,
  geometry: includeGeometry === false ? null : row.geometry,
  properties: fields
    ? (Object.fromEntries(
        fields.map((name) => [
          name,
          row.properties && Object.hasOwn(row.properties, name) ? row.properties[name] : undefined,
        ]),
      ) as P)
    : row.properties,
});

/** Answer a query from features that were all read. Without a coordinate system they can be in degrees. */
export function applyQueryInMemory<P extends Props>(
  features: readonly Row<P>[],
  query: HonuaQuery = {},
  crs?: string | null,
): { readonly features: Row<P>[]; readonly truncated: boolean; readonly nextOffset?: number } {
  requirePageBounds(query);
  const { orderBy, offset = 0, limit } = query;
  const conditions = conditionsOf(query, crs);
  const matching = features.filter((row) => conditions.every((matches) => matches(row)));
  if (orderBy?.length) matching.sort((a, b) => compareRows(a, b, orderBy));

  const rest = offset > 0 ? matching.slice(offset) : matching;
  const page = (limit === undefined ? rest : rest.slice(0, limit)).map((row) => projectRow(row, query));
  return limit !== undefined && rest.length > limit
    ? { features: page, truncated: true, nextOffset: offset + limit }
    : { features: page, truncated: false };
}

interface HeldRows<P extends Props> extends Omit<TimedRows, "rows"> {
  readonly rows: readonly QueryFeature<P>[];
  /** The system that the rows came with. Without one they are in longitude and latitude. */
  readonly crs?: string;
}

/** Answer a query from every row of a source, its time included, in the coordinate system of those rows. */
export function answerInMemory<P extends Props>(source: HeldRows<P>, query: HonuaQuery) {
  const { rows, crs = CRS84 } = source;
  requireRowsCrs(query, source, crs);
  requireAreaInRowUnits(query, source, { crs, locate: () => computeFeaturesBBox(rows) });
  return { ...applyQueryInMemory(rows, timeAsFilter(query, source), crs), crs };
}

/** Whether nothing in the query leaves a row out, apart from its page. */
export const matchesEveryRow = (query: HonuaQuery): boolean =>
  !query.where?.trim() &&
  !query.filter &&
  !query.time &&
  !query.bbox &&
  !query.intersects &&
  !query.within &&
  !query.contains;

/** Refuse a query for a part of what a source holds, where only the area of the whole is known. */
export function requireWhole(query: HonuaQuery, { protocol, id }: Pick<HonuaSource, "protocol" | "id">): void {
  if (!matchesEveryRow(query)) throw new HonuaCapabilityNotSupportedError("the extent of a part", protocol, id);
}
