import ts from "typescript";
import { collectUnsupportedPropertyNames, isAssignableObjectProperty } from "./emitter.js";

export function isSafeBasemapLayerListWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "BasemapLayerList constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "BasemapLayerList constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "autoRefresh"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "BasemapLayerList options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `BasemapLayerList options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeBasemapGalleryWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "BasemapGallery constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "BasemapGallery constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "source", "autoRefresh"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "BasemapGallery options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `BasemapGallery options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeExpandWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Expand constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Expand constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "content", "expanded", "mode", "group"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Expand options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Expand options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeCompassWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Compass constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Compass constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Compass options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Compass options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeBookmarksWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Bookmarks constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Bookmarks constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "bookmarks"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Bookmarks options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Bookmarks options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFullscreenWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Fullscreen constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Fullscreen constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "element"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Fullscreen options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Fullscreen options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeZoomWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Zoom constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Zoom constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "layout"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Zoom options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Zoom options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeAttributionWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Attribution constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Attribution constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "itemDelimiter", "attributions"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Attribution options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Attribution options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSketchWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Sketch constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Sketch constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "layer",
    "container",
    "creationMode",
    "updateOnGraphicClick",
    "defaultCreateOptions",
    "defaultUpdateOptions",
    "snappingOptions",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Sketch options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Sketch options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeEditorWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Editor constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Editor constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "container",
    "layerInfos",
    "allowedWorkflows",
    "supportingWidgetDefaults",
    "snappingOptions",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Editor options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Editor options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeTrackWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Track constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Track constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "container",
    "tracking",
    "goToLocationEnabled",
    "useHeadingEnabled",
    "rotationEnabled",
    "scale",
    "trackProvider",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Track options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Track options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeDistanceMeasurement2dWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "DistanceMeasurement2D constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "DistanceMeasurement2D constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "unit"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason:
          "DistanceMeasurement2D options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `DistanceMeasurement2D options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeAreaMeasurement2dWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "AreaMeasurement2D constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "AreaMeasurement2D constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "unit"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "AreaMeasurement2D options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `AreaMeasurement2D options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeMeasurementWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Measurement constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Measurement constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "activeTool", "linearUnit", "areaUnit"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Measurement options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Measurement options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeTimeSliderWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "TimeSlider constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "TimeSlider constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "fullTimeExtent", "timeExtent", "stops", "mode", "loop", "playRate"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "TimeSlider options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `TimeSlider options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeDirectionsWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Directions constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Directions constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "container",
    "layer",
    "routeProvider",
    "stops",
    "useDefaultRouteLayer",
    "showSaveAsButton",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Directions options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Directions options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeCoordinateConversionWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "CoordinateConversion constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "CoordinateConversion constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "formats", "mode", "multipleConversionsEnabled"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason:
          "CoordinateConversion options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `CoordinateConversion options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}
