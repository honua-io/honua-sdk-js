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
import { type FilterClause, isExpressionFilterClause } from "./types.js";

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

/**
 * Describe in plain words why `expression` cannot be evaluated from feature
 * attributes alone (for example `"location"`, `"time"`, `"a text pattern"`, or
 * `"location and time"`), or return `undefined` when every node is an
 * attribute-only predicate (`comparison`, `list`, `range`, `null`, `boolean`,
 * `not`).
 */
export function describeUnevaluableFilterExpression(expression: QueryFilterExpression): string | undefined {
  const ancestors = new WeakSet<object>();
  let visited = 0;

  const inspect = (node: QueryFilterExpression | undefined, depth: number): readonly UnsupportedCategory[] => {
    visited += 1;
    if (
      !node ||
      typeof node !== "object" ||
      depth > MAX_EXPRESSION_DEPTH ||
      visited > MAX_EXPRESSION_NODES ||
      ancestors.has(node)
    ) {
      return ["an unsupported predicate"];
    }
    ancestors.add(node);
    try {
      return categoriesForNode(node, depth, inspect);
    } finally {
      ancestors.delete(node);
    }
  };

  const found = new Set(inspect(expression, 1));
  if (found.size === 0) return undefined;
  return formatCategoryList(UNSUPPORTED_CATEGORY_ORDER.filter((label) => found.has(label)));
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

/**
 * Compile any shared {@link FilterClause} (field comparison or attribute-only
 * expression) into a legacy-style MapLibre layer filter, or return `undefined`
 * when the clause cannot be represented.
 */
export function compileFilterClauseToMapLibre(clause: FilterClause): unknown[] | undefined {
  if (isExpressionFilterClause(clause)) return compileFilterExpressionToMapLibre(clause.expression);
  switch (clause.operator) {
    case "=":
      return clause.value === undefined ? undefined : ["==", clause.field, clause.value];
    case "!=":
      return clause.value === undefined ? undefined : ["!=", clause.field, clause.value];
    case "<":
    case "<=":
    case ">":
    case ">=":
      return typeof clause.value === "number" ? [clause.operator, clause.field, clause.value] : undefined;
    case "in":
      return Array.isArray(clause.value) ? ["in", clause.field, ...clause.value] : undefined;
    case "not-in":
      return Array.isArray(clause.value) ? ["!in", clause.field, ...clause.value] : undefined;
    case "is-null":
      return ["==", clause.field, null];
    case "is-not-null":
      return ["!=", clause.field, null];
    case "between":
      return compileBetweenClause(clause.field, clause.value);
    case "like":
      return undefined;
  }
}

function compileBetweenClause(field: string, value: unknown): unknown[] | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  if (typeof value[0] !== "number" || typeof value[1] !== "number") return undefined;
  return ["all", [">=", field, value[0]], ["<=", field, value[1]]];
}

function categoriesForNode(
  node: QueryFilterExpression,
  depth: number,
  inspect: (child: QueryFilterExpression | undefined, childDepth: number) => readonly UnsupportedCategory[],
): readonly UnsupportedCategory[] {
  switch (node.kind) {
    case "comparison":
    case "list":
    case "range":
    case "null":
      return [];
    case "boolean":
      if (!Array.isArray(node.args) || node.args.length === 0) return ["an unsupported predicate"];
      return node.args.flatMap((arg) => inspect(arg, depth + 1));
    case "not":
      return inspect(node.arg, depth + 1);
    case "spatial":
      return ["location"];
    case "temporal":
      return ["time"];
    case "pattern":
      return ["a text pattern"];
    default:
      return ["an unsupported predicate"];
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
