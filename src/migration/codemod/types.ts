import type ts from "typescript";

export * from "./constants.js";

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
   * compat value to an ArcGIS consumer it does not migrate.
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
  /** Call sites in this file held back by compat-to-ArcGIS seam detection. */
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
 * it does not.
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
  if (fileCmp !== 0) return fileCmp;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
  return a.reason.localeCompare(b.reason);
}

export function compareFileErrors(a: CodemodFileError, b: CodemodFileError): number {
  const fileCmp = a.file.localeCompare(b.file);
  if (fileCmp !== 0) return fileCmp;
  if (a.stage !== b.stage) return a.stage.localeCompare(b.stage);
  return a.message.localeCompare(b.message);
}
