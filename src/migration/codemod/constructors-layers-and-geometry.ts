import ts from "typescript";
import { collectUnsupportedPropertyNames, getObjectPropertyName, isAssignableObjectProperty } from "./emitter.js";
import {
  type CodemodTarget,
  FEATURE_LAYER_POPUP_FIELD_INFO_FORMAT_REASON,
  FEATURE_LAYER_RENDERER_FIELD_CASE_REASON,
} from "./types.js";

// LocatorCompat carries `url`/`apiKey`/`requestOptions` for constructor parity
// (diagnostics only) and executes through a caller-supplied geocoding provider.
// ArcGIS locator options that bias or filter results server-side (`categories`,
// `countryCode`, `searchExtent`, `outFields`) are deliberately absent: they are
// per-call parameters on the shim, so a constructor-level use must stay manual.
export const LOCATOR_ALLOWED_PROPS = new Set(["url", "apiKey", "requestOptions", "provider", "capabilityPolicy"]);

export const LOCATOR_SEARCH_SOURCE_ALLOWED_PROPS = new Set([
  "url",
  "locator",
  "provider",
  "name",
  "placeholder",
  "maxResults",
  "maxSuggestions",
  "countryCode",
  "outFields",
]);

export const FEATURE_FILTER_ALLOWED_PROPS = new Set([
  "where",
  "objectIds",
  "geometry",
  "spatialRelationship",
  "distance",
  "units",
  "timeExtent",
]);

export const FEATURE_EFFECT_ALLOWED_PROPS = new Set([
  "filter",
  "includedEffect",
  "excludedEffect",
  "excludedLabelsVisible",
]);

export const VECTOR_TILE_LAYER_ALLOWED_PROPS = new Set([
  "url",
  "style",
  "id",
  "title",
  "opacity",
  "visible",
  "minScale",
  "maxScale",
  "listMode",
]);

export const GEOJSON_LAYER_ALLOWED_PROPS = new Set([
  "url",
  "data",
  "id",
  "title",
  "opacity",
  "visible",
  "minScale",
  "maxScale",
  "listMode",
  "renderer",
  "popupTemplate",
  "outFields",
  "objectIdField",
  "fields",
  "geometryType",
  "spatialReference",
]);

export const WMS_LAYER_ALLOWED_PROPS = new Set([
  "url",
  "sublayers",
  "version",
  "spatialReference",
  "imageFormat",
  "id",
  "title",
  "opacity",
  "visible",
  "customLayerParameters",
  "customParameters",
  "listMode",
]);

export const WFS_LAYER_ALLOWED_PROPS = new Set([
  "url",
  "name",
  "version",
  "id",
  "title",
  "opacity",
  "visible",
  "listMode",
  "outFields",
  "customParameters",
  "spatialReference",
]);

export const IMAGERY_LAYER_ALLOWED_PROPS = new Set([
  "url",
  "id",
  "title",
  "opacity",
  "visible",
  "listMode",
  "format",
  "pixelType",
  "bandIds",
  "renderingRule",
  "mosaicRule",
]);

export function isSafeAllowedPropertiesCall(
  node: ts.NewExpression,
  displayName: string,
  allowed: ReadonlySet<string>,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) return { ok: true };
  if (args.length !== 1) {
    return {
      ok: false,
      reason: `${displayName} constructor has more than one argument; requires manual migration.`,
    };
  }
  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { ok: false, reason: `${displayName} constructor argument is not an object literal.` };
  }
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: `${displayName} options contain spread/method/computed property syntax; requires manual migration.`,
      };
    }
  }
  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `${displayName} options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }
  return { ok: true };
}

export function isSafeRouteLayerCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "RouteLayer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "RouteLayer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "id",
    "title",
    "url",
    "visible",
    "opacity",
    "listMode",
    "stops",
    "autoSolve",
    "routeProvider",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "RouteLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `RouteLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeRouteTaskCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "RouteTask constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
    return { ok: true };
  }
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "RouteTask constructor argument is not an object literal or string literal.",
    };
  }

  const allowed = new Set(["url", "apiKey", "requestOptions"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "RouteTask options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `RouteTask options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeBasemapCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Basemap constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Basemap constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["id", "title", "baseLayers", "referenceLayers", "portalItem"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Basemap options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Basemap options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureLayerCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length !== 1) {
    return {
      ok: false,
      reason: "FeatureLayer constructor is not a single object-literal argument.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "FeatureLayer constructor argument is not an object literal.",
    };
  }

  let hasUrlOption = false;
  let hasSourceOption = false;
  const allowed =
    target === "honua-compat"
      ? new Set([
          "url",
          "id",
          "title",
          "outFields",
          "definitionExpression",
          "renderer",
          "popupTemplate",
          "labelingInfo",
          "labelsVisible",
          "opacity",
          "visible",
          "minScale",
          "maxScale",
          "legendEnabled",
          "listMode",
          "client",
          "maxAttachmentBytes",
          "source",
          "objectIdField",
          "fields",
          "geometryType",
        ])
      : target === "honua-maplibre"
        ? new Set([
            "url",
            "id",
            "title",
            "outFields",
            "definitionExpression",
            "returnGeometry",
            "outSR",
            "opacity",
            "visible",
            "minScale",
            "maxScale",
            "attribution",
            "paint",
            "layout",
            "layerType",
          ])
        : new Set(["url", "outFields", "definitionExpression"]);

  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }

    const name = getObjectPropertyName(property);
    if (name === "url") {
      hasUrlOption = true;
    }
    if (name === "source") {
      hasSourceOption = true;
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  if (!hasUrlOption && !hasSourceOption) {
    return {
      ok: false,
      reason: "FeatureLayer options missing required url or source property; requires manual migration.",
    };
  }

  const propertyValueIssue = collectFeatureLayerPropertyValueIssue(arg);
  if (propertyValueIssue) {
    return { ok: false, reason: propertyValueIssue };
  }

  return { ok: true };
}

/**
 * Inspect a FeatureLayer constructor option literal for Honua-divergent
 * property values that the codemod cannot transform deterministically:
 * - `renderer.field` containing any uppercase character (Honua expects
 *   lowercase field names).
 * - `popupTemplate.content` arrays containing a `{ type: "fields", fieldInfos:
 *   [{ format: (v) => ... }] }` entry, since arrow-function field formatters
 *   need manual translation.
 *
 * Returns a manual-TODO reason string when one of these divergences is found,
 * otherwise undefined.
 */
function collectFeatureLayerPropertyValueIssue(arg: ts.ObjectLiteralExpression): string | undefined {
  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) {
      continue;
    }
    const name = getObjectPropertyName(property);
    if (name === "renderer" && hasUppercaseRendererField(property.initializer)) {
      return FEATURE_LAYER_RENDERER_FIELD_CASE_REASON;
    }
    if (name === "popupTemplate" && hasPopupFieldInfoFunctionFormat(property.initializer)) {
      return FEATURE_LAYER_POPUP_FIELD_INFO_FORMAT_REASON;
    }
  }
  return undefined;
}

function hasUppercaseRendererField(renderer: ts.ObjectLiteralExpression): boolean {
  for (const rendererProp of renderer.properties) {
    if (!ts.isPropertyAssignment(rendererProp) || getObjectPropertyName(rendererProp) !== "field") {
      continue;
    }
    const init = rendererProp.initializer;
    if ((ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) && /[A-Z]/.test(init.text)) {
      return true;
    }
  }
  return false;
}

function hasPopupFieldInfoFunctionFormat(popupTemplate: ts.ObjectLiteralExpression): boolean {
  for (const popupProp of popupTemplate.properties) {
    if (!ts.isPropertyAssignment(popupProp) || getObjectPropertyName(popupProp) !== "content") {
      continue;
    }
    if (ts.isArrayLiteralExpression(popupProp.initializer) && contentListHasFunctionFormat(popupProp.initializer)) {
      return true;
    }
  }
  return false;
}

function contentListHasFunctionFormat(contentList: ts.ArrayLiteralExpression): boolean {
  for (const element of contentList.elements) {
    if (!ts.isObjectLiteralExpression(element) || readStringPropertyText(element, "type") !== "fields") {
      continue;
    }
    const fieldInfosProp = element.properties.find(
      (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && getObjectPropertyName(p) === "fieldInfos",
    );
    if (
      fieldInfosProp &&
      ts.isArrayLiteralExpression(fieldInfosProp.initializer) &&
      fieldInfosHaveFunctionFormat(fieldInfosProp.initializer)
    ) {
      return true;
    }
  }
  return false;
}

function fieldInfosHaveFunctionFormat(fieldInfos: ts.ArrayLiteralExpression): boolean {
  for (const info of fieldInfos.elements) {
    if (!ts.isObjectLiteralExpression(info)) continue;
    const formatProp = info.properties.find(
      (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && getObjectPropertyName(p) === "format",
    );
    if (formatProp && (ts.isArrowFunction(formatProp.initializer) || ts.isFunctionExpression(formatProp.initializer))) {
      return true;
    }
  }
  return false;
}

function readStringPropertyText(literal: ts.ObjectLiteralExpression, propertyName: string): string | undefined {
  for (const property of literal.properties) {
    if (!ts.isPropertyAssignment(property)) {
      continue;
    }
    if (getObjectPropertyName(property) !== propertyName) {
      continue;
    }
    if (ts.isStringLiteral(property.initializer) || ts.isNoSubstitutionTemplateLiteral(property.initializer)) {
      return property.initializer.text;
    }
  }
  return undefined;
}

export function isSafeGraphicCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Graphic constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Graphic constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["geometry", "symbol", "attributes", "popupTemplate", "layer"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Graphic options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Graphic options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePointGeometryCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Point constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Point constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["x", "y", "z", "m", "longitude", "latitude", "spatialReference"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Point options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Point options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePolylineGeometryCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Polyline constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Polyline constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["paths", "spatialReference", "hasZ", "hasM"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Polyline options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Polyline options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePolygonGeometryCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Polygon constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Polygon constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["rings", "spatialReference", "hasZ", "hasM"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Polygon options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Polygon options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeExtentGeometryCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Extent constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Extent constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["xmin", "ymin", "xmax", "ymax", "zmin", "zmax", "mmin", "mmax", "spatialReference"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Extent options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Extent options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}
