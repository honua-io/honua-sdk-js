import ts from "typescript";
import { type CompatCallValidationResult, validateSingleOptionsCompatCall } from "./emitter.js";

const SPATIAL_REFERENCE_ALLOWED = new Set(["wkid", "latestWkid", "wkt", "vcsWkid", "latestVcsWkid"]);
const SIMPLE_LINE_SYMBOL_ALLOWED = new Set(["style", "color", "width"]);
const SIMPLE_MARKER_SYMBOL_ALLOWED = new Set(["style", "color", "size", "outline"]);
const PICTURE_MARKER_SYMBOL_ALLOWED = new Set(["url", "width", "height", "xoffset", "yoffset", "angle", "opacity"]);
const TEXT_SYMBOL_ALLOWED = new Set(["text", "color", "haloColor", "haloSize", "font", "xoffset", "yoffset", "angle"]);
const LABEL_CLASS_ALLOWED = new Set(["labelExpressionInfo", "symbol", "where", "minScale", "maxScale"]);
const SIMPLE_FILL_SYMBOL_ALLOWED = new Set(["style", "color", "outline"]);
const CLASS_BREAKS_RENDERER_ALLOWED = new Set([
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
const SIMPLE_RENDERER_ALLOWED = new Set(["symbol", "label", "description", "visualVariables"]);
const UNIQUE_VALUE_RENDERER_ALLOWED = new Set([
  "field",
  "field2",
  "field3",
  "defaultSymbol",
  "defaultLabel",
  "uniqueValueInfos",
]);

export function isSafeSpatialReferenceCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "SpatialReference", allowed: SPATIAL_REFERENCE_ALLOWED });
}

export function isSafeColorCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  const args = node.arguments;
  if (!args || args.length === 0) return { ok: true };
  if (args.length !== 1) {
    return { ok: false, reason: "Color constructor has more than one argument; requires manual migration." };
  }
  const [arg] = args;
  if (ts.isStringLiteralLike(arg) || ts.isArrayLiteralExpression(arg) || ts.isObjectLiteralExpression(arg)) {
    return { ok: true };
  }
  return { ok: false, reason: "Color constructor argument is not a string/array/object literal." };
}

export function isSafeSimpleLineSymbolCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "SimpleLineSymbol", allowed: SIMPLE_LINE_SYMBOL_ALLOWED });
}

export function isSafeSimpleMarkerSymbolCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "SimpleMarkerSymbol",
    allowed: SIMPLE_MARKER_SYMBOL_ALLOWED,
  });
}

export function isSafePictureMarkerSymbolCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "PictureMarkerSymbol",
    allowed: PICTURE_MARKER_SYMBOL_ALLOWED,
  });
}

export function isSafeTextSymbolCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "TextSymbol", allowed: TEXT_SYMBOL_ALLOWED });
}

export function isSafeLabelClassCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "LabelClass", allowed: LABEL_CLASS_ALLOWED });
}

export function isSafeSimpleFillSymbolCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "SimpleFillSymbol", allowed: SIMPLE_FILL_SYMBOL_ALLOWED });
}

export function isSafeClassBreaksRendererCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "ClassBreaksRenderer",
    allowed: CLASS_BREAKS_RENDERER_ALLOWED,
  });
}

export function isSafeSimpleRendererCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "SimpleRenderer", allowed: SIMPLE_RENDERER_ALLOWED });
}

export function isSafeUniqueValueRendererCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "UniqueValueRenderer",
    allowed: UNIQUE_VALUE_RENDERER_ALLOWED,
  });
}
