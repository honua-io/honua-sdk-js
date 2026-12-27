import type { BBox } from "geojson";
import { boxesAround } from "./bbox-geometry.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { escapeHtml } from "./redaction.js";
import type { FilterExpr, FilterValue } from "./types.js";

/** Longitude before latitude. Without it a WFS reads a box in the axis order of the layer. */
export const LON_LAT = "urn:ogc:def:crs:OGC:1.3:CRS84";
const NAMESPACES = 'xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"';
const MAX_FILTER_DEPTH = 64;
// biome-ignore lint/suspicious/noControlCharactersInRegex: XML 1.0 forbids these control characters.
const XML_ILLEGAL_CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const COMPARISONS = {
  eq: "EqualTo",
  neq: "NotEqualTo",
  gt: "GreaterThan",
  gte: "GreaterThanOrEqualTo",
  lt: "LessThan",
  lte: "LessThanOrEqualTo",
} as const;

/** A condition as XML, or whether it selects every row or none, for which the standard has no element. */
type Condition = string | boolean;

function requireXmlText(value: unknown): string {
  const escaped = escapeHtml(value);
  if (XML_ILLEGAL_CTRL.test(escaped)) {
    throw new HonuaValidationError("Filter value contains an illegal XML control character");
  }
  return escaped;
}

const element = (name: string, content: string, attributes = ""): string =>
  `<fes:${name}${attributes}>${content}</fes:${name}>`;
const reference = (field: string): string => element("ValueReference", requireXmlText(field));
const refuse = (what: string): never => {
  throw new HonuaCapabilityNotSupportedError(what, "wfs");
};

function literal(value: FilterValue): string {
  if (value === null) return refuse("a comparison with null (use isNull)");
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Non-finite numeric literal in filter");
  return element("Literal", requireXmlText(value).replaceAll("\r", "&#13;"));
}

const isNull = (field: string): string => element("PropertyIsNull", reference(field));

function compare(op: keyof typeof COMPARISONS, field: string, value: FilterValue): string {
  return element(`PropertyIs${COMPARISONS[op]}`, reference(field) + literal(value));
}

/** Pair the conditions of a long list, because servers limit how many one element may join and how deep they nest. */
function joinPairs(name: "And" | "Or", conditions: readonly string[]): string {
  if (conditions.length === 0) throw new HonuaValidationError(`Cannot join empty ${name} filter`);
  if (conditions.length === 1) return conditions[0];
  const middle = Math.ceil(conditions.length / 2);
  const halves = [conditions.slice(0, middle), conditions.slice(middle)];
  return element(name, halves.map((half) => joinPairs(name, half)).join(""));
}

function join(name: "And" | "Or", conditions: readonly Condition[]): Condition {
  const deciding = name === "Or";
  if (conditions.includes(deciding)) return deciding;
  const others = conditions.filter((condition) => typeof condition === "string");
  return others.length ? joinPairs(name, others) : !deciding;
}

const negate = (condition: Condition): Condition =>
  typeof condition === "string" ? element("Not", condition) : !condition;

/** A condition on a text in which `%`, `_` and a backslash have the meaning that they have in SQL. */
function isLike(field: string, pattern: FilterValue, matchCase: "true" | "false"): string {
  const signs = ` wildCard="%" singleChar="_" escapeChar="\\" matchCase="${matchCase}"`;
  return element("PropertyIsLike", reference(field) + literal(pattern), signs);
}

function like(field: string, pattern: FilterValue): string {
  return isLike(field, pattern === null ? pattern : String(pattern).replaceAll("\\", "\\\\"), "true");
}

function between(field: string, min: FilterValue, max: FilterValue): string {
  const bounds = element("LowerBoundary", literal(min)) + element("UpperBoundary", literal(max));
  return element("PropertyIsBetween", reference(field) + bounds);
}

function compileLeaf(expr: Exclude<FilterExpr, { readonly op: "and" | "or" | "not" }>): Condition {
  switch (expr.op) {
    case "isNull":
      return isNull(expr.field);
    case "isNotNull":
      return negate(isNull(expr.field));
    case "in":
      return join(
        "Or",
        expr.values.map((value) => compare("eq", expr.field, value)),
      );
    case "between":
      return between(expr.field, expr.min, expr.max);
    case "like":
      return like(expr.field, expr.value);
    case "containsText":
      return isLike(expr.field, `%${expr.value.replace(/[\\%_]/g, "\\$&")}%`, "false");
    case "eq":
      return expr.value === null ? isNull(expr.field) : compare("eq", expr.field, expr.value);
    case "neq":
      return expr.value === null ? negate(isNull(expr.field)) : compare("neq", expr.field, expr.value);
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return expr.per ? refuse("a filter by a ratio") : compare(expr.op, expr.field, expr.value);
  }
}

function compile(expr: FilterExpr, depth = 1): Condition {
  if (depth > MAX_FILTER_DEPTH) throw new HonuaValidationError(`Filter exceeds maximum depth of ${MAX_FILTER_DEPTH}`);
  switch (expr.op) {
    case "and":
    case "or":
      return join(
        expr.op === "and" ? "And" : "Or",
        expr.exprs.map((child) => compile(child, depth + 1)),
      );
    case "not":
      return negate(compile(expr.expr, depth + 1));
    default:
      return compileLeaf(expr);
  }
}

function insideBox(bbox: BBox): string {
  if (!bbox.every(Number.isFinite)) throw new HonuaValidationError("BBox coordinates must be finite");
  const boxes = boxesAround(bbox).map(([west, south, east, north]) => {
    const corners = `<gml:lowerCorner>${west} ${south}</gml:lowerCorner><gml:upperCorner>${east} ${north}</gml:upperCorner>`;
    return element("BBOX", `<gml:Envelope srsName="${LON_LAT}">${corners}</gml:Envelope>`);
  });
  return joinPairs("Or", boxes);
}

/**
 * The standard filter of a WFS for a condition within a box. It is undefined when the condition leaves no row out, so
 * that a box needs no filter, and null when it selects no row.
 */
export function fesFilter(expr: FilterExpr, bbox: BBox | undefined): string | null | undefined {
  const condition = compile(expr);
  if (typeof condition === "boolean") return condition ? undefined : null;
  const filter = bbox ? element("And", condition + insideBox(bbox)) : condition;
  return `<fes:Filter ${NAMESPACES}>${filter}</fes:Filter>`;
}
