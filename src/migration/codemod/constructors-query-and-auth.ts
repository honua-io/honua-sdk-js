import ts from "typescript";
import {
  type CompatCallValidationResult,
  getObjectPropertyName,
  getPropertyNameText,
  isAssignableObjectProperty,
  validateSingleOptionsCompatCall,
} from "./emitter.js";
import type { TextEdit } from "./types.js";

const QUERY_ARG_RENAME_MAP: Readonly<Record<string, string>> = {
  start: "resultOffset",
  num: "resultRecordCount",
  outSpatialReference: "outSr",
  spatialRelationship: "spatialRel",
};

const QUERY_STATISTIC_TYPES: ReadonlySet<string> = new Set(["count", "sum", "min", "max", "avg", "stddev", "var"]);

const QUERY_GEOMETRY_TYPE_MAP: Readonly<Record<string, string>> = {
  point: "esriGeometryPoint",
  multipoint: "esriGeometryMultipoint",
  polyline: "esriGeometryPolyline",
  polygon: "esriGeometryPolygon",
  extent: "esriGeometryEnvelope",
  envelope: "esriGeometryEnvelope",
};

const QUERY_ALLOWED_PROPS: ReadonlySet<string> = new Set([
  "where",
  "outFields",
  "returnGeometry",
  "orderByFields",
  "objectIds",
  "groupByFieldsForStatistics",
  "distance",
  "units",
  "returnDistinctValues",
  ...Object.keys(QUERY_ARG_RENAME_MAP),
  "geometry",
  "outStatistics",
  "timeExtent",
  "quantizationParameters",
  "relationParam",
]);

const QUERY_DIVERGENT_OPTION_REASONS: Readonly<Record<string, string>> = {
  timeExtent:
    "Query.timeExtent has no direct Honua QueryFeaturesRequest field; pass via `extraParams.time` and migrate manually.",
  quantizationParameters:
    "Query.quantizationParameters is an ArcGIS server-side optimization hint with no Honua equivalent; remove or migrate manually.",
  relationParam:
    "Query.relationParam (used with `spatialRelationship: 'relation'`) is not supported by Honua; migrate manually.",
};

export function isSafeQueryCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "Query",
    allowed: QUERY_ALLOWED_PROPS,
    extraCheck: validateQueryExtraOptions,
  });
}

function validateQueryExtraOptions(arg: ts.ObjectLiteralExpression): CompatCallValidationResult {
  for (const property of arg.properties) {
    const name = getObjectPropertyName(property);
    const divergentReason = name ? QUERY_DIVERGENT_OPTION_REASONS[name] : undefined;
    if (divergentReason) return { ok: false, reason: divergentReason };
  }
  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const reason = validateQuerySubObjectProperty(property);
    if (reason) return { ok: false, reason };
  }
  return { ok: true };
}

function validateQuerySubObjectProperty(property: ts.PropertyAssignment): string | undefined {
  const name = getPropertyNameText(property.name);
  if (name === "geometry") return validateQueryGeometryShape(property.initializer);
  if (name === "outStatistics") return validateQueryOutStatisticsShape(property.initializer);
  return undefined;
}

function validateQueryGeometryShape(expr: ts.Expression): string | undefined {
  if (!ts.isObjectLiteralExpression(expr)) {
    return "Query.geometry is not an object literal; cannot split into Honua `geometry` + `geometryType`. Migrate manually.";
  }
  let typeProp: ts.PropertyAssignment | undefined;
  for (const property of expr.properties) {
    if (!isAssignableObjectProperty(property)) {
      return "Query.geometry contains spread/method/computed property syntax; migrate manually.";
    }
    if (ts.isPropertyAssignment(property) && getPropertyNameText(property.name) === "type") {
      typeProp = property;
    }
  }
  if (!typeProp) {
    return "Query.geometry is missing a `type` discriminator; Honua requires a separate `geometryType` field. Migrate manually.";
  }
  const typeValue = typeProp.initializer;
  if (!ts.isStringLiteral(typeValue) && !ts.isNoSubstitutionTemplateLiteral(typeValue)) {
    return "Query.geometry.type is not a string literal; cannot resolve Honua `geometryType` statically. Migrate manually.";
  }
  if (!QUERY_GEOMETRY_TYPE_MAP[typeValue.text]) {
    return `Query.geometry.type "${typeValue.text}" is not a recognized ArcGIS geometry kind (point/polyline/polygon/extent/multipoint); migrate manually.`;
  }
  return undefined;
}

function validateQueryOutStatisticsShape(expr: ts.Expression): string | undefined {
  if (!ts.isArrayLiteralExpression(expr)) {
    return "Query.outStatistics is not an array literal; cannot validate statisticType values. Migrate manually.";
  }
  for (let index = 0; index < expr.elements.length; index++) {
    const issue = validateOutStatisticEntry(expr.elements[index], index);
    if (issue) return issue;
  }
  return undefined;
}

function validateOutStatisticEntry(element: ts.Expression, index: number): string | undefined {
  if (!ts.isObjectLiteralExpression(element)) {
    return `Query.outStatistics[${index}] is not an object literal; migrate manually.`;
  }
  let statisticTypeProp: ts.PropertyAssignment | undefined;
  let onFieldProp: ts.PropertyAssignment | undefined;
  for (const property of element.properties) {
    if (!isAssignableObjectProperty(property)) {
      return `Query.outStatistics[${index}] contains spread/method/computed property syntax; migrate manually.`;
    }
    if (!ts.isPropertyAssignment(property)) continue;
    const name = getPropertyNameText(property.name);
    if (name === "statisticType") statisticTypeProp = property;
    if (name === "onStatisticField") onFieldProp = property;
  }
  if (!statisticTypeProp) return `Query.outStatistics[${index}] is missing \`statisticType\`; migrate manually.`;
  if (!onFieldProp) return `Query.outStatistics[${index}] is missing \`onStatisticField\`; migrate manually.`;
  const typeExpr = statisticTypeProp.initializer;
  if (!ts.isStringLiteral(typeExpr) && !ts.isNoSubstitutionTemplateLiteral(typeExpr)) {
    return `Query.outStatistics[${index}].statisticType is a dynamic expression; the Honua adapter requires a known enum string. Migrate manually.`;
  }
  if (!QUERY_STATISTIC_TYPES.has(typeExpr.text.toLowerCase())) {
    return `Query.outStatistics[${index}].statisticType "${typeExpr.text}" is not in Honua's STATISTIC_TYPE_MAP (count/sum/min/max/avg/stddev/var); migrate manually.`;
  }
  return undefined;
}

export function buildQueryArgumentRewrite(
  node: ts.NewExpression,
  sourceFile: ts.SourceFile,
  source: string,
): TextEdit[] {
  const edits: TextEdit[] = [];
  const arg = node.arguments?.[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return edits;

  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = getPropertyNameText(property.name);
    if (!name) continue;
    const renamed = QUERY_ARG_RENAME_MAP[name];
    if (renamed) {
      edits.push({ start: property.name.getStart(sourceFile), end: property.name.getEnd(), text: renamed });
      continue;
    }
    if (name === "geometry" && ts.isObjectLiteralExpression(property.initializer)) {
      edits.push(...buildGeometrySplitEdits(property, sourceFile, source));
      continue;
    }
    if (name === "outStatistics" && ts.isArrayLiteralExpression(property.initializer)) {
      edits.push(...buildOutStatisticsNormalizationEdits(property.initializer, sourceFile));
    }
  }
  return edits;
}

function buildGeometrySplitEdits(
  property: ts.PropertyAssignment,
  sourceFile: ts.SourceFile,
  source: string,
): TextEdit[] {
  const literal = property.initializer as ts.ObjectLiteralExpression;
  const typeProp = literal.properties.find(
    (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && getPropertyNameText(p.name) === "type",
  );
  if (!typeProp) return [];
  const typeInit = typeProp.initializer;
  if (!ts.isStringLiteral(typeInit) && !ts.isNoSubstitutionTemplateLiteral(typeInit)) return [];
  const honuaType = QUERY_GEOMETRY_TYPE_MAP[typeInit.text];
  if (!honuaType) return [];

  const removalEdits = computeObjectPropertyRemovalEdits(typeProp, sourceFile, source);
  const insertAt = property.getEnd();
  return [...removalEdits, { start: insertAt, end: insertAt, text: `, geometryType: "${honuaType}"` }];
}

function computeObjectPropertyRemovalEdits(
  prop: ts.PropertyAssignment,
  sourceFile: ts.SourceFile,
  source: string,
): TextEdit[] {
  const removeStart = prop.getStart(sourceFile);
  let removeEnd = prop.getEnd();
  while (removeEnd < source.length && /[\s]/.test(source.charAt(removeEnd))) removeEnd++;
  if (source.charAt(removeEnd) === ",") {
    removeEnd++;
    if (source.charAt(removeEnd) === " ") removeEnd++;
    return [{ start: removeStart, end: removeEnd, text: "" }];
  }
  let before = removeStart - 1;
  while (before >= 0 && /[ \t]/.test(source.charAt(before))) before--;
  if (before >= 0 && source.charAt(before) === ",") {
    return [
      { start: before, end: removeStart, text: "" },
      { start: removeStart, end: prop.getEnd(), text: "" },
    ];
  }
  return [{ start: removeStart, end: removeEnd, text: "" }];
}

function buildOutStatisticsNormalizationEdits(
  arrayLiteral: ts.ArrayLiteralExpression,
  sourceFile: ts.SourceFile,
): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const element of arrayLiteral.elements) {
    if (ts.isObjectLiteralExpression(element)) {
      edits.push(...extractStatisticTypeNormalizationEdits(element, sourceFile));
    }
  }
  return edits;
}

function extractStatisticTypeNormalizationEdits(
  element: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const prop of element.properties) {
    if (!ts.isPropertyAssignment(prop) || getPropertyNameText(prop.name) !== "statisticType") continue;
    const init = prop.initializer;
    if (!ts.isStringLiteral(init) && !ts.isNoSubstitutionTemplateLiteral(init)) continue;
    const lower = init.text.toLowerCase();
    if (lower !== init.text) {
      edits.push({ start: init.getStart(sourceFile), end: init.getEnd(), text: `"${lower}"` });
    }
  }
  return edits;
}

const OAUTH_INFO_ALLOWED = new Set([
  "appId",
  "portalUrl",
  "popup",
  "flowType",
  "expiration",
  "authNamespace",
  "preserveUrlHash",
]);

export function isSafeOAuthInfoCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "OAuthInfo", allowed: OAUTH_INFO_ALLOWED });
}
