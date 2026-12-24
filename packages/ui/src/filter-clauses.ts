import { type FilterExpr, type SourceField, evaluateFilter } from "@honua/sdk";
import { filterFeaturesBySearch } from "@honua/sdk/cartography";
import { geometryIntersects } from "@honua/sdk/geometry";
import type { QueryFeature } from "@honua/sdk/query";
import type { Geometry } from "geojson";
import { combineFilterExprs } from "./context-aggregation.js";
import type { FilterClause } from "./types.js";

export interface CombinedClauses {
  readonly clauses: Record<string, FilterClause>;
  readonly filter: FilterExpr | null;
  readonly geometries: Geometry[];
}

/** Combine the clauses of all owners, except the one that asks for what it would leave. */
export function combineClauses(byOwner: ReadonlyMap<string, FilterClause>, excludeOwnerId?: string): CombinedClauses {
  const others = [...byOwner].filter(([ownerId]) => ownerId !== excludeOwnerId).map(([, clause]) => clause);
  const exprs = others.map(({ expr }) => expr).filter((expr) => expr.op !== "and" || expr.exprs.length > 0);
  return {
    clauses: Object.fromEntries(byOwner),
    filter: combineFilterExprs(exprs),
    geometries: others.flatMap(({ geometry }) => geometry ?? []),
  };
}

export function selectFeatures(
  features: readonly QueryFeature[],
  { filter, geometries }: CombinedClauses,
  search: { readonly text: string; readonly fields: readonly SourceField[] },
): readonly QueryFeature[] {
  const isInside = ({ geometry }: QueryFeature) =>
    Boolean(geometry) && geometries.every((area) => geometryIntersects(geometry, area));
  const matching = filter ? features.filter((feature) => evaluateFilter(feature, filter)) : features;
  return filterFeaturesBySearch(geometries.length ? matching.filter(isInside) : matching, search.text, search.fields);
}
