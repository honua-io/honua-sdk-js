/**
 * ArcGIS-to-Honua AST migration codemod barrel.
 *
 * Implementation is decomposed into cohesive single-responsibility pass modules
 * under `./codemod/`.
 */
export { runClientMigrationCodemod } from "./codemod/driver.js";
export {
  SUPPORTED_ARCGIS_BARREL_MODULES,
  SUPPORTED_ARCGIS_MODULES,
  SUPPORTED_ARCGIS_MODULE_KIND_BY_PATH,
  isKindSupportedForTarget,
  isSupportedArcGisBarrelModulePath,
  resolveArcGisBarrelImportKind,
  resolveSupportedArcGisModuleKind,
} from "./codemod/specs.js";
export type {
  ClientMigrationCodemodOptions,
  ClientMigrationCodemodResult,
  ClientMigrationSeam,
  CodemodConstructorKind,
  CodemodFileError,
  CodemodFileResult,
  CodemodKindMetrics,
  CodemodMetrics,
  CodemodMetricsByKind,
  CodemodTarget,
  MigrationTodo,
  MigrationTodoDifficulty,
} from "./codemod/types.js";
