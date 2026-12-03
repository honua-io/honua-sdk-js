import type ts from "typescript";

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
// the LocatorCompat module helpers (issue #956).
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

// Esri geometryEngine operations backed by the geometryEngineCompat shim
// (@honua/geometry). Call sites of these ops migrate cleanly; anything else
// (geodesic densify, offset, cut, generalize, relate, …) keeps a manual TODO.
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
 * TypeScript program and never leaves the file it is reading (#1012 NFR-001).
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

export type CodemodTarget = "honua-compat" | "esri-leaflet" | "honua-maplibre";

export type CodemodConstructorKind =
  | "feature-layer"
  | "graphic"
  | "point-geometry"
  | "polyline-geometry"
  | "polygon-geometry"
  | "extent-geometry"
  | "spatial-reference"
  | "color"
  | "simple-line-symbol"
  | "simple-marker-symbol"
  | "picture-marker-symbol"
  | "text-symbol"
  | "label-class"
  | "simple-fill-symbol"
  | "class-breaks-renderer"
  | "simple-renderer"
  | "unique-value-renderer"
  | "graphics-layer"
  | "group-layer"
  | "map-image-layer"
  | "tile-layer"
  | "route-layer"
  | "route-task"
  | "locator"
  | "locator-search-source"
  | "basemap"
  | "map"
  | "map-view"
  | "scene-view"
  | "web-map"
  | "layer-list"
  | "table-list-widget"
  | "feature-widget"
  | "feature-templates-widget"
  | "feature-form-widget"
  | "feature-table-widget"
  | "feature-set"
  | "legend-widget"
  | "popup-widget"
  | "popup-template"
  | "swipe-widget"
  | "print-widget"
  | "home-widget"
  | "basemap-toggle-widget"
  | "locate-widget"
  | "scale-bar-widget"
  | "search-widget"
  | "basemap-layer-list-widget"
  | "basemap-gallery-widget"
  | "expand-widget"
  | "compass-widget"
  | "bookmarks-widget"
  | "fullscreen-widget"
  | "zoom-widget"
  | "attribution-widget"
  | "sketch-widget"
  | "editor-widget"
  | "track-widget"
  | "distance-measurement-2d-widget"
  | "area-measurement-2d-widget"
  | "measurement-widget"
  | "time-slider-widget"
  | "directions-widget"
  | "coordinate-conversion-widget"
  | "query"
  | "oauth-info"
  | "identity-manager"
  | "client-request"
  | "client-config"
  | "reactive-utils"
  | "feature-filter"
  | "feature-effect"
  | "vector-tile-layer"
  | "geojson-layer"
  | "wms-layer"
  | "wfs-layer"
  | "imagery-layer"
  | "geometry-engine";

export interface ConstructorRewriteSpec {
  kind: CodemodConstructorKind;
  compatSymbol: string;
  arcGisModules: ReadonlySet<string>;
}

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

export interface SourceApiImportBinding {
  kind: CodemodConstructorKind;
  localName: string;
  importStyle: "identifier" | "namespace-default";
  sourceKind: "import" | "require";
}

export interface RequireBinding {
  modulePath: string;
  localName: string;
}

export type MigrationTodoDifficulty = "trivial" | "moderate" | "complex";

export interface MigrationTodo {
  kind: CodemodConstructorKind;
  file: string;
  line: number;
  column: number;
  reason: string;
  difficulty: MigrationTodoDifficulty;
}

export interface CodemodKindMetrics {
  total: number;
  autoMigrated: number;
  manual: number;
}

export type CodemodMetricsByKind = Record<CodemodConstructorKind, CodemodKindMetrics>;

export interface CodemodMetrics {
  totalCodemodScopedCallSites: number;
  autoMigratedCallSites: number;
  manualCallSites: number;
  /**
   * Call sites the codemod declined because rewriting them would have handed a
   * compat value to an ArcGIS consumer it does not migrate (#1012).
   *
   * These are a strict subset of `manualCallSites`: a seam is reported as a
   * `MigrationTodo` naming both sides, never as an auto-migration. The counter
   * is broken out so a lane can gate on "the codemod met a seam" separately
   * from "the codemod met an option shape it could not prove safe".
   */
  seamCallSites: number;
  byKind: CodemodMetricsByKind;
}

export interface CodemodFileResult {
  file: string;
  rewrittenImports: number;
  rewrittenConstructors: number;
  rewrittenDynamicImports: number;
  rewrittenEventNames: number;
  addedCompatImport: boolean;
  removedArcGisImports: number;
  annotatedTodoComments: number;
  /** Call sites in this file held back by compat → ArcGIS seam detection (#1012). */
  seamCallSites: number;
  manualTodos: MigrationTodo[];
}

export interface ClientMigrationCodemodResult {
  rootDir: string;
  target: CodemodTarget;
  filesScanned: number;
  filesChanged: number;
  metrics: CodemodMetrics;
  fileResults: CodemodFileResult[];
  manualTodos: MigrationTodo[];
  errors?: CodemodFileError[];
}

export interface ClientMigrationCodemodOptions {
  rootDir: string;
  write?: boolean;
  compatImportPath?: string;
  annotateTodos?: boolean;
  target?: CodemodTarget;
}

export interface CodemodFileError {
  file: string;
  stage: "read" | "transform" | "write";
  message: string;
}

/**
 * A value handoff from a construct the codemod migrates into an ArcGIS module
 * it does not (#1012).
 */
export interface ClientMigrationSeam {
  /** Local name (or `namespace.member`) of the un-migrated ArcGIS consumer. */
  consumerLocalName: string;
  /** Module specifier of that consumer, exactly as the file wrote it. */
  consumerModulePath: string;
  /** How the migrated value reaches the consumer. */
  flow: "argument" | "property-assignment";
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

export function compareTodos(a: MigrationTodo, b: MigrationTodo): number {
  const fileCmp = a.file.localeCompare(b.file);
  if (fileCmp !== 0) {
    return fileCmp;
  }
  if (a.line !== b.line) {
    return a.line - b.line;
  }
  if (a.column !== b.column) {
    return a.column - b.column;
  }
  if (a.kind !== b.kind) {
    return a.kind.localeCompare(b.kind);
  }
  return a.reason.localeCompare(b.reason);
}

export function compareFileErrors(a: CodemodFileError, b: CodemodFileError): number {
  const fileCmp = a.file.localeCompare(b.file);
  if (fileCmp !== 0) {
    return fileCmp;
  }
  if (a.stage !== b.stage) {
    return a.stage.localeCompare(b.stage);
  }
  return a.message.localeCompare(b.message);
}
