import ts from "typescript";
import {
  type CompatCallValidationResult,
  collectUnsupportedPropertyNames,
  getObjectPropertyName,
  isAssignableObjectProperty,
  validateSingleOptionsCompatCall,
} from "./emitter.js";
import {
  type CodemodTarget,
  FEATURE_LAYER_POPUP_FIELD_INFO_FORMAT_REASON,
  FEATURE_LAYER_RENDERER_FIELD_CASE_REASON,
} from "./types.js";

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
): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: displayName, allowed });
}

const ROUTE_LAYER_ALLOWED = new Set([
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
const ROUTE_TASK_ALLOWED = new Set(["url", "apiKey", "requestOptions"]);
const BASEMAP_ALLOWED = new Set(["id", "title", "baseLayers", "referenceLayers", "portalItem"]);
const GRAPHIC_ALLOWED = new Set(["geometry", "symbol", "attributes", "popupTemplate", "layer"]);
const POINT_ALLOWED = new Set(["x", "y", "z", "m", "longitude", "latitude", "spatialReference"]);
const POLYLINE_ALLOWED = new Set(["paths", "spatialReference", "hasZ", "hasM"]);
const POLYGON_ALLOWED = new Set(["rings", "spatialReference", "hasZ", "hasM"]);
const EXTENT_ALLOWED = new Set(["xmin", "ymin", "xmax", "ymax", "zmin", "zmax", "mmin", "mmax", "spatialReference"]);

export function isSafeRouteLayerCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "RouteLayer", allowed: ROUTE_LAYER_ALLOWED });
}

export function isSafeRouteTaskCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  const args = node.arguments;
  if (!args || args.length === 0) return { ok: true };
  if (args.length === 1 && (ts.isStringLiteral(args[0]) || ts.isNoSubstitutionTemplateLiteral(args[0]))) {
    return { ok: true };
  }
  if (args.length === 1 && !ts.isObjectLiteralExpression(args[0])) {
    return { ok: false, reason: "RouteTask constructor argument is not an object literal or string literal." };
  }
  return validateSingleOptionsCompatCall(node, { className: "RouteTask", allowed: ROUTE_TASK_ALLOWED });
}

export function isSafeBasemapCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Basemap", allowed: BASEMAP_ALLOWED });
}

const FEATURE_LAYER_ALLOWED_BY_TARGET: Readonly<Record<CodemodTarget, ReadonlySet<string>>> = {
  "honua-compat": new Set([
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
  ]),
  "honua-maplibre": new Set([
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
  ]),
  "esri-leaflet": new Set(["url", "outFields", "definitionExpression"]),
};

export function isSafeFeatureLayerCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): CompatCallValidationResult {
  const args = node.arguments;
  if (!args || args.length !== 1) {
    return { ok: false, reason: "FeatureLayer constructor is not a single object-literal argument." };
  }
  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { ok: false, reason: "FeatureLayer constructor argument is not an object literal." };
  }
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }
  const unsupported = collectUnsupportedPropertyNames(arg, FEATURE_LAYER_ALLOWED_BY_TARGET[target]);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }
  const hasUrlOrSource = arg.properties.some((p) => {
    const name = getObjectPropertyName(p);
    return name === "url" || name === "source";
  });
  if (!hasUrlOrSource) {
    return {
      ok: false,
      reason: "FeatureLayer options missing required url or source property; requires manual migration.",
    };
  }
  const propertyValueIssue = collectFeatureLayerPropertyValueIssue(arg);
  return propertyValueIssue ? { ok: false, reason: propertyValueIssue } : { ok: true };
}

function collectFeatureLayerPropertyValueIssue(arg: ts.ObjectLiteralExpression): string | undefined {
  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) continue;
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
    if (!ts.isPropertyAssignment(rendererProp) || getObjectPropertyName(rendererProp) !== "field") continue;
    const init = rendererProp.initializer;
    if ((ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) && /[A-Z]/.test(init.text)) {
      return true;
    }
  }
  return false;
}

function hasPopupFieldInfoFunctionFormat(popupTemplate: ts.ObjectLiteralExpression): boolean {
  for (const popupProp of popupTemplate.properties) {
    if (!ts.isPropertyAssignment(popupProp) || getObjectPropertyName(popupProp) !== "content") continue;
    if (ts.isArrayLiteralExpression(popupProp.initializer) && contentListHasFunctionFormat(popupProp.initializer)) {
      return true;
    }
  }
  return false;
}

function contentListHasFunctionFormat(contentList: ts.ArrayLiteralExpression): boolean {
  for (const element of contentList.elements) {
    if (!ts.isObjectLiteralExpression(element) || readStringPropertyText(element, "type") !== "fields") continue;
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
    if (!ts.isPropertyAssignment(property) || getObjectPropertyName(property) !== propertyName) continue;
    if (ts.isStringLiteral(property.initializer) || ts.isNoSubstitutionTemplateLiteral(property.initializer)) {
      return property.initializer.text;
    }
  }
  return undefined;
}

export function isSafeGraphicCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Graphic", allowed: GRAPHIC_ALLOWED });
}

export function isSafePointGeometryCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Point", allowed: POINT_ALLOWED });
}

export function isSafePolylineGeometryCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Polyline", allowed: POLYLINE_ALLOWED });
}

export function isSafePolygonGeometryCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Polygon", allowed: POLYGON_ALLOWED });
}

export function isSafeExtentGeometryCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Extent", allowed: EXTENT_ALLOWED });
}
