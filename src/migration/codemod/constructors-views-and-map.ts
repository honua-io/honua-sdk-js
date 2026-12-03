import ts from "typescript";
import { collectUnsupportedPropertyNames, getObjectPropertyName, isAssignableObjectProperty } from "./emitter.js";
import type { CodemodTarget } from "./types.js";

export function isSafeMapImageLayerCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length !== 1) {
    return {
      ok: false,
      reason: "MapImageLayer constructor is not a single object-literal argument.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "MapImageLayer constructor argument is not an object literal.",
    };
  }

  let hasUrlOption = false;
  const allowed =
    target === "honua-compat"
      ? new Set([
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
        ])
      : target === "honua-maplibre"
        ? new Set([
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
          ])
        : new Set(["url", "sublayers", "opacity", "visible"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "MapImageLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }

    const name = getObjectPropertyName(property);
    if (name === "url") {
      hasUrlOption = true;
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `MapImageLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  if (!hasUrlOption) {
    return {
      ok: false,
      reason: "MapImageLayer options missing required url property; requires manual migration.",
    };
  }

  return { ok: true };
}

export function isSafeTileLayerCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length !== 1) {
    return {
      ok: false,
      reason: "TileLayer constructor is not a single object-literal argument.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "TileLayer constructor argument is not an object literal.",
    };
  }

  let hasUrlOption = false;
  const allowed =
    target === "honua-compat"
      ? new Set(["url", "id", "title", "opacity", "visible", "minScale", "maxScale", "listMode", "client"])
      : target === "honua-maplibre"
        ? new Set([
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
          ])
        : new Set(["url", "opacity", "visible"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "TileLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }

    const name = getObjectPropertyName(property);
    if (name === "url") {
      hasUrlOption = true;
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `TileLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  if (!hasUrlOption) {
    return {
      ok: false,
      reason: "TileLayer options missing required url property; requires manual migration.",
    };
  }

  return { ok: true };
}

export function isSafeGraphicsLayerCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "GraphicsLayer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "GraphicsLayer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["graphics", "id", "title", "visible", "opacity", "listMode"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "GraphicsLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `GraphicsLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeGroupLayerCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "GroupLayer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "GroupLayer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["layers", "id", "title", "visible", "opacity", "listMode", "visibilityMode"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "GroupLayer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `GroupLayer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeMapCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Map constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Map constructor argument is not an object literal.",
    };
  }

  const allowed =
    target === "honua-maplibre"
      ? new Set(["basemap", "layers", "name", "center", "zoom"])
      : new Set(["basemap", "layers", "ground", "tables", "portalItem", "spatialReference"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Map options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Map options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeMapViewCompatCall(
  node: ts.NewExpression,
  target: CodemodTarget,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "MapView constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "MapView constructor argument is not an object literal.",
    };
  }

  const allowed =
    target === "honua-maplibre"
      ? new Set(["map", "style", "container", "center", "zoom", "bearing", "pitch"])
      : new Set([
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
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "MapView options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `MapView options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  const uiIssue = collectMapViewUiIssue(arg);
  if (uiIssue) {
    return { ok: false, reason: uiIssue };
  }

  return { ok: true };
}

const DEFAULT_MAP_VIEW_UI = new Set(["zoom", "attribution", "compass"]);

function collectMapViewUiIssue(arg: ts.ObjectLiteralExpression): string | undefined {
  for (const property of arg.properties) {
    if (!ts.isPropertyAssignment(property) || getObjectPropertyName(property) !== "ui") {
      continue;
    }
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

export function isSafeWebMapCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "WebMap constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "WebMap constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["portalItem", "basemap", "layers", "ground", "tables", "spatialReference"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "WebMap options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `WebMap options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSceneViewCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SceneView constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SceneView constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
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
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SceneView options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SceneView options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}
