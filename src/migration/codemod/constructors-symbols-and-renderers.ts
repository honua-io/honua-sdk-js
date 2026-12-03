import ts from "typescript";
import { collectUnsupportedPropertyNames, isAssignableObjectProperty } from "./emitter.js";

export function isSafeSpatialReferenceCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SpatialReference constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SpatialReference constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["wkid", "latestWkid", "wkt", "vcsWkid", "latestVcsWkid"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SpatialReference options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SpatialReference options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeColorCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Color constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (ts.isStringLiteralLike(arg) || ts.isArrayLiteralExpression(arg) || ts.isObjectLiteralExpression(arg)) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: "Color constructor argument is not a string/array/object literal.",
  };
}

export function isSafeSimpleLineSymbolCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SimpleLineSymbol constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SimpleLineSymbol constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["style", "color", "width"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SimpleLineSymbol options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SimpleLineSymbol options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSimpleMarkerSymbolCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SimpleMarkerSymbol constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SimpleMarkerSymbol constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["style", "color", "size", "outline"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SimpleMarkerSymbol options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SimpleMarkerSymbol options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePictureMarkerSymbolCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "PictureMarkerSymbol constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "PictureMarkerSymbol constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["url", "width", "height", "xoffset", "yoffset", "angle", "opacity"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason:
          "PictureMarkerSymbol options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `PictureMarkerSymbol options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeTextSymbolCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "TextSymbol constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "TextSymbol constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["text", "color", "haloColor", "haloSize", "font", "xoffset", "yoffset", "angle"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "TextSymbol options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `TextSymbol options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeLabelClassCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "LabelClass constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "LabelClass constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["labelExpressionInfo", "symbol", "where", "minScale", "maxScale"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "LabelClass options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `LabelClass options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSimpleFillSymbolCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SimpleFillSymbol constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SimpleFillSymbol constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["style", "color", "outline"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SimpleFillSymbol options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SimpleFillSymbol options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeClassBreaksRendererCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "ClassBreaksRenderer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "ClassBreaksRenderer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "field",
    "normalizationField",
    "normalizationTotal",
    "minValue",
    "defaultSymbol",
    "defaultLabel",
    "legendOptions",
    "valueExpression",
    "valueExpressionTitle",
    "classBreakInfos",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason:
          "ClassBreaksRenderer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `ClassBreaksRenderer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSimpleRendererCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "SimpleRenderer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "SimpleRenderer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["symbol", "label", "description", "visualVariables"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "SimpleRenderer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `SimpleRenderer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeUniqueValueRendererCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "UniqueValueRenderer constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "UniqueValueRenderer constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["field", "field2", "field3", "defaultSymbol", "defaultLabel", "uniqueValueInfos"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason:
          "UniqueValueRenderer options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `UniqueValueRenderer options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}
