import ts from "typescript";
import {
  type CompatCallValidationResult,
  collectUnsupportedPropertyNames,
  getObjectPropertyName,
  isAssignableObjectProperty,
  validateSingleOptionsCompatCall,
} from "./emitter.js";
import type { CodemodTarget } from "./types.js";

const MAP_IMAGE_LAYER_ALLOWED: Readonly<Record<CodemodTarget, ReadonlySet<string>>> = {
  "honua-compat": new Set([
    "url",
    "id",
    "title",
    "sublayers",
    "opacity",
    "visible",
    "minScale",
    "maxScale",
    "listMode",
    "legendEnabled",
    "client",
  ]),
  "honua-maplibre": new Set([
    "url",
    "id",
    "title",
    "sublayers",
    "layers",
    "dpi",
    "format",
    "transparent",
    "opacity",
    "visible",
    "minScale",
    "maxScale",
    "attribution",
    "paint",
    "layout",
  ]),
  "esri-leaflet": new Set(["url", "sublayers", "opacity", "visible"]),
};

const TILE_LAYER_ALLOWED: Readonly<Record<CodemodTarget, ReadonlySet<string>>> = {
  "honua-compat": new Set(["url", "id", "title", "opacity", "visible", "minScale", "maxScale", "listMode", "client"]),
  "honua-maplibre": new Set([
    "url",
    "id",
    "title",
    "opacity",
    "visible",
    "minScale",
    "maxScale",
    "attribution",
    "paint",
    "layout",
    "tileSize",
  ]),
  "esri-leaflet": new Set(["url", "opacity", "visible"]),
};

function validateRequiredUrlServiceLayerCall(
  node: ts.NewExpression,
  className: string,
  allowed: ReadonlySet<string>,
): CompatCallValidationResult {
  const args = node.arguments;
  if (!args || args.length !== 1) {
    return { ok: false, reason: `${className} constructor is not a single object-literal argument.` };
  }
  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { ok: false, reason: `${className} constructor argument is not an object literal.` };
  }
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: `${className} options contain spread/method/computed property syntax; requires manual migration.`,
      };
    }
  }
  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `${className} options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }
  const hasUrlOption = arg.properties.some((p) => getObjectPropertyName(p) === "url");
  if (!hasUrlOption) {
    return { ok: false, reason: `${className} options missing required url property; requires manual migration.` };
  }
  return { ok: true };
}

export function isSafeMapImageLayerCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): CompatCallValidationResult {
  return validateRequiredUrlServiceLayerCall(node, "MapImageLayer", MAP_IMAGE_LAYER_ALLOWED[target]);
}

export function isSafeTileLayerCompatCall(node: ts.NewExpression, target: CodemodTarget): CompatCallValidationResult {
  return validateRequiredUrlServiceLayerCall(node, "TileLayer", TILE_LAYER_ALLOWED[target]);
}

const GRAPHICS_LAYER_ALLOWED = new Set(["graphics", "id", "title", "visible", "opacity", "listMode"]);
const GROUP_LAYER_ALLOWED = new Set(["layers", "id", "title", "visible", "opacity", "listMode", "visibilityMode"]);
const MAP_MAPLIBRE_ALLOWED = new Set(["basemap", "layers", "name", "center", "zoom"]);
const MAP_COMPAT_ALLOWED = new Set(["basemap", "layers", "ground", "tables", "portalItem", "spatialReference"]);
const MAP_VIEW_MAPLIBRE_ALLOWED = new Set(["map", "style", "container", "center", "zoom", "bearing", "pitch"]);
const MAP_VIEW_COMPAT_ALLOWED = new Set([
  "map",
  "container",
  "center",
  "zoom",
  "scale",
  "rotation",
  "extent",
  "constraints",
  "padding",
  "highlightOptions",
  "spatialReference",
  "popup",
  "popupEnabled",
  "ui",
]);
const WEB_MAP_ALLOWED = new Set(["portalItem", "basemap", "layers", "ground", "tables", "spatialReference"]);
const SCENE_VIEW_ALLOWED = new Set([
  "map",
  "container",
  "center",
  "zoom",
  "scale",
  "rotation",
  "extent",
  "constraints",
  "padding",
  "highlightOptions",
  "spatialReference",
  "popup",
  "camera",
  "qualityProfile",
  "viewingMode",
]);

export function isSafeGraphicsLayerCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "GraphicsLayer", allowed: GRAPHICS_LAYER_ALLOWED });
}

export function isSafeGroupLayerCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "GroupLayer", allowed: GROUP_LAYER_ALLOWED });
}

export function isSafeMapCompatCall(node: ts.NewExpression, target: CodemodTarget): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "Map",
    allowed: target === "honua-maplibre" ? MAP_MAPLIBRE_ALLOWED : MAP_COMPAT_ALLOWED,
  });
}

export function isSafeMapViewCompatCall(node: ts.NewExpression, target: CodemodTarget): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "MapView",
    allowed: target === "honua-maplibre" ? MAP_VIEW_MAPLIBRE_ALLOWED : MAP_VIEW_COMPAT_ALLOWED,
    extraCheck: (arg) => {
      const uiIssue = collectMapViewUiIssue(arg);
      return uiIssue ? { ok: false, reason: uiIssue } : { ok: true };
    },
  });
}

const DEFAULT_MAP_VIEW_UI = new Set(["zoom", "attribution", "compass"]);

function collectMapViewUiIssue(arg: ts.ObjectLiteralExpression): string | undefined {
  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property) || getObjectPropertyName(property) !== "ui") continue;
    if (!ts.isObjectLiteralExpression(property.initializer)) {
      return "MapView ui option is not an object literal; requires manual migration.";
    }
    const issue = validateMapViewUiObject(property.initializer);
    if (issue) return issue;
  }
  return undefined;
}

function validateMapViewUiObject(ui: ts.ObjectLiteralExpression): string | undefined {
  for (const uiProperty of ui.properties) {
    if (!isAssignableObjectProperty(uiProperty)) {
      return "MapView ui options contain spread/method/computed property syntax; requires manual migration.";
    }
    if (getObjectPropertyName(uiProperty) !== "components") {
      return `MapView ui options include unsupported properties: ${getObjectPropertyName(uiProperty)}; requires manual migration.`;
    }
    if (!ts.isPropertyAssignment(uiProperty) || !isKnownDefaultUiComponents(uiProperty.initializer)) {
      return "MapView ui.components is not a list of zoom, attribution, or compass; requires manual migration.";
    }
  }
  return undefined;
}

function isKnownDefaultUiComponents(expression: ts.Expression): boolean {
  const value = ts.isParenthesizedExpression(expression) ? expression.expression : expression;
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.every(
      (element) => element !== undefined && ts.isStringLiteral(element) && DEFAULT_MAP_VIEW_UI.has(element.text),
    );
  }
  if (ts.isConditionalExpression(value)) {
    return isKnownDefaultUiComponents(value.whenTrue) && isKnownDefaultUiComponents(value.whenFalse);
  }
  return false;
}

export function isSafeWebMapCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "WebMap", allowed: WEB_MAP_ALLOWED });
}

export function isSafeSceneViewCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "SceneView", allowed: SCENE_VIEW_ALLOWED });
}
