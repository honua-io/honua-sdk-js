import type {
  QueryFilterContext,
  QueryFilterExpression,
  QueryFilterLiteralNode,
  QueryFilterRangeNode,
  QueryFilterSpatialNode,
} from "../contract/query-filter.js";
import type { JsonValue } from "../contract/schema.js";
import type { Cql2JsonExpression } from "../query-planner/semantic-types.js";

const COMPARISON_OPERATORS = { eq: "=", ne: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=" } as const;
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
      return extent(filter, context);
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

function extent(node: QueryFilterSpatialNode, context: QueryFilterContext): Cql2JsonExpression {
  const { geometry, geometryType } = node.geometry;
  if (node.operator !== "intersects" || geometryType !== "esriGeometryEnvelope")
    throw new Error("CQL2 JSON output supports only an intersecting extent.");
  const bbox = [geometry.xmin, geometry.ymin, geometry.xmax, geometry.ymax].map(Number);
  return { op: "s_intersects", args: [property(node.property ?? context.geometryProperty ?? "geometry"), { bbox }] };
}
