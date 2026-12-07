/**
 * Validation and deep-freezing of {@link QueryFilterExpression} trees carried
 * inside scene state-sync filter envelopes.
 *
 * @internal
 */

import type {
  QueryFilterComparisonOperator,
  QueryFilterExpression,
  QueryFilterLiteralNode,
  QueryFilterPropertyNode,
  QueryFilterSpatialPredicate,
  QueryFilterTemporalLiteralNode,
  QueryFilterTemporalPredicate,
} from "../contract/query-filter.js";
import { isRecord } from "../core/internal-guards.js";

const MAX_EXPRESSION_NODES = 512;
const MAX_EXPRESSION_DEPTH = 24;
const MAX_LIST_LENGTH = 256;
const MAX_FIELD_NAME_LENGTH = 256;
const MAX_TEXT_LENGTH = 4_096;
const ASCII_CONTROL_MAX = 31;
const ASCII_DEL = 127;

const FILTER_FIELD_ID = /^[A-Za-z0-9_][A-Za-z0-9._:-]*$/;
const RFC3339_INSTANT = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/;

const COMPARISON_OPERATORS: readonly QueryFilterComparisonOperator[] = ["eq", "ne", "lt", "lte", "gt", "gte"];
const SPATIAL_PREDICATES: readonly QueryFilterSpatialPredicate[] = [
  "intersects",
  "contains",
  "within",
  "crosses",
  "touches",
  "overlaps",
  "bbox-intersects",
  "within-distance",
];
const TEMPORAL_PREDICATES: readonly QueryFilterTemporalPredicate[] = ["before", "after", "during", "time-intersects"];

export interface FilterExpressionNormalizerDeps {
  readonly fail: (message: string) => never;
  readonly dataProperty: (input: object, key: string) => unknown;
  readonly optionalDataProperty: (input: object, key: string) => unknown;
  readonly boundedId: (value: unknown, label: string) => string;
  readonly finiteNumber: (value: unknown, label: string) => number;
  readonly snapshotJson: (foreign: unknown) => unknown;
}

/** Validate and deep-freeze a foreign {@link QueryFilterExpression} tree. */
export function normalizeFilterExpression(
  foreign: unknown,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  const ancestors = new WeakSet<object>();
  let visited = 0;

  const visit = (node: unknown, depth: number, nodeLabel: string): QueryFilterExpression => {
    visited += 1;
    if (visited > MAX_EXPRESSION_NODES || depth > MAX_EXPRESSION_DEPTH) {
      deps.fail(`${nodeLabel} is too complex`);
    }
    if (!isRecord(node)) deps.fail(`${nodeLabel} must be an object`);
    if (ancestors.has(node)) deps.fail(`${nodeLabel} is cyclic`);
    ancestors.add(node);
    try {
      const recurse = (child: unknown, suffix: string) => visit(child, depth + 1, `${nodeLabel}.${suffix}`);
      return normalizeNode(node, nodeLabel, { deps, recurse });
    } finally {
      ancestors.delete(node);
    }
  };

  return visit(foreign, 1, label);
}

interface NodeContext {
  readonly deps: FilterExpressionNormalizerDeps;
  readonly recurse: (child: unknown, suffix: string) => QueryFilterExpression;
}

function normalizeNode(node: Record<string, unknown>, label: string, ctx: NodeContext): QueryFilterExpression {
  switch (ctx.deps.dataProperty(node, "kind")) {
    case "comparison":
      return normalizeComparisonNode(node, label, ctx.deps);
    case "list":
      return normalizeListNode(node, label, ctx.deps);
    case "range":
      return normalizeRangeNode(node, label, ctx.deps);
    case "null":
      return normalizeNullNode(node, label, ctx.deps);
    case "pattern":
      return normalizePatternNode(node, label, ctx.deps);
    case "spatial":
      return normalizeSpatialNode(node, label, ctx.deps);
    case "temporal":
      return normalizeTemporalNode(node, label, ctx.deps);
    case "boolean":
      return normalizeBooleanNode(node, label, ctx);
    case "not":
      return Object.freeze({ kind: "not", arg: ctx.recurse(ctx.deps.dataProperty(node, "arg"), "arg") });
    default:
      ctx.deps.fail(`${label}.kind is invalid`);
  }
}

function normalizeComparisonNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  const operator = deps.dataProperty(node, "operator");
  if (!COMPARISON_OPERATORS.includes(operator as QueryFilterComparisonOperator)) {
    deps.fail(`${label}.operator is invalid`);
  }
  return Object.freeze({
    kind: "comparison",
    operator: operator as QueryFilterComparisonOperator,
    left: normalizePropertyNode(deps.dataProperty(node, "left"), `${label}.left`, deps),
    right: normalizeLiteralNode(deps.dataProperty(node, "right"), `${label}.right`, deps),
  });
}

function normalizeListNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  if (deps.dataProperty(node, "operator") !== "in") deps.fail(`${label}.operator is invalid`);
  const values = deps.dataProperty(node, "values");
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_LIST_LENGTH) {
    deps.fail(`${label}.values must be a non-empty bounded array`);
  }
  return Object.freeze({
    kind: "list",
    operator: "in",
    operand: normalizePropertyNode(deps.dataProperty(node, "operand"), `${label}.operand`, deps),
    values: Object.freeze(values.map((item, index) => normalizeLiteralNode(item, `${label}.values[${index}]`, deps))),
  });
}

function normalizeRangeNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  if (deps.dataProperty(node, "operator") !== "between") deps.fail(`${label}.operator is invalid`);
  return Object.freeze({
    kind: "range",
    operator: "between",
    operand: normalizePropertyNode(deps.dataProperty(node, "operand"), `${label}.operand`, deps),
    lower: normalizeLiteralNode(deps.dataProperty(node, "lower"), `${label}.lower`, deps),
    upper: normalizeLiteralNode(deps.dataProperty(node, "upper"), `${label}.upper`, deps),
  });
}

function normalizeNullNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  const operator = deps.dataProperty(node, "operator");
  if (operator !== "is-null" && operator !== "is-not-null") deps.fail(`${label}.operator is invalid`);
  return Object.freeze({
    kind: "null",
    operator,
    operand: normalizePropertyNode(deps.dataProperty(node, "operand"), `${label}.operand`, deps),
  });
}

function normalizePatternNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  if (deps.dataProperty(node, "operator") !== "like") deps.fail(`${label}.operator is invalid`);
  const pattern = boundedNonEmptyFilterText(deps.dataProperty(node, "pattern"), `${label}.pattern`, deps);
  const caseSensitive = deps.optionalDataProperty(node, "caseSensitive");
  if (caseSensitive !== undefined && typeof caseSensitive !== "boolean") {
    deps.fail(`${label}.caseSensitive must be boolean`);
  }
  return Object.freeze({
    kind: "pattern",
    operator: "like",
    operand: normalizePropertyNode(deps.dataProperty(node, "operand"), `${label}.operand`, deps),
    pattern,
    ...(caseSensitive === undefined ? {} : { caseSensitive }),
  });
}

function normalizeSpatialNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  const operator = deps.dataProperty(node, "operator");
  if (!SPATIAL_PREDICATES.includes(operator as QueryFilterSpatialPredicate)) {
    deps.fail(`${label}.operator is invalid`);
  }
  const geometry = normalizeSpatialGeometry(deps.dataProperty(node, "geometry"), `${label}.geometry`, deps);
  const propertyRaw = deps.optionalDataProperty(node, "property");
  const property =
    propertyRaw === undefined ? undefined : boundedFilterFieldName(propertyRaw, `${label}.property`, deps);
  const distanceMeters = normalizeSpatialDistance(
    operator as QueryFilterSpatialPredicate,
    deps.optionalDataProperty(node, "distanceMeters"),
    { label, deps },
  );
  return Object.freeze({
    kind: "spatial",
    operator: operator as QueryFilterSpatialPredicate,
    geometry,
    ...(property === undefined ? {} : { property }),
    ...(distanceMeters === undefined ? {} : { distanceMeters }),
  });
}

function normalizeSpatialGeometry(
  geometryRaw: unknown,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): { readonly geometry: Record<string, unknown>; readonly geometryType: string } {
  if (!isRecord(geometryRaw)) deps.fail(`${label} must be an object`);
  const geometryPayload = deps.dataProperty(geometryRaw, "geometry");
  if (!isRecord(geometryPayload)) deps.fail(`${label}.geometry must be an object`);
  return Object.freeze({
    geometry: deps.snapshotJson(geometryPayload) as Record<string, unknown>,
    geometryType: deps.boundedId(deps.dataProperty(geometryRaw, "geometryType"), `${label}.geometryType`),
  });
}

function normalizeSpatialDistance(
  operator: QueryFilterSpatialPredicate,
  distanceRaw: unknown,
  ctx: { readonly label: string; readonly deps: FilterExpressionNormalizerDeps },
): number | undefined {
  if (operator === "within-distance") {
    const parsed = ctx.deps.finiteNumber(distanceRaw, `${ctx.label}.distanceMeters`);
    if (parsed < 0) ctx.deps.fail(`${ctx.label}.distanceMeters must be non-negative`);
    return Object.is(parsed, -0) ? 0 : parsed;
  }
  if (distanceRaw !== undefined) ctx.deps.fail(`${ctx.label}.distanceMeters is only allowed for within-distance`);
  return undefined;
}

function normalizeTemporalNode(
  node: Record<string, unknown>,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterExpression {
  const operator = deps.dataProperty(node, "operator");
  if (!TEMPORAL_PREDICATES.includes(operator as QueryFilterTemporalPredicate)) {
    deps.fail(`${label}.operator is invalid`);
  }
  return Object.freeze({
    kind: "temporal",
    operator: operator as QueryFilterTemporalPredicate,
    operand: normalizePropertyNode(deps.dataProperty(node, "operand"), `${label}.operand`, deps),
    value: normalizeTemporalLiteralNode(deps.dataProperty(node, "value"), `${label}.value`, deps),
  });
}

function normalizeBooleanNode(node: Record<string, unknown>, label: string, ctx: NodeContext): QueryFilterExpression {
  const operator = ctx.deps.dataProperty(node, "operator");
  if (operator !== "and" && operator !== "or") ctx.deps.fail(`${label}.operator is invalid`);
  const args = ctx.deps.dataProperty(node, "args");
  if (!Array.isArray(args) || args.length === 0 || args.length > MAX_LIST_LENGTH) {
    ctx.deps.fail(`${label}.args must be a non-empty bounded array`);
  }
  return Object.freeze({
    kind: "boolean",
    operator,
    args: Object.freeze(args.map((arg, index) => ctx.recurse(arg, `args[${index}]`))),
  });
}

function normalizePropertyNode(
  foreign: unknown,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterPropertyNode {
  if (!isRecord(foreign) || deps.dataProperty(foreign, "kind") !== "property") {
    deps.fail(`${label} must be a property node`);
  }
  return Object.freeze({
    kind: "property",
    name: boundedFilterFieldName(deps.dataProperty(foreign, "name"), `${label}.name`, deps),
  });
}

function normalizeLiteralNode(
  foreign: unknown,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterLiteralNode {
  if (!isRecord(foreign) || deps.dataProperty(foreign, "kind") !== "literal") {
    deps.fail(`${label} must be a literal node`);
  }
  const value = deps.dataProperty(foreign, "value");
  if (value === null || typeof value === "boolean") return Object.freeze({ kind: "literal", value });
  if (typeof value === "number") {
    const normalized = deps.finiteNumber(value, `${label}.value`);
    return Object.freeze({ kind: "literal", value: Object.is(normalized, -0) ? 0 : normalized });
  }
  if (typeof value === "string") {
    return Object.freeze({ kind: "literal", value: boundedFilterText(value, `${label}.value`, deps) });
  }
  deps.fail(`${label}.value must be a scalar literal`);
}

function normalizeTemporalLiteralNode(
  foreign: unknown,
  label: string,
  deps: FilterExpressionNormalizerDeps,
): QueryFilterTemporalLiteralNode {
  if (!isRecord(foreign) || deps.dataProperty(foreign, "kind") !== "temporal-literal") {
    deps.fail(`${label} must be a temporal-literal node`);
  }
  const valueType = deps.dataProperty(foreign, "valueType");
  const value = deps.dataProperty(foreign, "value");
  if (valueType === "instant") {
    return Object.freeze({
      kind: "temporal-literal",
      valueType: "instant",
      value: rfc3339Instant(value, `${label}.value`, deps),
    });
  }
  if (valueType === "interval") {
    if (!Array.isArray(value) || value.length !== 2) deps.fail(`${label}.value must be a two-element interval`);
    return Object.freeze({
      kind: "temporal-literal",
      valueType: "interval",
      value: Object.freeze([
        rfc3339Instant(value[0], `${label}.value[0]`, deps),
        rfc3339Instant(value[1], `${label}.value[1]`, deps),
      ] as const),
    });
  }
  deps.fail(`${label}.valueType is invalid`);
}

function boundedFilterFieldName(value: unknown, label: string, deps: FilterExpressionNormalizerDeps): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_FIELD_NAME_LENGTH ||
    !FILTER_FIELD_ID.test(value)
  ) {
    deps.fail(`${label} must be a bounded credential-free field name`);
  }
  return value;
}

function boundedFilterText(value: unknown, label: string, deps: FilterExpressionNormalizerDeps): string {
  if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH || hasControlCharacters(value)) {
    deps.fail(`${label} must be bounded printable text`);
  }
  return value;
}

function boundedNonEmptyFilterText(value: unknown, label: string, deps: FilterExpressionNormalizerDeps): string {
  const text = boundedFilterText(value, label, deps);
  if (text.length === 0) deps.fail(`${label} must be non-empty printable text`);
  return text;
}

function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= ASCII_CONTROL_MAX || code === ASCII_DEL;
  });
}

function rfc3339Instant(value: unknown, label: string, deps: FilterExpressionNormalizerDeps): string {
  if (typeof value !== "string" || !RFC3339_INSTANT.test(value)) {
    deps.fail(`${label} must be an RFC 3339 timestamp`);
  }
  return value;
}
