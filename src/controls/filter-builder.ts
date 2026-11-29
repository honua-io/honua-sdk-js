import { compileQueryFilterToCql2Text } from "../contract/query-filter.js";
import type { QueryFilterContext, QueryFilterExpression } from "../contract/query-filter.js";
import type { Query } from "../contract/types.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import { geometryToWkt } from "../core/odata.js";
import type { SpatialFilter } from "../core/spatial-filter.js";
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
import {
  type HonuaFilterBuilderReferences,
  type HonuaFilterBuilderSpatialRow,
  compileFilterBuilderSpatialRow,
  filterBuilderSupportsSpatial,
} from "./filter-builder-spatial.js";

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

/** How attribute and spatial rows combine; the extent and time range always narrow the result. */
export type HonuaFilterBuilderMatch = "all" | "any";

export interface HonuaFilterBuilderDraft {
  readonly fields: readonly HonuaFilterBuilderField[];
  readonly rows: readonly HonuaFilterBuilderRow[];
  readonly spatialRows?: readonly HonuaFilterBuilderSpatialRow[];
  /** @default "all" */
  readonly match?: HonuaFilterBuilderMatch;
  /** Geometries spatial rows can use: a sketch, the current map view, the current selection. */
  readonly references?: HonuaFilterBuilderReferences;
  /** The server's advertised conformance classes; when set, spatial rows it cannot evaluate are refused. */
  readonly conformsTo?: readonly string[];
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
/** The capability a registry refusal names when the draft needs more than ANDed clauses and one area. */
export const REGISTRY_EXPRESSION_CAPABILITY = "filter-registry.expression";

const SPATIAL_RELATIONS = {
  intersects: "esriSpatialRelIntersects",
  within: "esriSpatialRelWithin",
} as const satisfies Partial<Record<HonuaFilterBuilderSpatialRow["operator"], SpatialFilter["spatialRel"]>>;

interface CompiledDraftPart {
  readonly node: QueryFilterExpression;
  readonly clause: Partial<FilterClause>;
}

/** Attribute and spatial rows share the row limit. */
export function filterBuilderHasRoomForRow(draft: HonuaFilterBuilderDraft): boolean {
  return draft.rows.length + (draft.spatialRows?.length ?? 0) < FILTER_BUILDER_MAX_ROWS;
}

/** Compile a bounded, schema-checked builder draft without mutating shared state. */
export function compileFilterBuilder(draft: HonuaFilterBuilderDraft): HonuaFilterBuilderProjection {
  const spatialRows = draft.spatialRows ?? [];
  if (!draft.ownerId || !draft.sourceId || draft.rows.length + spatialRows.length > FILTER_BUILDER_MAX_ROWS)
    throw new Error(`Choose a source and at most ${FILTER_BUILDER_MAX_ROWS} filter rows.`);
  const context = {
    protocol: "ogc-api",
    fieldTypes: Object.fromEntries(draft.fields.map((field) => [field.name, field.type])),
    ...draft.context,
    sourceId: draft.sourceId,
  };
  const matched = [
    ...draft.rows.map((row) => compileAttributePart(row, draft.fields)),
    ...spatialRows.map((row) => compileSpatialPart(row, draft, context.protocol)),
  ];
  const parts = [...matched, ...compileScopeParts(draft)];
  const clauses = parts.map(({ clause }, index) => ({
    ...clause,
    id: `filter-builder:${draft.ownerId}:${index}`,
    owner: { kind: "control" as const, id: draft.ownerId },
    sourceScope: [draft.sourceId],
  }));
  const scopeNodes = parts.slice(matched.length).map(({ node }) => node);
  const filter = combine([...matchedGroup(matched, draft.match), ...scopeNodes], "and");
  if (!filter) return { query: {}, cql2: "", clauses };
  return {
    query: { filter },
    cql2: compileQueryFilterToCql2Text(filter, context, geometryToWkt),
    cql2Json: compileFilterBuilderCql2Json(filter, context),
    clauses,
  };
}

/** Match-all rows join the top-level AND; match-any rows form one OR group inside it. */
function matchedGroup(
  matched: readonly CompiledDraftPart[],
  match: HonuaFilterBuilderMatch | undefined,
): readonly QueryFilterExpression[] {
  const nodes = matched.map(({ node }) => node);
  if (match !== "any" || nodes.length < 2) return nodes;
  return [{ kind: "boolean", operator: "or", args: nodes }];
}

function combine(nodes: readonly QueryFilterExpression[], operator: "and" | "or"): QueryFilterExpression | undefined {
  return nodes.length > 1 ? { kind: "boolean", operator, args: nodes } : nodes[0];
}

function compileAttributePart(
  row: HonuaFilterBuilderRow,
  fields: readonly HonuaFilterBuilderField[],
): CompiledDraftPart {
  const { node, value } = compileFilterBuilderRow(row, fields);
  const isDatetime = findFilterBuilderField(row.field, fields).type === "datetime";
  return {
    node,
    clause: {
      field: row.field,
      operator: REGISTRY_OPERATORS[row.operator],
      value,
      ...(isDatetime ? { fieldType: "datetime" as const } : {}),
    },
  };
}

function compileSpatialPart(
  row: HonuaFilterBuilderSpatialRow,
  draft: HonuaFilterBuilderDraft,
  protocol: string,
): CompiledDraftPart {
  const node = compileFilterBuilderSpatialRow(row, {
    references: draft.references,
    conformsTo: draft.conformsTo,
    protocol,
  });
  const spatialRel = row.operator === "within-distance" ? undefined : SPATIAL_RELATIONS[row.operator];
  const filter = { ...node.geometry, ...(spatialRel ? { spatialRel } : {}) };
  return { node, clause: { spatialScope: { filter } } };
}

function compileScopeParts(draft: HonuaFilterBuilderDraft): readonly CompiledDraftPart[] {
  const parts: CompiledDraftPart[] = [];
  if (draft.extent) {
    const spatial = compileExtent(draft.extent);
    if (draft.conformsTo && !filterBuilderSupportsSpatial(draft.conformsTo, "intersects", spatial.geometryType))
      throw new HonuaCapabilityNotSupportedError("filter.spatial.extent", draft.context?.protocol ?? "ogc-api");
    parts.push({
      node: { kind: "spatial", operator: "intersects", geometry: spatial },
      clause: { spatialScope: { filter: spatial } },
    });
  }
  if (draft.time) {
    parts.push({
      node: compileTime(draft.time, draft.fields),
      clause: {
        field: draft.time.field,
        fieldType: "datetime",
        operator: "between",
        value: [draft.time.start, draft.time.end],
      },
    });
  }
  return parts;
}

/**
 * The shared registry ANDs its clauses and applies one area per source, so a draft that matches any row,
 * measures a distance or combines several areas is refused there instead of being narrowed silently.
 */
function assertRegistryExpressible(draft: HonuaFilterBuilderDraft): void {
  const spatialRows = draft.spatialRows ?? [];
  const matchedRows = draft.rows.length + spatialRows.length;
  const areas = spatialRows.length + (draft.extent ? 1 : 0);
  const measuresDistance = spatialRows.some((row) => row.operator === "within-distance");
  if ((draft.match === "any" && matchedRows > 1) || areas > 1 || measuresDistance)
    throw new HonuaCapabilityNotSupportedError(REGISTRY_EXPRESSION_CAPABILITY, "filter-registry", draft.sourceId);
}

/** Replace only this builder owner's clauses after the entire draft validates. */
export function applyFilterBuilder(
  registry: FilterRegistry,
  draft: HonuaFilterBuilderDraft,
): HonuaFilterBuilderProjection {
  const projection = compileFilterBuilder(draft);
  assertRegistryExpressible(draft);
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
