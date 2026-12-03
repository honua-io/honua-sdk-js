import ts from "typescript";
import { type WebMapMapLibreManualGap, webmapJsonToMapLibreStyle } from "../../map/webmap-maplibre.js";
import type { WebMapJson } from "../../webmap/types.js";
import {
  FEATURE_EFFECT_ALLOWED_PROPS,
  FEATURE_FILTER_ALLOWED_PROPS,
  GEOJSON_LAYER_ALLOWED_PROPS,
  IMAGERY_LAYER_ALLOWED_PROPS,
  LOCATOR_ALLOWED_PROPS,
  LOCATOR_SEARCH_SOURCE_ALLOWED_PROPS,
  VECTOR_TILE_LAYER_ALLOWED_PROPS,
  WFS_LAYER_ALLOWED_PROPS,
  WMS_LAYER_ALLOWED_PROPS,
  isSafeAllowedPropertiesCall,
  isSafeBasemapCompatCall,
  isSafeExtentGeometryCompatCall,
  isSafeFeatureLayerCompatCall,
  isSafeGraphicCompatCall,
  isSafePointGeometryCompatCall,
  isSafePolygonGeometryCompatCall,
  isSafePolylineGeometryCompatCall,
  isSafeRouteLayerCompatCall,
  isSafeRouteTaskCompatCall,
} from "./constructors-layers-and-geometry.js";
import { isSafeOAuthInfoCompatCall, isSafeQueryCompatCall } from "./constructors-query-and-auth.js";
import {
  isSafeClassBreaksRendererCompatCall,
  isSafeColorCompatCall,
  isSafeLabelClassCompatCall,
  isSafePictureMarkerSymbolCompatCall,
  isSafeSimpleFillSymbolCompatCall,
  isSafeSimpleLineSymbolCompatCall,
  isSafeSimpleMarkerSymbolCompatCall,
  isSafeSimpleRendererCompatCall,
  isSafeSpatialReferenceCompatCall,
  isSafeTextSymbolCompatCall,
  isSafeUniqueValueRendererCompatCall,
} from "./constructors-symbols-and-renderers.js";
import {
  isSafeGraphicsLayerCompatCall,
  isSafeGroupLayerCompatCall,
  isSafeMapCompatCall,
  isSafeMapImageLayerCompatCall,
  isSafeMapViewCompatCall,
  isSafeSceneViewCompatCall,
  isSafeTileLayerCompatCall,
  isSafeWebMapCompatCall,
} from "./constructors-views-and-map.js";
import {
  isSafeAreaMeasurement2dWidgetCompatCall,
  isSafeAttributionWidgetCompatCall,
  isSafeBasemapGalleryWidgetCompatCall,
  isSafeBasemapLayerListWidgetCompatCall,
  isSafeBookmarksWidgetCompatCall,
  isSafeCompassWidgetCompatCall,
  isSafeCoordinateConversionWidgetCompatCall,
  isSafeDirectionsWidgetCompatCall,
  isSafeDistanceMeasurement2dWidgetCompatCall,
  isSafeEditorWidgetCompatCall,
  isSafeExpandWidgetCompatCall,
  isSafeFullscreenWidgetCompatCall,
  isSafeMeasurementWidgetCompatCall,
  isSafeSketchWidgetCompatCall,
  isSafeTimeSliderWidgetCompatCall,
  isSafeTrackWidgetCompatCall,
  isSafeZoomWidgetCompatCall,
} from "./constructors-widgets-controls.js";
import {
  isSafeBasemapToggleWidgetCompatCall,
  isSafeFeatureFormWidgetCompatCall,
  isSafeFeatureSetCompatCall,
  isSafeFeatureTableWidgetCompatCall,
  isSafeFeatureTemplatesWidgetCompatCall,
  isSafeFeatureWidgetCompatCall,
  isSafeHomeWidgetCompatCall,
  isSafeLayerListCompatCall,
  isSafeLegendWidgetCompatCall,
  isSafeLocateWidgetCompatCall,
  isSafePopupTemplateCompatCall,
  isSafePopupWidgetCompatCall,
  isSafePrintWidgetCompatCall,
  isSafeScaleBarWidgetCompatCall,
  isSafeSearchWidgetCompatCall,
  isSafeSwipeWidgetCompatCall,
  isSafeTableListWidgetCompatCall,
} from "./constructors-widgets-data.js";
import { addObjectLiteralPropertyText, getPropertyNameText, objectLiteralHasProperty } from "./emitter.js";
import { resolveAssignedIdentifierForNewExpression } from "./seams-and-events.js";
import { specForKind } from "./specs.js";
import {
  type CodemodConstructorKind,
  type CodemodTarget,
  HONUA_MAPLIBRE_NATIVE_KINDS,
  HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
  HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON,
  HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON,
  THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS,
  THIRD_PARTY_MAP_NATIVE_KINDS,
} from "./types.js";

export function isArcGisDynamicImportCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) {
    return false;
  }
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
  if (!method) {
    return undefined;
  }

  const argsText = node.arguments?.map((arg) => arg.getText(context.sourceFile)).join(", ") ?? "";
  return `${context.namespaceAlias}.${method}(${argsText})`;
}

export function buildThirdPartyMapDynamicImportExpression(
  kind: CodemodConstructorKind,
  namespaceAlias: string,
): string | undefined {
  const method = esriLeafletMethodForKind(kind);
  if (!method) {
    return undefined;
  }

  return `Promise.resolve({ default: ${namespaceAlias}.${method} })`;
}

export function buildHonuaMapLibreConstructorExpression(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  context: { readonly sourceFile: ts.SourceFile; readonly mapLibreNamespaceAlias: string },
): { text: string; helperSymbols: string[]; requiresMapLibreImport: boolean } | undefined {
  const { sourceFile, mapLibreNamespaceAlias } = context;
  if (!HONUA_MAPLIBRE_NATIVE_KINDS.has(kind)) {
    return undefined;
  }

  switch (kind) {
    case "feature-layer":
      return {
        text: `createHonuaFeatureServiceLayer(${buildHonuaMapLibreLayerOptionsText(node, sourceFile)})`,
        helperSymbols: ["createHonuaFeatureServiceLayer"],
        requiresMapLibreImport: false,
      };
    case "map-image-layer":
      return {
        text: `createHonuaMapServiceLayer(${buildHonuaMapLibreLayerOptionsText(node, sourceFile)})`,
        helperSymbols: ["createHonuaMapServiceLayer"],
        requiresMapLibreImport: false,
      };
    case "tile-layer":
      return {
        text: `createHonuaTileServiceLayer(${buildHonuaMapLibreLayerOptionsText(node, sourceFile)})`,
        helperSymbols: ["createHonuaTileServiceLayer"],
        requiresMapLibreImport: false,
      };
    case "map":
      return {
        text: `createHonuaMapLibreStyle(${buildOptionalObjectOptionsText(node, sourceFile)})`,
        helperSymbols: ["createHonuaMapLibreStyle"],
        requiresMapLibreImport: false,
      };
    case "map-view":
      return {
        text: `new ${mapLibreNamespaceAlias}.Map(createHonuaMapLibreMapOptions(${buildOptionalObjectOptionsText(
          node,
          sourceFile,
        )}))`,
        helperSymbols: ["createHonuaMapLibreMapOptions"],
        requiresMapLibreImport: true,
      };
    default:
      return undefined;
  }
}

function buildHonuaMapLibreLayerOptionsText(node: ts.NewExpression, sourceFile: ts.SourceFile): string {
  const arg = node.arguments?.[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) {
    return "{}";
  }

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
  if (!arg) {
    return "{}";
  }
  return arg.getText(sourceFile);
}

type HonuaMapLibreWebMapOutcome =
  | { kind: "rewrite"; text: string; manualGaps: readonly WebMapMapLibreManualGap[] }
  | { kind: "manual"; reason: string };

/**
 * Decide how to migrate a `new WebMap({...})` call for the `honua-maplibre`
 * target. Safe WebMap JSON object literals are rewritten to a
 * `webmapJsonToMapLibreStyle({...})` call; any other shape (string portal
 * item id, identifier references, computed properties, spreads, …)
 * falls through to a manual TODO carrying a clear reason.
 */
export function handleHonuaMapLibreWebMapNewExpression(
  node: ts.NewExpression,
  sourceFile: ts.SourceFile,
): HonuaMapLibreWebMapOutcome {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  }
  if (args.length !== 1) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }

  // Reject portal-loaded / dynamic shapes outright — they have no static
  // JSON to feed into webmapJsonToMapLibreStyle.
  if (objectLiteralHasProperty(arg, "portalItem")) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  }

  const evaluated = evaluateObjectLiteralAsJson(arg);
  if (!evaluated.ok) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }

  // Require at least one WebMap-JSON-specific top-level key so we don't
  // mistake an ArcGIS JS API constructor literal (e.g. `{ basemap:
  // 'streets' }`) for a WebMap JSON document. WebMap JSON uses
  // `baseMap` (capital M) and/or `operationalLayers`.
  const json = evaluated.value as Record<string, unknown>;
  const looksLikeWebMapJson =
    Object.prototype.hasOwnProperty.call(json, "operationalLayers") ||
    Object.prototype.hasOwnProperty.call(json, "baseMap");
  if (!looksLikeWebMapJson) {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON };
  }

  let result: { manualGaps: readonly WebMapMapLibreManualGap[] };
  try {
    result = webmapJsonToMapLibreStyle(json as WebMapJson);
  } catch {
    return { kind: "manual", reason: HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON };
  }

  return {
    kind: "rewrite",
    text: `webmapJsonToMapLibreStyle(${arg.getText(sourceFile)})`,
    manualGaps: result.manualGaps,
  };
}

export function formatWebMapMapLibreGapReason(gap: WebMapMapLibreManualGap): string {
  const pathSuffix = gap.path ? ` at ${gap.path}` : "";
  return `WebMap → MapLibre style derivation [${gap.kind}]${pathSuffix}: ${gap.reason}`;
}

/**
 * Evaluate a TypeScript object literal as a JSON value. Returns ok:false
 * if any node is non-literal (identifier, call, template expression,
 * computed property, spread, method shorthand, etc.). Used by the
 * WebMap → MapLibre style derivation rewrite to gate which constructor
 * arguments can be statically converted.
 */
function evaluateObjectLiteralAsJson(
  node: ts.ObjectLiteralExpression,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const result: Record<string, unknown> = {};
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property)) {
      return { ok: false };
    }
    const name = getPropertyNameText(property.name);
    if (!name) {
      return { ok: false };
    }
    const value = evaluateExpressionAsJson(property.initializer);
    if (!value.ok) {
      return { ok: false };
    }
    result[name] = value.value;
  }
  return { ok: true, value: result };
}

function evaluateExpressionAsJson(node: ts.Expression): { ok: true; value: unknown } | { ok: false } {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { ok: true, value: node.text };
  }
  if (ts.isNumericLiteral(node)) {
    return { ok: true, value: Number(node.text) };
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return { ok: true, value: true };
  }
  if (node.kind === ts.SyntaxKind.FalseKeyword) {
    return { ok: true, value: false };
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) {
    return { ok: true, value: null };
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const inner = evaluateExpressionAsJson(node.operand);
    if (!inner.ok || typeof inner.value !== "number") {
      return { ok: false };
    }
    return { ok: true, value: -inner.value };
  }
  if (ts.isArrayLiteralExpression(node)) {
    return evaluateArrayLiteralAsJson(node);
  }
  if (ts.isObjectLiteralExpression(node)) {
    return evaluateObjectLiteralAsJson(node);
  }
  if (ts.isParenthesizedExpression(node)) {
    return evaluateExpressionAsJson(node.expression);
  }
  return { ok: false };
}

function evaluateArrayLiteralAsJson(node: ts.ArrayLiteralExpression): { ok: true; value: unknown[] } | { ok: false } {
  const values: unknown[] = [];
  for (const element of node.elements) {
    if (ts.isOmittedExpression(element) || ts.isSpreadElement(element)) {
      return { ok: false };
    }
    const evaluated = evaluateExpressionAsJson(element);
    if (!evaluated.ok) {
      return { ok: false };
    }
    values.push(evaluated.value);
  }
  return { ok: true, value: values };
}

function esriLeafletMethodForKind(kind: CodemodConstructorKind): string | undefined {
  if (!THIRD_PARTY_MAP_NATIVE_KINDS.has(kind)) {
    return undefined;
  }

  switch (kind) {
    case "feature-layer":
      return "featureLayer";
    case "map-image-layer":
      return "dynamicMapLayer";
    case "tile-layer":
      return "tiledMapLayer";
    default:
      return undefined;
  }
}

export function esriLeafletCompatFallbackSymbolForKind(kind: CodemodConstructorKind): string | undefined {
  if (!THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS.has(kind)) {
    return undefined;
  }
  return specForKind(kind).compatSymbol;
}

export function resolveEsriLeafletForcedCompatFallbackSymbol(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  context: { readonly sourceFile: ts.SourceFile; readonly usageIndex: ReadonlyMap<string, ReadonlySet<string>> },
): string | undefined {
  if (!THIRD_PARTY_MAP_NATIVE_KINDS.has(kind)) {
    return undefined;
  }

  const assignedIdentifier = resolveAssignedIdentifierForNewExpression(node, context.sourceFile);
  if (!assignedIdentifier) {
    return undefined;
  }

  const memberUsage = context.usageIndex.get(assignedIdentifier);
  if (!memberUsage || memberUsage.size === 0) {
    return undefined;
  }

  if (kind === "feature-layer" && shouldForceFeatureLayerCompatFallback(memberUsage)) {
    return specForKind(kind).compatSymbol;
  }
  if (kind === "map-image-layer" && shouldForceMapImageLayerCompatFallback(memberUsage)) {
    return specForKind(kind).compatSymbol;
  }

  return undefined;
}

function shouldForceFeatureLayerCompatFallback(memberUsage: ReadonlySet<string>): boolean {
  const methods = [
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
  ] as const;
  for (const method of methods) {
    if (memberUsage.has(method)) {
      return true;
    }
  }
  if (memberUsage.has("fields")) {
    return true;
  }
  return false;
}

function shouldForceMapImageLayerCompatFallback(memberUsage: ReadonlySet<string>): boolean {
  const methods = [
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
  ] as const;
  for (const method of methods) {
    if (memberUsage.has(method)) {
      return true;
    }
  }
  if (memberUsage.has("allSublayers")) {
    return true;
  }
  return false;
}

export function isSafeConstructorCall(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  if (target === "honua-maplibre" && !HONUA_MAPLIBRE_NATIVE_KINDS.has(kind)) {
    return {
      ok: false,
      reason: HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
    };
  }

  switch (kind) {
    case "feature-layer":
      return isSafeFeatureLayerCompatCall(node, target);
    case "graphic":
      return isSafeGraphicCompatCall(node);
    case "point-geometry":
      return isSafePointGeometryCompatCall(node);
    case "polyline-geometry":
      return isSafePolylineGeometryCompatCall(node);
    case "polygon-geometry":
      return isSafePolygonGeometryCompatCall(node);
    case "extent-geometry":
      return isSafeExtentGeometryCompatCall(node);
    case "spatial-reference":
      return isSafeSpatialReferenceCompatCall(node);
    case "color":
      return isSafeColorCompatCall(node);
    case "simple-line-symbol":
      return isSafeSimpleLineSymbolCompatCall(node);
    case "simple-marker-symbol":
      return isSafeSimpleMarkerSymbolCompatCall(node);
    case "picture-marker-symbol":
      return isSafePictureMarkerSymbolCompatCall(node);
    case "text-symbol":
      return isSafeTextSymbolCompatCall(node);
    case "label-class":
      return isSafeLabelClassCompatCall(node);
    case "simple-fill-symbol":
      return isSafeSimpleFillSymbolCompatCall(node);
    case "class-breaks-renderer":
      return isSafeClassBreaksRendererCompatCall(node);
    case "simple-renderer":
      return isSafeSimpleRendererCompatCall(node);
    case "unique-value-renderer":
      return isSafeUniqueValueRendererCompatCall(node);
    case "graphics-layer":
      return isSafeGraphicsLayerCompatCall(node);
    case "group-layer":
      return isSafeGroupLayerCompatCall(node);
    case "map-image-layer":
      return isSafeMapImageLayerCompatCall(node, target);
    case "tile-layer":
      return isSafeTileLayerCompatCall(node, target);
    case "route-layer":
      return isSafeRouteLayerCompatCall(node);
    case "route-task":
      return isSafeRouteTaskCompatCall(node);
    case "basemap":
      return isSafeBasemapCompatCall(node);
    case "map":
      return isSafeMapCompatCall(node, target);
    case "map-view":
      return isSafeMapViewCompatCall(node, target);
    case "scene-view":
      return isSafeSceneViewCompatCall(node);
    case "web-map":
      return isSafeWebMapCompatCall(node);
    case "layer-list":
      return isSafeLayerListCompatCall(node);
    case "table-list-widget":
      return isSafeTableListWidgetCompatCall(node);
    case "feature-widget":
      return isSafeFeatureWidgetCompatCall(node);
    case "feature-templates-widget":
      return isSafeFeatureTemplatesWidgetCompatCall(node);
    case "feature-form-widget":
      return isSafeFeatureFormWidgetCompatCall(node);
    case "feature-table-widget":
      return isSafeFeatureTableWidgetCompatCall(node);
    case "feature-set":
      return isSafeFeatureSetCompatCall(node);
    case "legend-widget":
      return isSafeLegendWidgetCompatCall(node);
    case "popup-widget":
      return isSafePopupWidgetCompatCall(node);
    case "popup-template":
      return isSafePopupTemplateCompatCall(node);
    case "swipe-widget":
      return isSafeSwipeWidgetCompatCall(node);
    case "print-widget":
      return isSafePrintWidgetCompatCall(node);
    case "home-widget":
      return isSafeHomeWidgetCompatCall(node);
    case "basemap-toggle-widget":
      return isSafeBasemapToggleWidgetCompatCall(node);
    case "locate-widget":
      return isSafeLocateWidgetCompatCall(node);
    case "scale-bar-widget":
      return isSafeScaleBarWidgetCompatCall(node);
    case "search-widget":
      return isSafeSearchWidgetCompatCall(node);
    case "basemap-layer-list-widget":
      return isSafeBasemapLayerListWidgetCompatCall(node);
    case "basemap-gallery-widget":
      return isSafeBasemapGalleryWidgetCompatCall(node);
    case "expand-widget":
      return isSafeExpandWidgetCompatCall(node);
    case "compass-widget":
      return isSafeCompassWidgetCompatCall(node);
    case "bookmarks-widget":
      return isSafeBookmarksWidgetCompatCall(node);
    case "fullscreen-widget":
      return isSafeFullscreenWidgetCompatCall(node);
    case "zoom-widget":
      return isSafeZoomWidgetCompatCall(node);
    case "attribution-widget":
      return isSafeAttributionWidgetCompatCall(node);
    case "sketch-widget":
      return isSafeSketchWidgetCompatCall(node);
    case "editor-widget":
      return isSafeEditorWidgetCompatCall(node);
    case "track-widget":
      return isSafeTrackWidgetCompatCall(node);
    case "distance-measurement-2d-widget":
      return isSafeDistanceMeasurement2dWidgetCompatCall(node);
    case "area-measurement-2d-widget":
      return isSafeAreaMeasurement2dWidgetCompatCall(node);
    case "measurement-widget":
      return isSafeMeasurementWidgetCompatCall(node);
    case "time-slider-widget":
      return isSafeTimeSliderWidgetCompatCall(node);
    case "directions-widget":
      return isSafeDirectionsWidgetCompatCall(node);
    case "coordinate-conversion-widget":
      return isSafeCoordinateConversionWidgetCompatCall(node);
    case "query":
      return isSafeQueryCompatCall(node);
    case "oauth-info":
      return isSafeOAuthInfoCompatCall(node);
    case "identity-manager":
      return {
        ok: false,
        reason: "IdentityManager is not a constructor and requires import-based migration.",
      };
    case "client-request":
      return {
        ok: false,
        reason: "esriRequest is not a constructor and requires import-based migration.",
      };
    case "client-config":
      return {
        ok: false,
        reason: "esriConfig is not a constructor and requires import-based migration.",
      };
    case "reactive-utils":
      return {
        ok: false,
        reason: "ReactiveUtils is not a constructor and requires import-based migration.",
      };
    case "geometry-engine":
      return {
        ok: false,
        reason: "geometryEngine is not a constructor and requires import-based migration.",
      };
    case "locator":
      return isSafeAllowedPropertiesCall(node, "Locator", LOCATOR_ALLOWED_PROPS);
    case "locator-search-source":
      return isSafeAllowedPropertiesCall(node, "LocatorSearchSource", LOCATOR_SEARCH_SOURCE_ALLOWED_PROPS);
    case "feature-filter":
      return isSafeAllowedPropertiesCall(node, "FeatureFilter", FEATURE_FILTER_ALLOWED_PROPS);
    case "feature-effect":
      return isSafeAllowedPropertiesCall(node, "FeatureEffect", FEATURE_EFFECT_ALLOWED_PROPS);
    case "vector-tile-layer":
      return isSafeAllowedPropertiesCall(node, "VectorTileLayer", VECTOR_TILE_LAYER_ALLOWED_PROPS);
    case "geojson-layer":
      return isSafeAllowedPropertiesCall(node, "GeoJSONLayer", GEOJSON_LAYER_ALLOWED_PROPS);
    case "wms-layer":
      return isSafeAllowedPropertiesCall(node, "WMSLayer", WMS_LAYER_ALLOWED_PROPS);
    case "wfs-layer":
      return isSafeAllowedPropertiesCall(node, "WFSLayer", WFS_LAYER_ALLOWED_PROPS);
    case "imagery-layer":
      return isSafeAllowedPropertiesCall(node, "ImageryLayer", IMAGERY_LAYER_ALLOWED_PROPS);
    default:
      return { ok: false, reason: "Unsupported ArcGIS constructor usage." };
  }
}
