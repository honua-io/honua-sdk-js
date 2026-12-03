import type { ClientMigrationSeam, CodemodConstructorKind } from "./types.js";

export const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

export const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

export const DEFAULT_COMPAT_IMPORT_PATH = "@honua/sdk-client-compat";

export const THIRD_PARTY_MAP_IMPORT_PATH = "esri-leaflet";

export const THIRD_PARTY_MAP_NAMESPACE = "HonuaThirdPartyMapAdapter";

export const HONUA_MAP_IMPORT_PATH = "@honua/sdk-js/client-compat";

export const MAPLIBRE_IMPORT_PATH = "maplibre-gl";

export const MAPLIBRE_NAMESPACE = "maplibregl";

export const TODO_MARKER = "TODO(honua-migrate)";

export const CJS_REQUIRE_MANUAL_REASON =
  "CommonJS require constructors are not auto-migrated; convert the module to ESM and rerun.";

export const AMD_DEPENDENCY_MANUAL_REASON =
  "AMD dependency-array module (define/require) constructors are not auto-migrated; convert the module to ESM imports and rerun.";

export const IMPORT_EQUALS_MANUAL_REASON =
  "TypeScript import-equals module (import X = require(...)) constructors are not auto-migrated; convert it to an ESM import and rerun.";

export const THIRD_PARTY_MAP_UNSUPPORTED_CONSTRUCTOR_REASON =
  "No deterministic esri-leaflet mapping for this constructor; requires manual migration.";

export const THIRD_PARTY_MAP_UNSUPPORTED_DYNAMIC_IMPORT_REASON =
  "Dynamic import has no deterministic esri-leaflet mapping; requires manual migration.";

export const HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON =
  "No deterministic Honua MapLibre mapping for this constructor; requires manual migration.";

export const HONUA_MAPLIBRE_UNSUPPORTED_DYNAMIC_IMPORT_REASON =
  "Dynamic import has no deterministic Honua MapLibre mapping; requires manual migration.";

export const HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON =
  "No deterministic Honua MapLibre mapping for this import; requires manual migration.";

export const HONUA_MAPLIBRE_WEBMAP_DYNAMIC_REASON =
  "Dynamic / portal-loaded WebMap has no deterministic Honua MapLibre style derivation; requires manual migration.";

export const HONUA_MAPLIBRE_WEBMAP_UNSUPPORTED_SHAPE_REASON =
  "WebMap constructor argument is not a static WebMap JSON literal; requires manual migration.";

export const REACTIVE_UTILS_IMPORT_UNSUPPORTED_REASON =
  "ReactiveUtils import shape is unsupported for automatic migration.";

export const CLIENT_CONFIG_IMPORT_UNSUPPORTED_REASON =
  "esriConfig import shape is unsupported for automatic migration.";

export const IDENTITY_MANAGER_IMPORT_UNSUPPORTED_REASON =
  "IdentityManager import shape is unsupported for automatic migration.";

export const CLIENT_REQUEST_IMPORT_UNSUPPORTED_REASON =
  "esriRequest import shape is unsupported for automatic migration.";

export const GEOMETRY_ENGINE_IMPORT_UNSUPPORTED_REASON =
  "geometryEngine import shape is unsupported for automatic migration (expected a default or namespace import).";

// `@arcgis/core/rest/locator` module (function) form, rewritten import-first to
// the LocatorCompat module helpers.
export const ARCGIS_REST_LOCATOR_MODULE = "@arcgis/core/rest/locator";

export const LOCATOR_REST_COMPAT_SYMBOLS: Readonly<Record<string, string>> = Object.freeze({
  addressToLocations: "locatorAddressToLocations",
  addressesToLocations: "locatorAddressesToLocations",
  locationToAddress: "locatorLocationToAddress",
  suggestLocations: "locatorSuggestLocations",
});

export const LOCATOR_REST_IMPORT_UNSUPPORTED_REASON =
  "rest/locator import shape is unsupported for automatic migration (expected named imports of addressToLocations, addressesToLocations, locationToAddress, or suggestLocations).";

export const LOCATOR_REST_PROVIDER_REASON =
  "rest/locator helpers now take a configured LocatorCompat instead of a GeocodeServer URL; replace the URL argument with `new LocatorCompat({ provider })` from @honua/sdk-js/geocoding.";

export const GEOMETRY_ENGINE_COVERED_OPS: ReadonlySet<string> = new Set([
  "buffer",
  "intersect",
  "union",
  "difference",
  "geodesicArea",
  "planarArea",
  "geodesicLength",
  "planarLength",
  "simplify",
  "convexHull",
  "centroid",
  "contains",
  "intersects",
]);

export function geometryEngineUncoveredOpReason(op: string): string {
  return `geometryEngine.${op} is not covered by the geometryEngineCompat shim; requires manual migration.`;
}

export const SHADOWED_IMPORT_CONSTRUCTOR_REASON =
  "Constructor identifier is shadowed by a local declaration; requires manual migration.";

export const FEATURE_LAYER_RENDERER_FIELD_CASE_REASON =
  "FeatureLayer renderer.field name appears to be mixed-case; Honua expects lowercase";

export const FEATURE_LAYER_POPUP_FIELD_INFO_FORMAT_REASON =
  "FeatureLayer popupTemplate.content fieldInfos format callback requires manual migration";

export const REACTIVE_UTILS_WATCH_ACCESSOR_REASON =
  "reactiveUtils.watch accessor function is too complex to rewrite automatically; requires manual migration.";

/**
 * How far the seam analysis follows a value inside a consumer argument before
 * it stops looking (`{ effect: { filter: makeFilter() } }` is depth 2).
 *
 * The analysis is deliberately syntactic and bounded — it never builds a
 * TypeScript program and never leaves the file it is reading.
 */
export const SEAM_VALUE_DEPTH_LIMIT = 4;

export function clientMigrationSeamReason(compatSymbol: string, seam: ClientMigrationSeam): string {
  const verb = seam.flow === "argument" ? "is passed to" : "is assigned into";
  const handoff = `${seam.consumerLocalName} from ${seam.consumerModulePath}`;
  const scope = "which stays on @arcgis/core because it is outside codemod scope";
  const consequence = `Rewriting only this side would hand a ${compatSymbol} to an un-migrated ArcGIS consumer`;
  return `Rewrite held back: this value ${verb} ${handoff}, ${scope}. ${consequence}. Migrate or replace the consumer, then re-run the codemod.`;
}

export const ARCGIS_TO_COMPAT_EVENT_REMAP: Readonly<Record<string, string>> = Object.freeze({
  "layerview-create": "layer-view-created",
  "layerview-create-error": "layer-view-create-error",
  "layerview-destroy": "layer-view-removed",
  "visibility-change": "visibility-changed",
  "extent-change": "extent-changed",
  "rotation-change": "rotation-changed",
  "scale-change": "scale-changed",
  "zoom-change": "zoom-changed",
  "center-change": "center-changed",
  "spatial-reference-change": "spatial-reference-changed",
  "padding-change": "padding-changed",
  "constraints-change": "constraints-changed",
  "highlight-options-change": "highlight-options-changed",
  "basemap-change": "basemap-changed",
  "ground-change": "ground-changed",
  "portal-item-change": "portal-item-changed",
  "active-basemap-change": "active-basemap-changed",
  "camera-change": "camera-changed",
  "quality-profile-change": "quality-profile-changed",
  "viewing-mode-change": "viewing-mode-changed",
  refresh: "refreshed",
});

export const THIRD_PARTY_MAP_NATIVE_KINDS = new Set<CodemodConstructorKind>([
  "feature-layer",
  "map-image-layer",
  "tile-layer",
]);

export const HONUA_MAPLIBRE_NATIVE_KINDS = new Set<CodemodConstructorKind>([
  "feature-layer",
  "map-image-layer",
  "tile-layer",
  "map",
  "map-view",
]);

export const THIRD_PARTY_MAP_COMPAT_FALLBACK_KINDS = new Set<CodemodConstructorKind>([
  "graphic",
  "point-geometry",
  "polyline-geometry",
  "polygon-geometry",
  "extent-geometry",
  "spatial-reference",
  "color",
  "simple-line-symbol",
  "simple-marker-symbol",
  "picture-marker-symbol",
  "text-symbol",
  "label-class",
  "simple-fill-symbol",
  "class-breaks-renderer",
  "simple-renderer",
  "unique-value-renderer",
  "graphics-layer",
  "group-layer",
  "route-layer",
  "route-task",
  "locator",
  "locator-search-source",
  "basemap",
  "map",
  "map-view",
  "scene-view",
  "web-map",
  "layer-list",
  "legend-widget",
  "popup-widget",
  "search-widget",
  "home-widget",
  "basemap-toggle-widget",
  "locate-widget",
  "scale-bar-widget",
  "basemap-gallery-widget",
  "expand-widget",
  "compass-widget",
  "bookmarks-widget",
  "fullscreen-widget",
  "zoom-widget",
  "attribution-widget",
  "table-list-widget",
  "feature-widget",
  "feature-templates-widget",
  "feature-form-widget",
  "feature-table-widget",
  "feature-set",
  "popup-template",
  "swipe-widget",
  "print-widget",
  "basemap-layer-list-widget",
  "sketch-widget",
  "editor-widget",
  "track-widget",
  "distance-measurement-2d-widget",
  "area-measurement-2d-widget",
  "measurement-widget",
  "time-slider-widget",
  "directions-widget",
  "coordinate-conversion-widget",
  "query",
  "oauth-info",
  "identity-manager",
  "client-request",
  "client-config",
  "reactive-utils",
  "feature-filter",
  "feature-effect",
  "vector-tile-layer",
  "geojson-layer",
  "wms-layer",
  "wfs-layer",
  "imagery-layer",
  "geometry-engine",
]);
