/**
 * Client-side evaluation and MapLibre layer-filter compilation for canonical
 * {@link QueryFilterExpression} trees shared via {@link ExpressionFilterClause}.
 *
 * Attribute-only nodes (`comparison`, `list`, `range`, `null`, `boolean`, `not`)
 * are evaluated against feature attributes or lowered to legacy MapLibre layer
 * filters. Predicates that require geometry, temporal semantics, or SQL LIKE
 * matching (`spatial`, `temporal`, `pattern`) are reported in plain words so
 * consumers state what they could not apply instead of silently ignoring it.
 *
 * @module
 */

import type { QueryFilterComparisonOperator, QueryFilterExpression } from "../contract/query-filter.js";

const LEGACY_COMPARISON_OPERATORS: Readonly<Record<QueryFilterComparisonOperator, string>> = {
  eq: "==",
  ne: "!=",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
};

type UnsupportedCategory = "location" | "time" | "a text pattern" | "an unsupported predicate";

const UNSUPPORTED_CATEGORY_ORDER: readonly UnsupportedCategory[] = [
  "location",
  "time",
  "a text pattern",
  "an unsupported predicate",
];

const MAX_EXPRESSION_DEPTH = 32;
const MAX_EXPRESSION_NODES = 512;

interface UnsupportedTraversalState {
  readonly unsupported: Set<UnsupportedCategory>;
  readonly ancestors: WeakSet<object>;
  visited: number;
}

/**
 * Describe in plain words why `expression` cannot be evaluated from feature
 * attributes alone (for example `"location"`, `"time"`, `"a text pattern"`, or
 * `"location and time"`), or return `undefined` when every node is an
 * attribute-only predicate (`comparison`, `list`, `range`, `null`, `boolean`,
 * `not`).
 */
export function describeUnevaluableFilterExpression(expression: QueryFilterExpression): string | undefined {
  const state: UnsupportedTraversalState = {
    unsupported: new Set<UnsupportedCategory>(),
    ancestors: new WeakSet<object>(),
    visited: 0,
  };
  collectUnsupportedCategories(expression, state, 1);
  if (state.unsupported.size === 0) return undefined;
  return formatCategoryList(UNSUPPORTED_CATEGORY_ORDER.filter((label) => state.unsupported.has(label)));
}

/**
 * Evaluate an attribute-only {@link QueryFilterExpression} against a feature's
 * attributes. Returns `undefined` when any node in `expression` tests location,
 * time, or a pattern (or is malformed), so callers can report the shortfall
 * instead of guessing.
 */
export function evaluateAttributeFilterExpression(
  expression: QueryFilterExpression,
  readAttribute: (field: string) => unknown,
): boolean | undefined {
  if (describeUnevaluableFilterExpression(expression) !== undefined) return undefined;
  return evalNode(expression, readAttribute);
}

/**
 * Compile an attribute-only {@link QueryFilterExpression} into a legacy-style
 * MapLibre layer filter (`["all", ...]`, `["any", ...]`, `["none", ...]`,
 * `["==", field, value]`, `["in", field, ...values]`), or return `undefined`
 * when any part cannot be represented.
 */
export function compileFilterExpressionToMapLibre(expression: QueryFilterExpression): unknown[] | undefined {
  if (describeUnevaluableFilterExpression(expression) !== undefined) return undefined;
  return compileNode(expression);
}

function collectUnsupportedCategories(
  node: QueryFilterExpression | undefined,
  state: UnsupportedTraversalState,
  depth: number,
): void {
  state.visited += 1;
  if (
    !node ||
    typeof node !== "object" ||
    depth > MAX_EXPRESSION_DEPTH ||
    state.visited > MAX_EXPRESSION_NODES ||
    state.ancestors.has(node)
  ) {
    state.unsupported.add("an unsupported predicate");
    return;
  }
  state.ancestors.add(node);
  try {
    visitExpressionKind(node, state, depth);
  } finally {
    state.ancestors.delete(node);
  }
}

function visitExpressionKind(node: QueryFilterExpression, state: UnsupportedTraversalState, depth: number): void {
  switch (node.kind) {
    case "comparison":
    case "list":
    case "range":
    case "null":
      return;
    case "boolean":
      if (!Array.isArray(node.args) || node.args.length === 0) {
        state.unsupported.add("an unsupported predicate");
        return;
      }
      for (const arg of node.args) collectUnsupportedCategories(arg, state, depth + 1);
      return;
    case "not":
      collectUnsupportedCategories(node.arg, state, depth + 1);
      return;
    case "spatial":
      state.unsupported.add("location");
      return;
    case "temporal":
      state.unsupported.add("time");
      return;
    case "pattern":
      state.unsupported.add("a text pattern");
      return;
    default:
      state.unsupported.add("an unsupported predicate");
  }
}

function formatCategoryList(items: readonly string[]): string {
  if (items.length === 1) return items[0] as string;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}

function evalNode(node: QueryFilterExpression, readAttribute: (field: string) => unknown): boolean {
  switch (node.kind) {
    case "comparison":
      return evalComparison(readAttribute(node.left.name), node.right.value, node.operator);
    case "list": {
      const value = readAttribute(node.operand.name);
      return node.values.some((literal) => literal.value === value);
    }
    case "range": {
      const value = readAttribute(node.operand.name);
      return compareOrdered(value, node.lower.value, "gte") && compareOrdered(value, node.upper.value, "lte");
    }
    case "null": {
      const value = readAttribute(node.operand.name);
      return node.operator === "is-null"
        ? value === null || value === undefined
        : value !== null && value !== undefined;
    }
    case "boolean":
      return node.operator === "and"
        ? node.args.every((arg) => evalNode(arg, readAttribute))
        : node.args.some((arg) => evalNode(arg, readAttribute));
    case "not":
      return !evalNode(node.arg, readAttribute);
    default:
      return false;
  }
}

function evalComparison(left: unknown, right: unknown, operator: QueryFilterComparisonOperator): boolean {
  if (operator === "eq") return left === right;
  if (operator === "ne") return left !== right;
  return compareOrdered(left, right, operator);
}

function compileNode(node: QueryFilterExpression): unknown[] | undefined {
  switch (node.kind) {
    case "comparison":
      return compileComparison(node.left.name, node.right.value, node.operator);
    case "list":
      return node.values.length > 0 ? ["in", node.operand.name, ...node.values.map((item) => item.value)] : undefined;
    case "range":
      return compileRange(node.operand.name, node.lower.value, node.upper.value);
    case "null":
      return [node.operator === "is-null" ? "==" : "!=", node.operand.name, null];
    case "boolean":
      return compileBooleanGroup(node.operator === "and" ? "all" : "any", node.args);
    case "not": {
      const inner = compileNode(node.arg);
      return inner ? ["none", inner] : undefined;
    }
    default:
      return undefined;
  }
}

function compileComparison(
  field: string,
  value: unknown,
  operator: QueryFilterComparisonOperator,
): unknown[] | undefined {
  if (operator === "eq" || operator === "ne" || typeof value === "number" || typeof value === "string") {
    return [LEGACY_COMPARISON_OPERATORS[operator], field, value];
  }
  return undefined;
}

function compileRange(field: string, lower: unknown, upper: unknown): unknown[] | undefined {
  const compatible =
    (typeof lower === "number" && typeof upper === "number") ||
    (typeof lower === "string" && typeof upper === "string");
  return compatible ? ["all", [">=", field, lower], ["<=", field, upper]] : undefined;
}

function compileBooleanGroup(operator: "all" | "any", args: readonly QueryFilterExpression[]): unknown[] | undefined {
  if (args.length === 0) return undefined;
  const compiled = args.map(compileNode);
  return compiled.some((part) => part === undefined) ? undefined : [operator, ...compiled];
}

function compareOrdered(left: unknown, right: unknown, operator: "lt" | "lte" | "gt" | "gte"): boolean {
  const comparable =
    (typeof left === "number" && typeof right === "number" && !Number.isNaN(left) && !Number.isNaN(right)) ||
    (typeof left === "string" && typeof right === "string");
  if (!comparable) return false;
  if (operator === "lt") return left < right;
  if (operator === "lte") return left <= right;
  if (operator === "gt") return left > right;
  return left >= right;
}
