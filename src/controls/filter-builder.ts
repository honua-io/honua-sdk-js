import { compileQueryFilterToCql2Text } from "../contract/query-filter.js";
import type { QueryFilterContext, QueryFilterExpression } from "../contract/query-filter.js";
import type { Query } from "../contract/types.js";
import { geometryToWkt } from "../core/odata.js";
import type { FilterClause, FilterRegistry } from "../filter-registry/index.js";
import type { Cql2JsonExpression } from "../query-planner/semantic-types.js";
import { compileFilterBuilderCql2Json } from "./filter-builder-cql2-json.js";
import {
  type HonuaFilterBuilderField,
  type HonuaFilterBuilderRow,
  assertFilterBuilderInstant,
  compileFilterBuilderRow,
  findFilterBuilderField,
} from "./filter-builder-rows.js";

export {
  FILTER_BUILDER_MAX_LIST_VALUES,
  filterBuilderOperatorsFor,
  type HonuaFilterBuilderChoice,
  type HonuaFilterBuilderField,
  type HonuaFilterBuilderFieldType,
  type HonuaFilterBuilderOperator,
  type HonuaFilterBuilderRow,
} from "./filter-builder-rows.js";

export interface HonuaFilterBuilderTime {
  readonly field: string;
  readonly start: string;
  readonly end: string;
}

export interface HonuaFilterBuilderDraft {
  readonly fields: readonly HonuaFilterBuilderField[];
  readonly rows: readonly HonuaFilterBuilderRow[];
  readonly sourceId: string;
  readonly ownerId: string;
  readonly extent?: readonly [number, number, number, number];
  readonly time?: HonuaFilterBuilderTime;
  readonly context?: QueryFilterContext;
}

export interface HonuaFilterBuilderProjection {
  readonly query: Query;
  readonly cql2: string;
  /** The same filter as CQL2 JSON; absent when the draft has no filter. */
  readonly cql2Json?: Cql2JsonExpression;
  readonly clauses: readonly FilterClause[];
}

const REGISTRY_OPERATORS = {
  eq: "=",
  ne: "!=",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
  between: "between",
  in: "in",
  like: "like",
  "is-null": "is-null",
  "is-not-null": "is-not-null",
} as const;
export const FILTER_BUILDER_MAX_ROWS = 32;

/** Compile a bounded, schema-checked builder draft without mutating shared state. */
export function compileFilterBuilder(draft: HonuaFilterBuilderDraft): HonuaFilterBuilderProjection {
  if (!draft.ownerId || !draft.sourceId || draft.rows.length > FILTER_BUILDER_MAX_ROWS)
    throw new Error(`Choose a source and at most ${FILTER_BUILDER_MAX_ROWS} filter rows.`);
  const nodes: QueryFilterExpression[] = [];
  const clauses: FilterClause[] = [];
  const add = (node: QueryFilterExpression, clause: Partial<FilterClause>): void => {
    nodes.push(node);
    clauses.push({
      ...clause,
      id: `filter-builder:${draft.ownerId}:${clauses.length}`,
      owner: { kind: "control", id: draft.ownerId },
      sourceScope: [draft.sourceId],
    });
  };
  for (const row of draft.rows) {
    const { node, value } = compileFilterBuilderRow(row, draft.fields);
    add(node, {
      field: row.field,
      operator: REGISTRY_OPERATORS[row.operator],
      value,
      ...(findFilterBuilderField(row.field, draft.fields).type === "datetime"
        ? { fieldType: "datetime" as const }
        : {}),
    });
  }
  if (draft.extent) {
    const spatial = compileExtent(draft.extent);
    add({ kind: "spatial", operator: "intersects", geometry: spatial }, { spatialScope: { filter: spatial } });
  }
  if (draft.time) {
    const node = compileTime(draft.time, draft.fields);
    add(node, {
      field: draft.time.field,
      fieldType: "datetime",
      operator: "between",
      value: [draft.time.start, draft.time.end],
    });
  }
  const filter: QueryFilterExpression | undefined =
    nodes.length > 1 ? { kind: "boolean", operator: "and", args: nodes } : nodes[0];
  const context = {
    protocol: "ogc-api",
    fieldTypes: Object.fromEntries(draft.fields.map((field) => [field.name, field.type])),
    ...draft.context,
    sourceId: draft.sourceId,
  };
  if (!filter) return { query: {}, cql2: "", clauses };
  return {
    query: { filter },
    cql2: compileQueryFilterToCql2Text(filter, context, geometryToWkt),
    cql2Json: compileFilterBuilderCql2Json(filter, context),
    clauses,
  };
}

/** Replace only this builder owner's clauses after the entire draft validates. */
export function applyFilterBuilder(
  registry: FilterRegistry,
  draft: HonuaFilterBuilderDraft,
): HonuaFilterBuilderProjection {
  const projection = compileFilterBuilder(draft);
  const others = registry.snapshot.clauses.filter(
    (clause) => clause.owner.kind !== "control" || clause.owner.id !== draft.ownerId,
  );
  registry.replace({ version: 1, clauses: [...others, ...projection.clauses] });
  return projection;
}

function compileTime(time: HonuaFilterBuilderTime, fields: readonly HonuaFilterBuilderField[]): QueryFilterExpression {
  if (findFilterBuilderField(time.field, fields).type !== "datetime")
    throw new Error("Choose a date field for the time range.");
  assertFilterBuilderInstant(time.start);
  assertFilterBuilderInstant(time.end);
  if (Date.parse(time.start) > Date.parse(time.end)) throw new Error("Start time must precede end time.");
  return {
    kind: "range",
    operator: "between",
    operand: { kind: "property", name: time.field },
    lower: { kind: "literal", value: time.start },
    upper: { kind: "literal", value: time.end },
  };
}

function compileExtent(extent: readonly [number, number, number, number]) {
  const [xmin, ymin, xmax, ymax] = extent;
  if (
    extent.length !== 4 ||
    !extent.every(Number.isFinite) ||
    xmin < -180 ||
    xmax > 180 ||
    ymin < -90 ||
    ymax > 90 ||
    xmin > xmax ||
    ymin > ymax
  )
    throw new Error("Enter a valid WGS84 extent: west, south, east, north.");
  return {
    geometry: { xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } },
    geometryType: "esriGeometryEnvelope" as const,
    spatialRel: "esriSpatialRelIntersects" as const,
  };
}
