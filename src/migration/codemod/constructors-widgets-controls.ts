import type ts from "typescript";
import { type CompatCallValidationResult, validateSingleOptionsCompatCall } from "./emitter.js";

const BASEMAP_LAYER_LIST_ALLOWED = new Set(["view", "map", "container", "autoRefresh"]);
const BASEMAP_GALLERY_ALLOWED = new Set(["view", "map", "container", "source", "autoRefresh"]);
const EXPAND_ALLOWED = new Set(["view", "container", "content", "expanded", "mode", "group"]);
const COMPASS_ALLOWED = new Set(["view", "container"]);
const BOOKMARKS_ALLOWED = new Set(["view", "container", "bookmarks"]);
const FULLSCREEN_ALLOWED = new Set(["view", "container", "element"]);
const ZOOM_ALLOWED = new Set(["view", "container", "layout"]);
const ATTRIBUTION_ALLOWED = new Set(["view", "map", "container", "itemDelimiter", "attributions"]);
const SKETCH_ALLOWED = new Set([
  "view",
  "layer",
  "container",
  "creationMode",
  "updateOnGraphicClick",
  "defaultCreateOptions",
  "defaultUpdateOptions",
  "snappingOptions",
]);
const EDITOR_ALLOWED = new Set([
  "view",
  "container",
  "layerInfos",
  "allowedWorkflows",
  "supportingWidgetDefaults",
  "snappingOptions",
]);
const TRACK_ALLOWED = new Set([
  "view",
  "container",
  "tracking",
  "goToLocationEnabled",
  "useHeadingEnabled",
  "rotationEnabled",
  "scale",
  "trackProvider",
]);
const DISTANCE_MEASUREMENT_2D_ALLOWED = new Set(["view", "container", "unit"]);
const AREA_MEASUREMENT_2D_ALLOWED = new Set(["view", "container", "unit"]);
const MEASUREMENT_ALLOWED = new Set(["view", "container", "activeTool", "linearUnit", "areaUnit"]);
const TIME_SLIDER_ALLOWED = new Set([
  "view",
  "container",
  "fullTimeExtent",
  "timeExtent",
  "stops",
  "mode",
  "loop",
  "playRate",
]);
const DIRECTIONS_ALLOWED = new Set([
  "view",
  "container",
  "layer",
  "routeProvider",
  "stops",
  "useDefaultRouteLayer",
  "showSaveAsButton",
]);
const COORDINATE_CONVERSION_ALLOWED = new Set(["view", "container", "formats", "mode", "multipleConversionsEnabled"]);

export function isSafeBasemapLayerListWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "BasemapLayerList", allowed: BASEMAP_LAYER_LIST_ALLOWED });
}

export function isSafeBasemapGalleryWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "BasemapGallery", allowed: BASEMAP_GALLERY_ALLOWED });
}

export function isSafeExpandWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Expand", allowed: EXPAND_ALLOWED });
}

export function isSafeCompassWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Compass", allowed: COMPASS_ALLOWED });
}

export function isSafeBookmarksWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Bookmarks", allowed: BOOKMARKS_ALLOWED });
}

export function isSafeFullscreenWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Fullscreen", allowed: FULLSCREEN_ALLOWED });
}

export function isSafeZoomWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Zoom", allowed: ZOOM_ALLOWED });
}

export function isSafeAttributionWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Attribution", allowed: ATTRIBUTION_ALLOWED });
}

export function isSafeSketchWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Sketch", allowed: SKETCH_ALLOWED });
}

export function isSafeEditorWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Editor", allowed: EDITOR_ALLOWED });
}

export function isSafeTrackWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Track", allowed: TRACK_ALLOWED });
}

export function isSafeDistanceMeasurement2dWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "DistanceMeasurement2D",
    allowed: DISTANCE_MEASUREMENT_2D_ALLOWED,
  });
}

export function isSafeAreaMeasurement2dWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "AreaMeasurement2D",
    allowed: AREA_MEASUREMENT_2D_ALLOWED,
  });
}

export function isSafeMeasurementWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Measurement", allowed: MEASUREMENT_ALLOWED });
}

export function isSafeTimeSliderWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "TimeSlider", allowed: TIME_SLIDER_ALLOWED });
}

export function isSafeDirectionsWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Directions", allowed: DIRECTIONS_ALLOWED });
}

export function isSafeCoordinateConversionWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, {
    className: "CoordinateConversion",
    allowed: COORDINATE_CONVERSION_ALLOWED,
  });
}
