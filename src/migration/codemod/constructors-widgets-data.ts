import type ts from "typescript";
import { type CompatCallValidationResult, validateSingleOptionsCompatCall } from "./emitter.js";

const LAYER_LIST_ALLOWED = new Set([
  "view",
  "map",
  "container",
  "includeHidden",
  "autoRefresh",
  "listItemCreatedFunction",
]);
const TABLE_LIST_ALLOWED = new Set(["view", "map", "container", "tables", "autoRefresh"]);
const FEATURE_WIDGET_ALLOWED = new Set(["view", "map", "container", "graphic", "title"]);
const FEATURE_TEMPLATES_ALLOWED = new Set(["view", "layerInfos", "container", "filterFunction", "groupBy"]);
const FEATURE_FORM_ALLOWED = new Set([
  "view",
  "layer",
  "container",
  "feature",
  "fieldConfig",
  "groupDisplay",
  "headingLevel",
  "visibleElements",
]);
const FEATURE_TABLE_ALLOWED = new Set([
  "view",
  "layer",
  "container",
  "title",
  "description",
  "actionColumnConfig",
  "attachmentsEnabled",
  "paginationEnabled",
  "objectIdField",
  "where",
  "filterGeometry",
  "filterBySelectionEnabled",
  "relatedRecordsEnabled",
  "tableTemplate",
  "visibleElements",
  "fieldConfigs",
  "editingEnabled",
  "multiSortEnabled",
  "highlightIds",
  "selectionMode",
  "rowSelectionEnabled",
  "highlightEnabled",
  "pageSize",
  "autoRefreshEnabled",
]);
const FEATURE_SET_ALLOWED = new Set([
  "features",
  "fields",
  "geometryType",
  "spatialReference",
  "objectIdFieldName",
  "displayFieldName",
]);
const LEGEND_ALLOWED = new Set(["view", "map", "layers", "container", "includeHidden", "autoRefresh"]);
const POPUP_ALLOWED = new Set(["view", "container", "autoOpenEnabled", "dockEnabled", "dockOptions"]);
const POPUP_TEMPLATE_ALLOWED = new Set(["title", "content", "fieldInfos", "actions", "expressionInfos", "outFields"]);
const SWIPE_ALLOWED = new Set(["view", "container", "leadingLayers", "trailingLayers", "position"]);
const PRINT_ALLOWED = new Set(["view", "container", "printServiceUrl", "templateOptions"]);
const HOME_ALLOWED = new Set(["view", "container", "viewpoint"]);
const BASEMAP_TOGGLE_ALLOWED = new Set(["view", "map", "container", "nextBasemap"]);
const LOCATE_ALLOWED = new Set(["view", "container", "zoom", "locateProvider"]);
const SCALE_BAR_ALLOWED = new Set(["view", "container", "unit"]);
const SEARCH_ALLOWED = new Set([
  "view",
  "container",
  "sources",
  "includeDefaultSources",
  "autoNavigate",
  "autoRefreshSources",
  "searchAllEnabled",
  "popupEnabled",
  "maxResults",
  "allPlaceholder",
  "locationEnabled",
  "resultGraphicEnabled",
]);

export function isSafeLayerListCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "LayerList", allowed: LAYER_LIST_ALLOWED });
}

export function isSafeTableListWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "TableList", allowed: TABLE_LIST_ALLOWED });
}

export function isSafeFeatureWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Feature", allowed: FEATURE_WIDGET_ALLOWED });
}

export function isSafeFeatureTemplatesWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "FeatureTemplates", allowed: FEATURE_TEMPLATES_ALLOWED });
}

export function isSafeFeatureFormWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "FeatureForm", allowed: FEATURE_FORM_ALLOWED });
}

export function isSafeFeatureTableWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "FeatureTable", allowed: FEATURE_TABLE_ALLOWED });
}

export function isSafeFeatureSetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "FeatureSet", allowed: FEATURE_SET_ALLOWED });
}

export function isSafeLegendWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Legend", allowed: LEGEND_ALLOWED });
}

export function isSafePopupWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Popup", allowed: POPUP_ALLOWED });
}

export function isSafePopupTemplateCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "PopupTemplate", allowed: POPUP_TEMPLATE_ALLOWED });
}

export function isSafeSwipeWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Swipe", allowed: SWIPE_ALLOWED });
}

export function isSafePrintWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Print", allowed: PRINT_ALLOWED });
}

export function isSafeHomeWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Home", allowed: HOME_ALLOWED });
}

export function isSafeBasemapToggleWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "BasemapToggle", allowed: BASEMAP_TOGGLE_ALLOWED });
}

export function isSafeLocateWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Locate", allowed: LOCATE_ALLOWED });
}

export function isSafeScaleBarWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "ScaleBar", allowed: SCALE_BAR_ALLOWED });
}

export function isSafeSearchWidgetCompatCall(node: ts.NewExpression): CompatCallValidationResult {
  return validateSingleOptionsCompatCall(node, { className: "Search", allowed: SEARCH_ALLOWED });
}
