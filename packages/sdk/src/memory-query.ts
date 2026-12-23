import type { Feature, Geometry } from "geojson";
import { compareCells } from "./cell-value.js";
import {
  bboxesIntersect,
  computeGeometryBBox,
  evaluateFilter,
  geometryIntersects,
  geometryWithin,
  getProperty,
} from "./filter.js";
import type { HonuaQuery } from "./types.js";
import { compileWherePredicate } from "./where-clause.js";

/** Answer a query from features that were all read. */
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
        const dir = spec.dir === "desc" ? -1 : 1;
        const order = Number(av == null) - Number(bv == null) || compareCells(av, bv);
        if (order) return order * dir;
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
