import type ts from "typescript";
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
import type { CompatCallValidationResult } from "./emitter.js";
import {
  type CodemodConstructorKind,
  type CodemodTarget,
  HONUA_MAPLIBRE_NATIVE_KINDS,
  HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
} from "./types.js";

export * from "./constructors-targets.js";

const TARGET_AWARE_VALIDATORS: Partial<
  Record<CodemodConstructorKind, (node: ts.NewExpression, target: CodemodTarget) => CompatCallValidationResult>
> = {
  "feature-layer": isSafeFeatureLayerCompatCall,
  "map-image-layer": isSafeMapImageLayerCompatCall,
  "tile-layer": isSafeTileLayerCompatCall,
  map: isSafeMapCompatCall,
  "map-view": isSafeMapViewCompatCall,
};

const IMPORT_ONLY_CONSTRUCTOR_REASONS: Partial<Record<CodemodConstructorKind, string>> = {
  "identity-manager": "IdentityManager is not a constructor and requires import-based migration.",
  "client-request": "esriRequest is not a constructor and requires import-based migration.",
  "client-config": "esriConfig is not a constructor and requires import-based migration.",
  "reactive-utils": "ReactiveUtils is not a constructor and requires import-based migration.",
  "geometry-engine": "geometryEngine is not a constructor and requires import-based migration.",
};

const TARGET_INDEPENDENT_VALIDATORS: Partial<
  Record<CodemodConstructorKind, (node: ts.NewExpression) => CompatCallValidationResult>
> = {
  graphic: isSafeGraphicCompatCall,
  "point-geometry": isSafePointGeometryCompatCall,
  "polyline-geometry": isSafePolylineGeometryCompatCall,
  "polygon-geometry": isSafePolygonGeometryCompatCall,
  "extent-geometry": isSafeExtentGeometryCompatCall,
  "spatial-reference": isSafeSpatialReferenceCompatCall,
  color: isSafeColorCompatCall,
  "simple-line-symbol": isSafeSimpleLineSymbolCompatCall,
  "simple-marker-symbol": isSafeSimpleMarkerSymbolCompatCall,
  "picture-marker-symbol": isSafePictureMarkerSymbolCompatCall,
  "text-symbol": isSafeTextSymbolCompatCall,
  "label-class": isSafeLabelClassCompatCall,
  "simple-fill-symbol": isSafeSimpleFillSymbolCompatCall,
  "class-breaks-renderer": isSafeClassBreaksRendererCompatCall,
  "simple-renderer": isSafeSimpleRendererCompatCall,
  "unique-value-renderer": isSafeUniqueValueRendererCompatCall,
  "graphics-layer": isSafeGraphicsLayerCompatCall,
  "group-layer": isSafeGroupLayerCompatCall,
  "route-layer": isSafeRouteLayerCompatCall,
  "route-task": isSafeRouteTaskCompatCall,
  basemap: isSafeBasemapCompatCall,
  "scene-view": isSafeSceneViewCompatCall,
  "web-map": isSafeWebMapCompatCall,
  "layer-list": isSafeLayerListCompatCall,
  "table-list-widget": isSafeTableListWidgetCompatCall,
  "feature-widget": isSafeFeatureWidgetCompatCall,
  "feature-templates-widget": isSafeFeatureTemplatesWidgetCompatCall,
  "feature-form-widget": isSafeFeatureFormWidgetCompatCall,
  "feature-table-widget": isSafeFeatureTableWidgetCompatCall,
  "feature-set": isSafeFeatureSetCompatCall,
  "legend-widget": isSafeLegendWidgetCompatCall,
  "popup-widget": isSafePopupWidgetCompatCall,
  "popup-template": isSafePopupTemplateCompatCall,
  "swipe-widget": isSafeSwipeWidgetCompatCall,
  "print-widget": isSafePrintWidgetCompatCall,
  "home-widget": isSafeHomeWidgetCompatCall,
  "basemap-toggle-widget": isSafeBasemapToggleWidgetCompatCall,
  "locate-widget": isSafeLocateWidgetCompatCall,
  "scale-bar-widget": isSafeScaleBarWidgetCompatCall,
  "search-widget": isSafeSearchWidgetCompatCall,
  "basemap-layer-list-widget": isSafeBasemapLayerListWidgetCompatCall,
  "basemap-gallery-widget": isSafeBasemapGalleryWidgetCompatCall,
  "expand-widget": isSafeExpandWidgetCompatCall,
  "compass-widget": isSafeCompassWidgetCompatCall,
  "bookmarks-widget": isSafeBookmarksWidgetCompatCall,
  "fullscreen-widget": isSafeFullscreenWidgetCompatCall,
  "zoom-widget": isSafeZoomWidgetCompatCall,
  "attribution-widget": isSafeAttributionWidgetCompatCall,
  "sketch-widget": isSafeSketchWidgetCompatCall,
  "editor-widget": isSafeEditorWidgetCompatCall,
  "track-widget": isSafeTrackWidgetCompatCall,
  "distance-measurement-2d-widget": isSafeDistanceMeasurement2dWidgetCompatCall,
  "area-measurement-2d-widget": isSafeAreaMeasurement2dWidgetCompatCall,
  "measurement-widget": isSafeMeasurementWidgetCompatCall,
  "time-slider-widget": isSafeTimeSliderWidgetCompatCall,
  "directions-widget": isSafeDirectionsWidgetCompatCall,
  "coordinate-conversion-widget": isSafeCoordinateConversionWidgetCompatCall,
  query: isSafeQueryCompatCall,
  "oauth-info": isSafeOAuthInfoCompatCall,
  locator: (node) => isSafeAllowedPropertiesCall(node, "Locator", LOCATOR_ALLOWED_PROPS),
  "locator-search-source": (node) =>
    isSafeAllowedPropertiesCall(node, "LocatorSearchSource", LOCATOR_SEARCH_SOURCE_ALLOWED_PROPS),
  "feature-filter": (node) => isSafeAllowedPropertiesCall(node, "FeatureFilter", FEATURE_FILTER_ALLOWED_PROPS),
  "feature-effect": (node) => isSafeAllowedPropertiesCall(node, "FeatureEffect", FEATURE_EFFECT_ALLOWED_PROPS),
  "vector-tile-layer": (node) => isSafeAllowedPropertiesCall(node, "VectorTileLayer", VECTOR_TILE_LAYER_ALLOWED_PROPS),
  "geojson-layer": (node) => isSafeAllowedPropertiesCall(node, "GeoJSONLayer", GEOJSON_LAYER_ALLOWED_PROPS),
  "wms-layer": (node) => isSafeAllowedPropertiesCall(node, "WMSLayer", WMS_LAYER_ALLOWED_PROPS),
  "wfs-layer": (node) => isSafeAllowedPropertiesCall(node, "WFSLayer", WFS_LAYER_ALLOWED_PROPS),
  "imagery-layer": (node) => isSafeAllowedPropertiesCall(node, "ImageryLayer", IMAGERY_LAYER_ALLOWED_PROPS),
};

export function isSafeConstructorCall(
  kind: CodemodConstructorKind,
  node: ts.NewExpression,
  target: CodemodTarget,
): CompatCallValidationResult {
  if (target === "honua-maplibre" && !HONUA_MAPLIBRE_NATIVE_KINDS.has(kind)) {
    return { ok: false, reason: HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON };
  }
  const importOnlyReason = IMPORT_ONLY_CONSTRUCTOR_REASONS[kind];
  if (importOnlyReason) return { ok: false, reason: importOnlyReason };
  const targetAware = TARGET_AWARE_VALIDATORS[kind];
  if (targetAware) return targetAware(node, target);
  const validator = TARGET_INDEPENDENT_VALIDATORS[kind];
  return validator ? validator(node) : { ok: false, reason: "Unsupported ArcGIS constructor usage." };
}
