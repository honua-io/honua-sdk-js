import type {
  QueryFilterContext,
  QueryFilterExpression,
  QueryFilterGeometryOperand,
  QueryFilterLiteralNode,
  QueryFilterRangeNode,
  QueryFilterSpatialNode,
} from "../contract/query-filter.js";
import type { JsonValue } from "../contract/schema.js";
import { geoServicesGeometryToGeoJSON } from "../core/geoservices-geojson.js";
import type { Cql2JsonExpression } from "../query-planner/semantic-types.js";
import {
  FILTER_BUILDER_GEOMETRY_SOURCES,
  type HonuaFilterBuilderDistanceUnit,
  type HonuaFilterBuilderReferences,
  type HonuaFilterBuilderSpatialOperator,
  type HonuaFilterBuilderSpatialRow,
  filterBuilderDistanceInUnit,
} from "./filter-builder-spatial.js";

const COMPARISON_OPERATORS = { eq: "=", ne: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=" } as const;
const SPATIAL_OPERATORS: Partial<Record<QueryFilterSpatialNode["operator"], string>> = {
  intersects: "s_intersects",
  within: "s_within",
  "within-distance": "s_dwithin",
};
/** `YYYY-MM-DDTHH:MM:SS`, the part of an ISO instant before its fraction and zone. */
const ISO_SECONDS_LENGTH = 19;

/** Builder filters reach CQL2 JSON only through constructs CQL2 JSON 1.0 expresses exactly. */
export function compileFilterBuilderCql2Json(
  filter: QueryFilterExpression,
  context: QueryFilterContext,
): Cql2JsonExpression {
  switch (filter.kind) {
    case "comparison":
      return {
        op: COMPARISON_OPERATORS[filter.operator],
        args: [property(filter.left.name), literal(filter.right, filter.left.name, context)],
      };
    case "list":
      return {
        op: "in",
        args: [
          property(filter.operand.name),
          filter.values.map((value) => literal(value, filter.operand.name, context)),
        ],
      };
    case "range":
      return range(filter, context);
    case "null": {
      const isNull = { op: "isNull", args: [property(filter.operand.name)] };
      return filter.operator === "is-null" ? isNull : { op: "not", args: [isNull] };
    }
    case "pattern":
      return { op: "like", args: [property(filter.operand.name), filter.pattern] };
    case "spatial":
      return spatial(filter, context);
    case "boolean":
      return { op: filter.operator, args: filter.args.map((arg) => compileFilterBuilderCql2Json(arg, context)) };
    default:
      throw new Error(`CQL2 JSON cannot express the ${filter.kind} filter construct.`);
  }
}

function isTemporal(name: string, context: QueryFilterContext): boolean {
  return context.fieldTypes?.[name] === "datetime";
}

function literal(node: QueryFilterLiteralNode, name: string, context: QueryFilterContext): JsonValue {
  return isTemporal(name, context) && typeof node.value === "string"
    ? { timestamp: utcTimestamp(node.value) }
    : node.value;
}

/** CQL2 `between` is numeric, so a time range becomes `t_intersects` with an interval. */
function range(node: QueryFilterRangeNode, context: QueryFilterContext): Cql2JsonExpression {
  const operand = property(node.operand.name);
  if (!isTemporal(node.operand.name, context))
    return { op: "between", args: [operand, node.lower.value, node.upper.value] };
  const interval = [node.lower, node.upper].map((endpoint) => utcTimestamp(String(endpoint.value)));
  return { op: "t_intersects", args: [operand, { interval }] };
}

function property(name: string): JsonValue {
  return { property: name };
}

/** Shift an offset timestamp to UTC without dropping fractional seconds finer than milliseconds. */
function utcTimestamp(instant: string): string {
  const fraction = /\.(\d+)/.exec(instant)?.[1];
  return `${new Date(instant).toISOString().slice(0, ISO_SECONDS_LENGTH)}${fraction ? `.${fraction}` : ""}Z`;
}

/** Distance stays a third argument in meters, as the server's `s_dwithin` reads it. */
function spatial(node: QueryFilterSpatialNode, context: QueryFilterContext): Cql2JsonExpression {
  const op = SPATIAL_OPERATORS[node.operator];
  if (!op) throw new Error(`CQL2 JSON output does not support the ${node.operator} spatial operator.`);
  const args = [
    property(node.property ?? context.geometryProperty ?? "geometry"),
    filterBuilderCql2JsonGeometry(node.geometry),
  ];
  return { op, args: node.distanceMeters === undefined ? args : [...args, node.distanceMeters] };
}

/** An envelope becomes a CQL2 `bbox`; every other canonical geometry becomes GeoJSON. */
export function filterBuilderCql2JsonGeometry(operand: QueryFilterGeometryOperand): JsonValue {
  const { geometry, geometryType } = operand;
  if (geometryType === "esriGeometryEnvelope")
    return { bbox: [geometry.xmin, geometry.ymin, geometry.xmax, geometry.ymax].map(Number) };
  const geoJson = geoServicesGeometryToGeoJSON(geometry);
  if (!geoJson) throw new Error("CQL2 JSON output needs a geometry with coordinates.");
  return geoJson as unknown as JsonValue;
}

const SPATIAL_ROW_OPERATORS = new Map(
  Object.entries(SPATIAL_OPERATORS).map(([operator, op]) => [op, operator as HonuaFilterBuilderSpatialOperator]),
);

/**
 * Read a spatial clause the builder wrote back into a builder row. The geometry must equal one the host
 * still offers; anything else returns `undefined` so the caller keeps the clause as it was.
 */
export function readFilterBuilderSpatialCql2Json(
  expression: Cql2JsonExpression,
  references: HonuaFilterBuilderReferences,
  unit: HonuaFilterBuilderDistanceUnit = "meters",
): HonuaFilterBuilderSpatialRow | undefined {
  const operator = SPATIAL_ROW_OPERATORS.get(expression.op);
  const [, geometry, meters] = expression.args;
  const target = JSON.stringify(geometry);
  const source = FILTER_BUILDER_GEOMETRY_SOURCES.find((candidate) => {
    const reference = references[candidate];
    return reference !== undefined && JSON.stringify(filterBuilderCql2JsonGeometry(reference)) === target;
  });
  if (!operator || !source) return undefined;
  if (operator !== "within-distance") return { operator, geometry: source };
  if (typeof meters !== "number") return undefined;
  return { operator, geometry: source, distance: filterBuilderDistanceInUnit(meters, unit), unit };
}
