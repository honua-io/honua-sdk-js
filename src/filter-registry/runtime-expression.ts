/**
 * Canonical filter expressions as MapLibre style filters, and the words for
 * the parts a style filter cannot evaluate. Style filters see feature
 * attributes only, so location (spatial) and time (temporal) tests and `like`
 * patterns stay with the source query.
 */

import type { QueryFilterExpression } from "../contract/query-filter.js";

/** A MapLibre style filter expression. */
export type RuntimeStyleFilterExpression = readonly unknown[];

const COMPARISON_OPERATORS = { eq: "==", ne: "!=", lt: "<", lte: "<=", gt: ">", gte: ">=" } as const;

/** The style filter for `expression`, or `undefined` when any part of it tests location, time or a pattern. */
export function queryFilterToRuntimeStyleFilter(
  expression: QueryFilterExpression,
): RuntimeStyleFilterExpression | undefined {
  switch (expression.kind) {
    case "comparison":
      return [COMPARISON_OPERATORS[expression.operator], get(expression.left.name), expression.right.value];
    case "list":
      return ["in", get(expression.operand.name), ["literal", expression.values.map((value) => value.value)]];
    case "range": {
      const field = get(expression.operand.name);
      return ["all", [">=", field, expression.lower.value], ["<=", field, expression.upper.value]];
    }
    case "null":
      return [expression.operator === "is-null" ? "==" : "!=", get(expression.operand.name), null];
    case "boolean":
      return compileGroup(expression.operator === "and" ? "all" : "any", expression.args);
    case "not": {
      const inner = queryFilterToRuntimeStyleFilter(expression.arg);
      return inner ? ["!", inner] : undefined;
    }
    default:
      return undefined;
  }
}

/** Why a clause's expression stays off the map style, in words, or `undefined` when the style applies it. */
export function runtimeStyleFilterGap(clauseId: string, expression: QueryFilterExpression): string | undefined {
  if (queryFilterToRuntimeStyleFilter(expression)) return undefined;
  return `The map cannot apply the shared filter "${clauseId}" because it tests ${untranslatableTest(expression)}; the layer still shows features that filter excludes.`;
}

function compileGroup(
  operator: "all" | "any",
  args: readonly QueryFilterExpression[],
): RuntimeStyleFilterExpression | undefined {
  const compiled = args.map(queryFilterToRuntimeStyleFilter);
  return compiled.every((part) => part !== undefined) ? [operator, ...compiled] : undefined;
}

function untranslatableTest(expression: QueryFilterExpression): string {
  const kinds = new Set(untranslatableKinds(expression));
  if (kinds.has("spatial")) return "location";
  if (kinds.has("temporal")) return "time";
  return "a text pattern";
}

function untranslatableKinds(expression: QueryFilterExpression): readonly QueryFilterExpression["kind"][] {
  if (expression.kind === "boolean") return expression.args.flatMap(untranslatableKinds);
  if (expression.kind === "not") return untranslatableKinds(expression.arg);
  return queryFilterToRuntimeStyleFilter(expression) ? [] : [expression.kind];
}

function get(field: string): readonly unknown[] {
  return ["get", field];
}
