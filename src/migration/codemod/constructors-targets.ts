import ts from "typescript";
import { type WebMapMapLibreManualGap, webmapJsonToMapLibreStyle } from "../../map/webmap-maplibre.js";
import type { WebMapJson } from "../../webmap/types.js";
import { addObjectLiteralPropertyText, getPropertyNameText, objectLiteralHasProperty } from "./emitter.js";
import { resolveAssignedIdentifierForNewExpression } from "./seams-and-events.js";
import { specForKind } from "./specs.js";
import {
  type CodemodConstructorKind,
  HONUA_MAPLIBRE_NATIVE_KINDS,
  HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON,
  HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON,
  THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS,
  THIRD_PARTY_MAP_NATIVE_KINDS,
} from "./types.js";

export function isArcGisDynamicImportCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) return false;
  return node.arguments.length === 1;
}

export function buildCompatDynamicImportExpression(compatImportPath: string, compatSymbol: string): string {
  return `import("${compatImportPath}").then((m) => ({ default: m.${compatSymbol} }))`;
}

export function buildThirdPartyMapConstructorExpression(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  context: { readonly sourceFile: ts.SourceFile; readonly namespaceAlias: string },
): string | undefined {
  const method = esriLeafletMethodForKind(kind);
  if (!method) return undefined;
  const argsText = node.arguments?.map((arg) => arg.getText(context.sourceFile)).join(", ") ?? "";
  return `${context.namespaceAlias}.${method}(${argsText})`;
}

export function buildThirdPartyMapDynamicImportExpression(
  kind: CodemodConstructorKind,
  namespaceAlias: string,
): string | undefined {
  const method = esriLeafletMethodForKind(kind);
  return method ? `Promise.resolve({ default: ${namespaceAlias}.${method} })` : undefined;
}

const HONUA_MAPLIBRE_LAYER_HELPERS: Partial<Record<CodemodConstructorKind, string>> = {
  "feature-layer": "createHonuaFeatureServiceLayer",
  "map-image-layer": "createHonuaMapServiceLayer",
  "tile-layer": "createHonuaTileServiceLayer",
};

export function buildHonuaMapLibreConstructorExpression(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  context: { readonly sourceFile: ts.SourceFile; readonly mapLibreNamespaceAlias: string },
): { text: string; helperSymbols: string[]; requiresMapLibreImport: boolean } | undefined {
  const { sourceFile, mapLibreNamespaceAlias } = context;
  if (!HONUA_MAPLIBRE_NATIVE_KINDS.has(kind)) return undefined;
  const layerHelper = HONUA_MAPLIBRE_LAYER_HELPERS[kind];
  if (layerHelper) {
    return {
      text: `${layerHelper}(${buildHonuaMapLibreLayerOptionsText(node, sourceFile)})`,
      helperSymbols: [layerHelper],
      requiresMapLibreImport: false,
    };
  }
  if (kind === "map") {
    return {
      text: `createHonuaMapLibreStyle(${buildOptionalObjectOptionsText(node, sourceFile)})`,
      helperSymbols: ["createHonuaMapLibreStyle"],
      requiresMapLibreImport: false,
    };
  }
  if (kind === "map-view") {
    const optsText = buildOptionalObjectOptionsText(node, sourceFile);
    return {
      text: `new ${mapLibreNamespaceAlias}.Map(createHonuaMapLibreMapOptions(${optsText}))`,
      helperSymbols: ["createHonuaMapLibreMapOptions"],
      requiresMapLibreImport: true,
    };
  }
  return undefined;
}

function buildHonuaMapLibreLayerOptionsText(node: ts.NewExpression, sourceFile: ts.SourceFile): string {
  const arg = node.arguments?.[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return "{}";
  const assignedIdentifier = resolveAssignedIdentifierForNewExpression(node, sourceFile);
  if (!assignedIdentifier || objectLiteralHasProperty(arg, "id")) {
    return arg.getText(sourceFile);
  }
  return addObjectLiteralPropertyText(arg, sourceFile, {
    propertyName: "id",
    valueText: JSON.stringify(assignedIdentifier),
  });
}

function buildOptionalObjectOptionsText(node: ts.NewExpression, sourceFile: ts.SourceFile): string {
  const arg = node.arguments?.[0];
  return arg ? arg.getText(sourceFile) : "{}";
}

export type HonuaMapLibreWebMapOutcome =
  | { kind: "rewrite"; text: string; manualGaps: readonly WebMapMapLibreManualGap[] }
  | { kind: "manual"; reason: string };

export function handleHonuaMapLibreWebMapNewExpression(
  node: ts.NewExpression,
  sourceFile: ts.SourceFile,
): HonuaMapLibreWebMapOutcome {
  const args = node.arguments;
  if (!args || args.length === 0) return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  if (args.length !== 1) return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }
  if (objectLiteralHasProperty(arg, "portalItem")) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  }
  return convertStaticWebMapObjectLiteral(arg, sourceFile);
}

function convertStaticWebMapObjectLiteral(
  arg: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
): HonuaMapLibreWebMapOutcome {
  const evaluated = evaluateObjectLiteralAsJson(arg);
  if (!evaluated.ok) return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  const json = evaluated.value;
  const looksLikeWebMapJson = Object.hasOwn(json, "operationalLayers") || Object.hasOwn(json, "baseMap");
  if (!looksLikeWebMapJson) return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  try {
    const result = webmapJsonToMapLibreStyle(json as WebMapJson);
    return {
      kind: "rewrite",
      text: `webmapJsonToMapLibreStyle(${arg.getText(sourceFile)})`,
      manualGaps: result.manualGaps,
    };
  } catch {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }
}

export function formatWebMapMapLibreGapReason(gap: WebMapMapLibreManualGap): string {
  const pathSuffix = gap.path ? ` at ${gap.path}` : "";
  return `WebMap → MapLibre style derivation [${gap.kind}]${pathSuffix}: ${gap.reason}`;
}

function evaluateObjectLiteralAsJson(
  node: ts.ObjectLiteralExpression,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const result: Record<string, unknown> = {};
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property)) return { ok: false };
    const name = getPropertyNameText(property.name);
    if (!name) return { ok: false };
    const value = evaluateExpressionAsJson(property.initializer);
    if (!value.ok) return { ok: false };
    result[name] = value.value;
  }
  return { ok: true, value: result };
}

function evaluateExpressionAsJson(node: ts.Expression): { ok: true; value: unknown } | { ok: false } {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { ok: true, value: node.text };
  if (ts.isNumericLiteral(node)) return { ok: true, value: Number(node.text) };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { ok: true, value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { ok: true, value: false };
  if (node.kind === ts.SyntaxKind.NullKeyword) return { ok: true, value: null };
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const inner = evaluateExpressionAsJson(node.operand);
    return inner.ok && typeof inner.value === "number" ? { ok: true, value: -inner.value } : { ok: false };
  }
  if (ts.isArrayLiteralExpression(node)) return evaluateArrayLiteralAsJson(node);
  if (ts.isObjectLiteralExpression(node)) return evaluateObjectLiteralAsJson(node);
  if (ts.isParenthesizedExpression(node)) return evaluateExpressionAsJson(node.expression);
  return { ok: false };
}

function evaluateArrayLiteralAsJson(node: ts.ArrayLiteralExpression): { ok: true; value: unknown[] } | { ok: false } {
  const values: unknown[] = [];
  for (const element of node.elements) {
    if (ts.isOmittedExpression(element) || ts.isSpreadElement(element)) return { ok: false };
    const evaluated = evaluateExpressionAsJson(element);
    if (!evaluated.ok) return { ok: false };
    values.push(evaluated.value);
  }
  return { ok: true, value: values };
}

function esriLeafletMethodForKind(kind: CodemodConstructorKind): string | undefined {
  if (!THIRD_PARTY_MAP_NATIVE_KINDS.has(kind)) return undefined;
  if (kind === "feature-layer") return "featureLayer";
  if (kind === "map-image-layer") return "dynamicMapLayer";
  if (kind === "tile-layer") return "tiledMapLayer";
  return undefined;
}

export function esriLeafletCompatFallbackSymbolForKind(kind: CodemodConstructorKind): string | undefined {
  return THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS.has(kind) ? specForKind(kind).compatSymbol : undefined;
}

export function resolveEsriLeafletForcedCompatFallbackSymbol(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  context: { readonly sourceFile: ts.SourceFile; readonly usageIndex: ReadonlyMap<string, ReadonlySet<string>> },
): string | undefined {
  if (!THIRD_PARTY_MAP_NATIVE_KINDS.has(kind)) return undefined;
  const assignedIdentifier = resolveAssignedIdentifierForNewExpression(node, context.sourceFile);
  if (!assignedIdentifier) return undefined;
  const memberUsage = context.usageIndex.get(assignedIdentifier);
  if (!memberUsage || memberUsage.size === 0) return undefined;
  if (kind === "feature-layer" && hasAnyMember(memberUsage, FEATURE_LAYER_COMPAT_ONLY_MEMBERS)) {
    return specForKind(kind).compatSymbol;
  }
  if (kind === "map-image-layer" && hasAnyMember(memberUsage, MAP_IMAGE_LAYER_COMPAT_ONLY_MEMBERS)) {
    return specForKind(kind).compatSymbol;
  }
  return undefined;
}

const FEATURE_LAYER_COMPAT_ONLY_MEMBERS: readonly string[] = [
  "queryFeatures",
  "queryFeaturesAll",
  "queryObjectIds",
  "queryFeatureCount",
  "queryExtent",
  "queryRelatedFeatures",
  "queryRelatedRecords",
  "applyEdits",
  "queryAttachments",
  "listAttachments",
  "deleteAttachments",
  "addAttachment",
  "updateAttachment",
  "getField",
  "listFields",
  "createQuery",
  "fields",
];

const MAP_IMAGE_LAYER_COMPAT_ONLY_MEMBERS: readonly string[] = [
  "exportImage",
  "getLegend",
  "legend",
  "find",
  "identify",
  "createQuery",
  "queryFeatures",
  "queryFeaturesAll",
  "queryFeatureCount",
  "queryObjectIds",
  "queryExtent",
  "queryRelatedFeatures",
  "queryRelatedRecords",
  "sublayer",
  "findSublayerById",
  "allSublayers",
];

function hasAnyMember(memberUsage: ReadonlySet<string>, candidates: readonly string[]): boolean {
  return candidates.some((member) => memberUsage.has(member));
}
