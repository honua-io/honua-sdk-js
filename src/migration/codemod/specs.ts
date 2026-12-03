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

function arcSpec(
  kind: CodemodConstructorKind,
  compatSymbol: string,
  ...subpaths: readonly string[]
): ConstructorRewriteSpec {
  const modules: string[] = [];
  for (const sub of subpaths) {
    const full = `@arcgis/core/${sub}`;
    modules.push(full, `${full}.js`);
  }
  return { kind, compatSymbol, arcGisModules: new Set(modules) };
}

const REWRITE_SPECS: readonly ConstructorRewriteSpec[] = [
  arcSpec("feature-layer", "FeatureLayerCompat", "layers/FeatureLayer"),
  arcSpec("graphic", "GraphicCompat", "Graphic"),
  arcSpec("point-geometry", "PointCompat", "geometry/Point"),
  arcSpec("polyline-geometry", "PolylineCompat", "geometry/Polyline"),
  arcSpec("polygon-geometry", "PolygonCompat", "geometry/Polygon"),
  arcSpec("extent-geometry", "ExtentCompat", "geometry/Extent"),
  arcSpec("spatial-reference", "SpatialReferenceCompat", "geometry/SpatialReference"),
  arcSpec("color", "ColorCompat", "Color"),
  arcSpec("simple-line-symbol", "SimpleLineSymbolCompat", "symbols/SimpleLineSymbol"),
  arcSpec("simple-marker-symbol", "SimpleMarkerSymbolCompat", "symbols/SimpleMarkerSymbol"),
  arcSpec("picture-marker-symbol", "PictureMarkerSymbolCompat", "symbols/PictureMarkerSymbol"),
  arcSpec("text-symbol", "TextSymbolCompat", "symbols/TextSymbol"),
  arcSpec("label-class", "LabelClassCompat", "layers/support/LabelClass"),
  arcSpec("simple-fill-symbol", "SimpleFillSymbolCompat", "symbols/SimpleFillSymbol"),
  arcSpec("class-breaks-renderer", "ClassBreaksRendererCompat", "renderers/ClassBreaksRenderer"),
  arcSpec("simple-renderer", "SimpleRendererCompat", "renderers/SimpleRenderer"),
  arcSpec("unique-value-renderer", "UniqueValueRendererCompat", "renderers/UniqueValueRenderer"),
  arcSpec("graphics-layer", "GraphicsLayerCompat", "layers/GraphicsLayer"),
  arcSpec("group-layer", "GroupLayerCompat", "layers/GroupLayer"),
  arcSpec("map-image-layer", "MapImageLayerCompat", "layers/MapImageLayer"),
  arcSpec("tile-layer", "TileLayerCompat", "layers/TileLayer"),
  arcSpec("route-layer", "RouteLayerCompat", "layers/RouteLayer"),
  arcSpec("route-task", "RouteTaskCompat", "rest/route/RouteTask"),
  // `@arcgis/core/tasks/Locator` is the class form; `@arcgis/core/rest/locator`
  // is the 4.22+ function module rewritten import-first by `rewriteLocatorRestImports`.
  // Bare AMD ids `esri/tasks/Locator` and `esri/rest/locator` resolve here via
  // `canonicalClientModulePath`, while 3.x `esri/tasks/locator` stays unhandled.
  arcSpec("locator", "LocatorCompat", "tasks/Locator", "rest/locator"),
  arcSpec("locator-search-source", "LocatorSearchSourceCompat", "widgets/Search/LocatorSearchSource"),
  arcSpec("basemap", "BasemapCompat", "Basemap"),
  arcSpec("map", "MapCompat", "Map"),
  arcSpec("map-view", "MapViewCompat", "views/MapView"),
  arcSpec("web-map", "WebMapCompat", "WebMap"),
  arcSpec("scene-view", "SceneViewCompat", "views/SceneView"),
  arcSpec("layer-list", "LayerListCompat", "widgets/LayerList"),
  arcSpec("table-list-widget", "TableListCompat", "widgets/TableList"),
  arcSpec("feature-widget", "FeatureCompat", "widgets/Feature"),
  arcSpec("feature-templates-widget", "FeatureTemplatesCompat", "widgets/FeatureTemplates"),
  arcSpec("feature-form-widget", "FeatureFormCompat", "widgets/FeatureForm"),
  arcSpec("feature-table-widget", "FeatureTableCompat", "widgets/FeatureTable"),
  arcSpec("feature-set", "FeatureSetCompat", "rest/support/FeatureSet"),
  arcSpec("legend-widget", "LegendCompat", "widgets/Legend"),
  arcSpec("popup-widget", "PopupCompat", "widgets/Popup"),
  arcSpec("popup-template", "PopupTemplateCompat", "PopupTemplate"),
  arcSpec("swipe-widget", "SwipeCompat", "widgets/Swipe"),
  arcSpec("print-widget", "PrintCompat", "widgets/Print"),
  arcSpec("home-widget", "HomeCompat", "widgets/Home"),
  arcSpec("basemap-toggle-widget", "BasemapToggleCompat", "widgets/BasemapToggle"),
  arcSpec("locate-widget", "LocateCompat", "widgets/Locate"),
  arcSpec("scale-bar-widget", "ScaleBarCompat", "widgets/ScaleBar"),
  arcSpec("search-widget", "SearchCompat", "widgets/Search"),
  arcSpec("basemap-layer-list-widget", "BasemapLayerListCompat", "widgets/BasemapLayerList"),
  arcSpec("basemap-gallery-widget", "BasemapGalleryCompat", "widgets/BasemapGallery"),
  arcSpec("expand-widget", "ExpandCompat", "widgets/Expand"),
  arcSpec("compass-widget", "CompassCompat", "widgets/Compass"),
  arcSpec("bookmarks-widget", "BookmarksCompat", "widgets/Bookmarks"),
  arcSpec("fullscreen-widget", "FullscreenCompat", "widgets/Fullscreen"),
  arcSpec("zoom-widget", "ZoomCompat", "widgets/Zoom"),
  arcSpec("attribution-widget", "AttributionCompat", "widgets/Attribution"),
  arcSpec("sketch-widget", "SketchCompat", "widgets/Sketch"),
  arcSpec("editor-widget", "EditorCompat", "widgets/Editor"),
  arcSpec("track-widget", "TrackCompat", "widgets/Track"),
  arcSpec("distance-measurement-2d-widget", "DistanceMeasurement2DCompat", "widgets/DistanceMeasurement2D"),
  arcSpec("area-measurement-2d-widget", "AreaMeasurement2DCompat", "widgets/AreaMeasurement2D"),
  arcSpec("measurement-widget", "MeasurementCompat", "widgets/Measurement"),
  arcSpec("time-slider-widget", "TimeSliderCompat", "widgets/TimeSlider"),
  arcSpec("directions-widget", "DirectionsCompat", "widgets/Directions"),
  arcSpec("coordinate-conversion-widget", "CoordinateConversionCompat", "widgets/CoordinateConversion"),
  arcSpec("query", "QueryCompat", "rest/support/Query"),
  arcSpec("oauth-info", "OAuthInfoCompat", "identity/OAuthInfo"),
  arcSpec("identity-manager", "identityManager", "identity/IdentityManager"),
  arcSpec("client-request", "clientRequest", "request"),
  arcSpec("client-config", "clientConfig", "config"),
  arcSpec("reactive-utils", "reactiveUtils", "core/reactiveUtils"),
  arcSpec("feature-filter", "FeatureFilterCompat", "layers/support/FeatureFilter"),
  arcSpec("feature-effect", "FeatureEffectCompat", "layers/support/FeatureEffect"),
  arcSpec("vector-tile-layer", "VectorTileLayerCompat", "layers/VectorTileLayer"),
  arcSpec("geojson-layer", "GeoJSONLayerCompat", "layers/GeoJSONLayer"),
  arcSpec("wms-layer", "WMSLayerCompat", "layers/WMSLayer"),
  arcSpec("wfs-layer", "WFSLayerCompat", "layers/WFSLayer"),
  arcSpec("imagery-layer", "ImageryLayerCompat", "layers/ImageryLayer"),
  arcSpec("geometry-engine", "geometryEngineCompat", "geometry/geometryEngine", "geometry/geometryEngineAsync"),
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
    for (const modulePath of spec.arcGisModules) result.set(modulePath, spec);
  }
  return result;
}

function buildModuleToKindLookup(specs: readonly ConstructorRewriteSpec[]): Record<string, CodemodConstructorKind> {
  const result: Record<string, CodemodConstructorKind> = {};
  for (const spec of specs) {
    for (const modulePath of spec.arcGisModules) result[modulePath] = spec.kind;
  }
  return result;
}

function buildBarrelKindLookup(
  specs: readonly ConstructorRewriteSpec[],
): Record<string, Readonly<Record<string, CodemodConstructorKind>>> {
  const byPath = new Map<string, Map<string, CodemodConstructorKind>>();
  const barrelEntries = specs.flatMap((spec) =>
    extractBarrelEntries(spec).map((entry) => ({ ...entry, kind: spec.kind })),
  );
  for (const { barrelPath, symbol, kind } of barrelEntries) {
    const symbols = byPath.get(barrelPath) ?? new Map<string, CodemodConstructorKind>();
    if (!symbols.has(symbol)) symbols.set(symbol, kind);
    byPath.set(barrelPath, symbols);
  }
  const result: Record<string, Readonly<Record<string, CodemodConstructorKind>>> = {};
  for (const [barrelPath, symbols] of byPath.entries()) {
    result[barrelPath] = Object.freeze(Object.fromEntries(symbols.entries()));
  }
  return result;
}

function extractBarrelEntries(
  spec: ConstructorRewriteSpec,
): Array<{ readonly barrelPath: string; readonly symbol: string }> {
  const entries: Array<{ readonly barrelPath: string; readonly symbol: string }> = [];
  for (const rawModulePath of spec.arcGisModules) {
    const modulePath = canonicalClientModulePath(rawModulePath);
    const slashIndex = modulePath.lastIndexOf("/");
    const symbol = slashIndex >= "@arcgis/core/".length ? modulePath.slice(slashIndex + 1) : "";
    if (symbol) entries.push({ barrelPath: modulePath.slice(0, slashIndex), symbol });
  }
  return entries;
}

/** Rewrite spec for a module specifier in any supported ArcGIS specifier family. */
export function specForModulePath(modulePath: string): ConstructorRewriteSpec | undefined {
  return MODULE_TO_SPEC.get(modulePath) ?? MODULE_TO_SPEC.get(canonicalClientModulePath(modulePath));
}

/** Codemod kind a module specifier maps to, in any supported specifier family. */
export function resolveSupportedArcGisModuleKind(modulePath: string): CodemodConstructorKind | undefined {
  return specForModulePath(modulePath)?.kind;
}

export function createEmptyByKindMetrics(): CodemodMetricsByKind {
  const entries = REWRITE_SPECS.map((spec) => [spec.kind, { total: 0, autoMigrated: 0, manual: 0 }] as const);
  return Object.fromEntries(entries) as CodemodMetricsByKind;
}

export function specForKind(kind: CodemodConstructorKind): ConstructorRewriteSpec {
  for (const spec of REWRITE_SPECS) {
    if (spec.kind === kind) return spec;
  }
  throw new Error(`Unknown constructor rewrite kind: ${kind}`);
}
