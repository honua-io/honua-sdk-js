import { canonicalClientModulePath } from "../module-specifiers.js";
import {
  type CodemodConstructorKind,
  type CodemodMetricsByKind,
  type CodemodTarget,
  type ConstructorRewriteSpec,
  HONUA_MAPLIBRE_NATIVE_KINDS,
  THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS,
  THIRD_PARTY_MAP_NATIVE_KINDS,
} from "./types.js";

const REWRITE_SPECS: readonly ConstructorRewriteSpec[] = [
  {
    kind: "feature-layer",
    compatSymbol: "FeatureLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/FeatureLayer", "@arcgis/core/layers/FeatureLayer.js"]),
  },
  {
    kind: "graphic",
    compatSymbol: "GraphicCompat",
    arcGisModules: new Set(["@arcgis/core/Graphic", "@arcgis/core/Graphic.js"]),
  },
  {
    kind: "point-geometry",
    compatSymbol: "PointCompat",
    arcGisModules: new Set(["@arcgis/core/geometry/Point", "@arcgis/core/geometry/Point.js"]),
  },
  {
    kind: "polyline-geometry",
    compatSymbol: "PolylineCompat",
    arcGisModules: new Set(["@arcgis/core/geometry/Polyline", "@arcgis/core/geometry/Polyline.js"]),
  },
  {
    kind: "polygon-geometry",
    compatSymbol: "PolygonCompat",
    arcGisModules: new Set(["@arcgis/core/geometry/Polygon", "@arcgis/core/geometry/Polygon.js"]),
  },
  {
    kind: "extent-geometry",
    compatSymbol: "ExtentCompat",
    arcGisModules: new Set(["@arcgis/core/geometry/Extent", "@arcgis/core/geometry/Extent.js"]),
  },
  {
    kind: "spatial-reference",
    compatSymbol: "SpatialReferenceCompat",
    arcGisModules: new Set(["@arcgis/core/geometry/SpatialReference", "@arcgis/core/geometry/SpatialReference.js"]),
  },
  {
    kind: "color",
    compatSymbol: "ColorCompat",
    arcGisModules: new Set(["@arcgis/core/Color", "@arcgis/core/Color.js"]),
  },
  {
    kind: "simple-line-symbol",
    compatSymbol: "SimpleLineSymbolCompat",
    arcGisModules: new Set(["@arcgis/core/symbols/SimpleLineSymbol", "@arcgis/core/symbols/SimpleLineSymbol.js"]),
  },
  {
    kind: "simple-marker-symbol",
    compatSymbol: "SimpleMarkerSymbolCompat",
    arcGisModules: new Set(["@arcgis/core/symbols/SimpleMarkerSymbol", "@arcgis/core/symbols/SimpleMarkerSymbol.js"]),
  },
  {
    kind: "picture-marker-symbol",
    compatSymbol: "PictureMarkerSymbolCompat",
    arcGisModules: new Set(["@arcgis/core/symbols/PictureMarkerSymbol", "@arcgis/core/symbols/PictureMarkerSymbol.js"]),
  },
  {
    kind: "text-symbol",
    compatSymbol: "TextSymbolCompat",
    arcGisModules: new Set(["@arcgis/core/symbols/TextSymbol", "@arcgis/core/symbols/TextSymbol.js"]),
  },
  {
    kind: "label-class",
    compatSymbol: "LabelClassCompat",
    arcGisModules: new Set(["@arcgis/core/layers/support/LabelClass", "@arcgis/core/layers/support/LabelClass.js"]),
  },
  {
    kind: "simple-fill-symbol",
    compatSymbol: "SimpleFillSymbolCompat",
    arcGisModules: new Set(["@arcgis/core/symbols/SimpleFillSymbol", "@arcgis/core/symbols/SimpleFillSymbol.js"]),
  },
  {
    kind: "class-breaks-renderer",
    compatSymbol: "ClassBreaksRendererCompat",
    arcGisModules: new Set([
      "@arcgis/core/renderers/ClassBreaksRenderer",
      "@arcgis/core/renderers/ClassBreaksRenderer.js",
    ]),
  },
  {
    kind: "simple-renderer",
    compatSymbol: "SimpleRendererCompat",
    arcGisModules: new Set(["@arcgis/core/renderers/SimpleRenderer", "@arcgis/core/renderers/SimpleRenderer.js"]),
  },
  {
    kind: "unique-value-renderer",
    compatSymbol: "UniqueValueRendererCompat",
    arcGisModules: new Set([
      "@arcgis/core/renderers/UniqueValueRenderer",
      "@arcgis/core/renderers/UniqueValueRenderer.js",
    ]),
  },
  {
    kind: "graphics-layer",
    compatSymbol: "GraphicsLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/GraphicsLayer", "@arcgis/core/layers/GraphicsLayer.js"]),
  },
  {
    kind: "group-layer",
    compatSymbol: "GroupLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/GroupLayer", "@arcgis/core/layers/GroupLayer.js"]),
  },
  {
    kind: "map-image-layer",
    compatSymbol: "MapImageLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/MapImageLayer", "@arcgis/core/layers/MapImageLayer.js"]),
  },
  {
    kind: "tile-layer",
    compatSymbol: "TileLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/TileLayer", "@arcgis/core/layers/TileLayer.js"]),
  },
  {
    kind: "route-layer",
    compatSymbol: "RouteLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/RouteLayer", "@arcgis/core/layers/RouteLayer.js"]),
  },
  {
    kind: "route-task",
    compatSymbol: "RouteTaskCompat",
    arcGisModules: new Set(["@arcgis/core/rest/route/RouteTask", "@arcgis/core/rest/route/RouteTask.js"]),
  },
  {
    // `@arcgis/core/tasks/Locator` is the class form; `@arcgis/core/rest/locator`
    // is the 4.22+ function module and is rewritten import-first by
    // `rewriteLocatorRestImports` (issue #956). The bare AMD ids `esri/tasks/Locator`
    // and `esri/rest/locator` resolve here through `canonicalClientModulePath`
    // (#980). The 3.x `esri/tasks/locator` deliberately does not: it canonicalizes
    // to a path no entry claims and stays reported as an unhandled module, because
    // its API is not the 4.x one this shim mirrors.
    kind: "locator",
    compatSymbol: "LocatorCompat",
    arcGisModules: new Set([
      "@arcgis/core/tasks/Locator",
      "@arcgis/core/tasks/Locator.js",
      "@arcgis/core/rest/locator",
      "@arcgis/core/rest/locator.js",
    ]),
  },
  {
    kind: "locator-search-source",
    compatSymbol: "LocatorSearchSourceCompat",
    arcGisModules: new Set([
      "@arcgis/core/widgets/Search/LocatorSearchSource",
      "@arcgis/core/widgets/Search/LocatorSearchSource.js",
    ]),
  },
  {
    kind: "basemap",
    compatSymbol: "BasemapCompat",
    arcGisModules: new Set(["@arcgis/core/Basemap", "@arcgis/core/Basemap.js"]),
  },
  {
    kind: "map",
    compatSymbol: "MapCompat",
    arcGisModules: new Set(["@arcgis/core/Map", "@arcgis/core/Map.js"]),
  },
  {
    kind: "map-view",
    compatSymbol: "MapViewCompat",
    arcGisModules: new Set(["@arcgis/core/views/MapView", "@arcgis/core/views/MapView.js"]),
  },
  {
    kind: "web-map",
    compatSymbol: "WebMapCompat",
    arcGisModules: new Set(["@arcgis/core/WebMap", "@arcgis/core/WebMap.js"]),
  },
  {
    kind: "scene-view",
    compatSymbol: "SceneViewCompat",
    arcGisModules: new Set(["@arcgis/core/views/SceneView", "@arcgis/core/views/SceneView.js"]),
  },
  {
    kind: "layer-list",
    compatSymbol: "LayerListCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/LayerList", "@arcgis/core/widgets/LayerList.js"]),
  },
  {
    kind: "table-list-widget",
    compatSymbol: "TableListCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/TableList", "@arcgis/core/widgets/TableList.js"]),
  },
  {
    kind: "feature-widget",
    compatSymbol: "FeatureCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Feature", "@arcgis/core/widgets/Feature.js"]),
  },
  {
    kind: "feature-templates-widget",
    compatSymbol: "FeatureTemplatesCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/FeatureTemplates", "@arcgis/core/widgets/FeatureTemplates.js"]),
  },
  {
    kind: "feature-form-widget",
    compatSymbol: "FeatureFormCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/FeatureForm", "@arcgis/core/widgets/FeatureForm.js"]),
  },
  {
    kind: "feature-table-widget",
    compatSymbol: "FeatureTableCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/FeatureTable", "@arcgis/core/widgets/FeatureTable.js"]),
  },
  {
    kind: "feature-set",
    compatSymbol: "FeatureSetCompat",
    arcGisModules: new Set(["@arcgis/core/rest/support/FeatureSet", "@arcgis/core/rest/support/FeatureSet.js"]),
  },
  {
    kind: "legend-widget",
    compatSymbol: "LegendCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Legend", "@arcgis/core/widgets/Legend.js"]),
  },
  {
    kind: "popup-widget",
    compatSymbol: "PopupCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Popup", "@arcgis/core/widgets/Popup.js"]),
  },
  {
    kind: "popup-template",
    compatSymbol: "PopupTemplateCompat",
    arcGisModules: new Set(["@arcgis/core/PopupTemplate", "@arcgis/core/PopupTemplate.js"]),
  },
  {
    kind: "swipe-widget",
    compatSymbol: "SwipeCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Swipe", "@arcgis/core/widgets/Swipe.js"]),
  },
  {
    kind: "print-widget",
    compatSymbol: "PrintCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Print", "@arcgis/core/widgets/Print.js"]),
  },
  {
    kind: "home-widget",
    compatSymbol: "HomeCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Home", "@arcgis/core/widgets/Home.js"]),
  },
  {
    kind: "basemap-toggle-widget",
    compatSymbol: "BasemapToggleCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/BasemapToggle", "@arcgis/core/widgets/BasemapToggle.js"]),
  },
  {
    kind: "locate-widget",
    compatSymbol: "LocateCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Locate", "@arcgis/core/widgets/Locate.js"]),
  },
  {
    kind: "scale-bar-widget",
    compatSymbol: "ScaleBarCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/ScaleBar", "@arcgis/core/widgets/ScaleBar.js"]),
  },
  {
    kind: "search-widget",
    compatSymbol: "SearchCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Search", "@arcgis/core/widgets/Search.js"]),
  },
  {
    kind: "basemap-layer-list-widget",
    compatSymbol: "BasemapLayerListCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/BasemapLayerList", "@arcgis/core/widgets/BasemapLayerList.js"]),
  },
  {
    kind: "basemap-gallery-widget",
    compatSymbol: "BasemapGalleryCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/BasemapGallery", "@arcgis/core/widgets/BasemapGallery.js"]),
  },
  {
    kind: "expand-widget",
    compatSymbol: "ExpandCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Expand", "@arcgis/core/widgets/Expand.js"]),
  },
  {
    kind: "compass-widget",
    compatSymbol: "CompassCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Compass", "@arcgis/core/widgets/Compass.js"]),
  },
  {
    kind: "bookmarks-widget",
    compatSymbol: "BookmarksCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Bookmarks", "@arcgis/core/widgets/Bookmarks.js"]),
  },
  {
    kind: "fullscreen-widget",
    compatSymbol: "FullscreenCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Fullscreen", "@arcgis/core/widgets/Fullscreen.js"]),
  },
  {
    kind: "zoom-widget",
    compatSymbol: "ZoomCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Zoom", "@arcgis/core/widgets/Zoom.js"]),
  },
  {
    kind: "attribution-widget",
    compatSymbol: "AttributionCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Attribution", "@arcgis/core/widgets/Attribution.js"]),
  },
  {
    kind: "sketch-widget",
    compatSymbol: "SketchCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Sketch", "@arcgis/core/widgets/Sketch.js"]),
  },
  {
    kind: "editor-widget",
    compatSymbol: "EditorCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Editor", "@arcgis/core/widgets/Editor.js"]),
  },
  {
    kind: "track-widget",
    compatSymbol: "TrackCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Track", "@arcgis/core/widgets/Track.js"]),
  },
  {
    kind: "distance-measurement-2d-widget",
    compatSymbol: "DistanceMeasurement2DCompat",
    arcGisModules: new Set([
      "@arcgis/core/widgets/DistanceMeasurement2D",
      "@arcgis/core/widgets/DistanceMeasurement2D.js",
    ]),
  },
  {
    kind: "area-measurement-2d-widget",
    compatSymbol: "AreaMeasurement2DCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/AreaMeasurement2D", "@arcgis/core/widgets/AreaMeasurement2D.js"]),
  },
  {
    kind: "measurement-widget",
    compatSymbol: "MeasurementCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Measurement", "@arcgis/core/widgets/Measurement.js"]),
  },
  {
    kind: "time-slider-widget",
    compatSymbol: "TimeSliderCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/TimeSlider", "@arcgis/core/widgets/TimeSlider.js"]),
  },
  {
    kind: "directions-widget",
    compatSymbol: "DirectionsCompat",
    arcGisModules: new Set(["@arcgis/core/widgets/Directions", "@arcgis/core/widgets/Directions.js"]),
  },
  {
    kind: "coordinate-conversion-widget",
    compatSymbol: "CoordinateConversionCompat",
    arcGisModules: new Set([
      "@arcgis/core/widgets/CoordinateConversion",
      "@arcgis/core/widgets/CoordinateConversion.js",
    ]),
  },
  {
    kind: "query",
    compatSymbol: "QueryCompat",
    arcGisModules: new Set(["@arcgis/core/rest/support/Query", "@arcgis/core/rest/support/Query.js"]),
  },
  {
    kind: "oauth-info",
    compatSymbol: "OAuthInfoCompat",
    arcGisModules: new Set(["@arcgis/core/identity/OAuthInfo", "@arcgis/core/identity/OAuthInfo.js"]),
  },
  {
    kind: "identity-manager",
    compatSymbol: "identityManager",
    arcGisModules: new Set(["@arcgis/core/identity/IdentityManager", "@arcgis/core/identity/IdentityManager.js"]),
  },
  {
    kind: "client-request",
    compatSymbol: "clientRequest",
    arcGisModules: new Set(["@arcgis/core/request", "@arcgis/core/request.js"]),
  },
  {
    kind: "client-config",
    compatSymbol: "clientConfig",
    arcGisModules: new Set(["@arcgis/core/config", "@arcgis/core/config.js"]),
  },
  {
    kind: "reactive-utils",
    compatSymbol: "reactiveUtils",
    arcGisModules: new Set(["@arcgis/core/core/reactiveUtils", "@arcgis/core/core/reactiveUtils.js"]),
  },
  {
    kind: "feature-filter",
    compatSymbol: "FeatureFilterCompat",
    arcGisModules: new Set([
      "@arcgis/core/layers/support/FeatureFilter",
      "@arcgis/core/layers/support/FeatureFilter.js",
    ]),
  },
  {
    kind: "feature-effect",
    compatSymbol: "FeatureEffectCompat",
    arcGisModules: new Set([
      "@arcgis/core/layers/support/FeatureEffect",
      "@arcgis/core/layers/support/FeatureEffect.js",
    ]),
  },
  {
    kind: "vector-tile-layer",
    compatSymbol: "VectorTileLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/VectorTileLayer", "@arcgis/core/layers/VectorTileLayer.js"]),
  },
  {
    kind: "geojson-layer",
    compatSymbol: "GeoJSONLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/GeoJSONLayer", "@arcgis/core/layers/GeoJSONLayer.js"]),
  },
  {
    kind: "wms-layer",
    compatSymbol: "WMSLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/WMSLayer", "@arcgis/core/layers/WMSLayer.js"]),
  },
  {
    kind: "wfs-layer",
    compatSymbol: "WFSLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/WFSLayer", "@arcgis/core/layers/WFSLayer.js"]),
  },
  {
    kind: "imagery-layer",
    compatSymbol: "ImageryLayerCompat",
    arcGisModules: new Set(["@arcgis/core/layers/ImageryLayer", "@arcgis/core/layers/ImageryLayer.js"]),
  },
  {
    kind: "geometry-engine",
    compatSymbol: "geometryEngineCompat",
    arcGisModules: new Set([
      "@arcgis/core/geometry/geometryEngine",
      "@arcgis/core/geometry/geometryEngine.js",
      "@arcgis/core/geometry/geometryEngineAsync",
      "@arcgis/core/geometry/geometryEngineAsync.js",
    ]),
  },
];

const TARGET_SUPPORTED_KINDS: Readonly<Record<CodemodTarget, ReadonlySet<CodemodConstructorKind>>> = Object.freeze({
  "honua-compat": new Set(REWRITE_SPECS.map((spec) => spec.kind)),
  "esri-leaflet": new Set([...THIRD_PARTY_MAP_NATIVE_KINDS, ...THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS]),
  "honua-maplibre": HONUA_MAPLIBRE_NATIVE_KINDS,
});

export const SUPPORTED_ARCGIS_MODULES: readonly string[] = REWRITE_SPECS.flatMap((spec) =>
  Array.from(spec.arcGisModules),
);

export const SUPPORTED_ARCGIS_MODULE_KIND_BY_PATH: Readonly<Record<string, CodemodConstructorKind>> = Object.freeze(
  buildModuleToKindLookup(REWRITE_SPECS),
);

export const ARCGIS_BARREL_KIND_BY_PATH: Readonly<Record<string, Readonly<Record<string, CodemodConstructorKind>>>> =
  Object.freeze(buildBarrelKindLookup(REWRITE_SPECS));

export const SUPPORTED_ARCGIS_BARREL_MODULES: readonly string[] = Object.freeze(
  Object.keys(ARCGIS_BARREL_KIND_BY_PATH).sort(),
);

const MODULE_TO_SPEC = buildModuleToSpecLookup(REWRITE_SPECS);

export function isKindSupportedForTarget(kind: CodemodConstructorKind, target: CodemodTarget): boolean {
  return TARGET_SUPPORTED_KINDS[target].has(kind);
}

export function isSupportedArcGisBarrelModulePath(modulePath: string): boolean {
  return ARCGIS_BARREL_KIND_BY_PATH[canonicalClientModulePath(modulePath)] !== undefined;
}

export function resolveArcGisBarrelImportKind(
  modulePath: string,
  importedName: string,
): CodemodConstructorKind | undefined {
  const bySymbol = ARCGIS_BARREL_KIND_BY_PATH[canonicalClientModulePath(modulePath)];
  return bySymbol?.[importedName];
}

function buildModuleToSpecLookup(specs: readonly ConstructorRewriteSpec[]): Map<string, ConstructorRewriteSpec> {
  const result = new Map<string, ConstructorRewriteSpec>();
  for (const spec of specs) {
    for (const modulePath of spec.arcGisModules) {
      result.set(modulePath, spec);
    }
  }
  return result;
}

function buildModuleToKindLookup(specs: readonly ConstructorRewriteSpec[]): Record<string, CodemodConstructorKind> {
  const result: Record<string, CodemodConstructorKind> = {};
  for (const spec of specs) {
    for (const modulePath of spec.arcGisModules) {
      result[modulePath] = spec.kind;
    }
  }
  return result;
}

function buildBarrelKindLookup(
  specs: readonly ConstructorRewriteSpec[],
): Record<string, Readonly<Record<string, CodemodConstructorKind>>> {
  const byPath = new Map<string, Map<string, CodemodConstructorKind>>();

  for (const spec of specs) {
    registerBarrelSpecModules(byPath, spec);
  }

  const result: Record<string, Readonly<Record<string, CodemodConstructorKind>>> = {};
  for (const [barrelPath, symbols] of byPath.entries()) {
    result[barrelPath] = Object.freeze(Object.fromEntries(symbols.entries()));
  }
  return result;
}

function registerBarrelSpecModules(
  byPath: Map<string, Map<string, CodemodConstructorKind>>,
  spec: ConstructorRewriteSpec,
): void {
  for (const rawModulePath of spec.arcGisModules) {
    const modulePath = canonicalClientModulePath(rawModulePath);
    const slashIndex = modulePath.lastIndexOf("/");
    const symbol = slashIndex >= "@arcgis/core/".length ? modulePath.slice(slashIndex + 1) : "";
    if (!symbol) continue;
    const barrelPath = modulePath.slice(0, slashIndex);
    let symbols = byPath.get(barrelPath);
    if (!symbols) {
      symbols = new Map<string, CodemodConstructorKind>();
      byPath.set(barrelPath, symbols);
    }
    if (!symbols.has(symbol)) symbols.set(symbol, spec.kind);
  }
}

/**
 * Rewrite spec for a module specifier in any supported ArcGIS specifier family
 * (`@arcgis/core/Map`, `@arcgis/core/Map.js`, `esri/Map`, …). Callers must go
 * through this rather than indexing `MODULE_TO_SPEC` directly, so bare `esri/*`
 * ids resolve to the same kinds as their `@arcgis/core` equivalents without a
 * second module table.
 */
export function specForModulePath(modulePath: string): ConstructorRewriteSpec | undefined {
  return MODULE_TO_SPEC.get(modulePath) ?? MODULE_TO_SPEC.get(canonicalClientModulePath(modulePath));
}

/** Codemod kind a module specifier maps to, in any supported specifier family. */
export function resolveSupportedArcGisModuleKind(modulePath: string): CodemodConstructorKind | undefined {
  return specForModulePath(modulePath)?.kind;
}

export function createEmptyByKindMetrics(): CodemodMetricsByKind {
  return {
    "feature-layer": { total: 0, autoMigrated: 0, manual: 0 },
    graphic: { total: 0, autoMigrated: 0, manual: 0 },
    "point-geometry": { total: 0, autoMigrated: 0, manual: 0 },
    "polyline-geometry": { total: 0, autoMigrated: 0, manual: 0 },
    "polygon-geometry": { total: 0, autoMigrated: 0, manual: 0 },
    "extent-geometry": { total: 0, autoMigrated: 0, manual: 0 },
    "spatial-reference": { total: 0, autoMigrated: 0, manual: 0 },
    color: { total: 0, autoMigrated: 0, manual: 0 },
    "simple-line-symbol": { total: 0, autoMigrated: 0, manual: 0 },
    "simple-marker-symbol": { total: 0, autoMigrated: 0, manual: 0 },
    "picture-marker-symbol": { total: 0, autoMigrated: 0, manual: 0 },
    "text-symbol": { total: 0, autoMigrated: 0, manual: 0 },
    "label-class": { total: 0, autoMigrated: 0, manual: 0 },
    "simple-fill-symbol": { total: 0, autoMigrated: 0, manual: 0 },
    "class-breaks-renderer": { total: 0, autoMigrated: 0, manual: 0 },
    "simple-renderer": { total: 0, autoMigrated: 0, manual: 0 },
    "unique-value-renderer": { total: 0, autoMigrated: 0, manual: 0 },
    "graphics-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "group-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "map-image-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "tile-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "route-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "route-task": { total: 0, autoMigrated: 0, manual: 0 },
    locator: { total: 0, autoMigrated: 0, manual: 0 },
    "locator-search-source": { total: 0, autoMigrated: 0, manual: 0 },
    basemap: { total: 0, autoMigrated: 0, manual: 0 },
    map: { total: 0, autoMigrated: 0, manual: 0 },
    "map-view": { total: 0, autoMigrated: 0, manual: 0 },
    "scene-view": { total: 0, autoMigrated: 0, manual: 0 },
    "web-map": { total: 0, autoMigrated: 0, manual: 0 },
    "layer-list": { total: 0, autoMigrated: 0, manual: 0 },
    "table-list-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-templates-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-form-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-table-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-set": { total: 0, autoMigrated: 0, manual: 0 },
    "legend-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "popup-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "popup-template": { total: 0, autoMigrated: 0, manual: 0 },
    "swipe-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "print-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "home-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "basemap-toggle-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "locate-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "scale-bar-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "search-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "basemap-layer-list-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "basemap-gallery-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "expand-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "compass-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "bookmarks-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "fullscreen-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "zoom-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "attribution-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "sketch-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "editor-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "track-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "distance-measurement-2d-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "area-measurement-2d-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "measurement-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "time-slider-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "directions-widget": { total: 0, autoMigrated: 0, manual: 0 },
    "coordinate-conversion-widget": { total: 0, autoMigrated: 0, manual: 0 },
    query: { total: 0, autoMigrated: 0, manual: 0 },
    "oauth-info": { total: 0, autoMigrated: 0, manual: 0 },
    "identity-manager": { total: 0, autoMigrated: 0, manual: 0 },
    "client-request": { total: 0, autoMigrated: 0, manual: 0 },
    "client-config": { total: 0, autoMigrated: 0, manual: 0 },
    "reactive-utils": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-filter": { total: 0, autoMigrated: 0, manual: 0 },
    "feature-effect": { total: 0, autoMigrated: 0, manual: 0 },
    "vector-tile-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "geojson-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "wms-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "wfs-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "imagery-layer": { total: 0, autoMigrated: 0, manual: 0 },
    "geometry-engine": { total: 0, autoMigrated: 0, manual: 0 },
  };
}

export function specForKind(kind: CodemodConstructorKind): ConstructorRewriteSpec {
  for (const spec of REWRITE_SPECS) {
    if (spec.kind === kind) {
      return spec;
    }
  }
  throw new Error(`Unknown constructor rewrite kind: ${kind}`);
}
