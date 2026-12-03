import path from "node:path";
import ts from "typescript";
import {
  applyTextEdits,
  ensureCompatNamedImports,
  ensureCompatNamedRequire,
  ensureNamespaceImport,
  findNamespaceImportAlias,
  hasCommonJsExportMarkers,
  removeUnusedArcGisImports,
} from "./emitter.js";
import { collectShadowedImportLocalNames, collectSupportedImports } from "./imports-collect.js";
import {
  buildIdentifierMemberUsageIndex,
  collectReactiveUtilsLocalNames,
  collectTrackedCompatReceiverKeys,
  collectUnmigratedClientBindings,
  detectClientMigrationSeams,
} from "./seams-and-events.js";
import {
  type ClientMigrationSeam,
  type CodemodConstructorKind,
  type CodemodTarget,
  HONUA_MAP_IMPORT_PATH,
  MAPLIBRE_IMPORT_PATH,
  MAPLIBRE_NAMESPACE,
  type MigrationTodo,
  type SourceApiImportBinding,
  THIRD_PARTY_MAP_IMPORT_PATH,
  THIRD_PARTY_MAP_NAMESPACE,
  type TextEdit,
  compareTodos,
} from "./types.js";

export interface CodemodFileTransformOutput {
  readonly nextSource: string;
  readonly rewrittenImports: number;
  readonly rewrittenConstructors: number;
  readonly rewrittenDynamicImports: number;
  readonly rewrittenEventNames: number;
  readonly rewrittenKinds: CodemodConstructorKind[];
  readonly addedCompatImport: boolean;
  readonly removedArcGisImports: number;
  readonly annotatedTodoComments: number;
  readonly seamCallSites: number;
  readonly manualTodos: MigrationTodo[];
}

export interface CodemodFileInput {
  readonly file: string;
  readonly source: string;
  readonly compatImportPath: string;
  readonly annotateTodos: boolean;
  readonly target: CodemodTarget;
  readonly localArcGisReExports: ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>>;
  readonly sourceFilesSet: ReadonlySet<string>;
}

export interface CodemodFileContext {
  readonly file: string;
  readonly source: string;
  readonly sourceFile: ts.SourceFile;
  readonly compatImportPath: string;
  readonly annotateTodos: boolean;
  readonly target: CodemodTarget;
  readonly isCommonJsModule: boolean;
  readonly imports: readonly SourceApiImportBinding[];
  readonly importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
  readonly shadowedImportLocalNames: ReadonlySet<string>;
  readonly clientMigrationSeams: ReadonlyMap<number, ClientMigrationSeam>;
  readonly identifierMemberUsage: ReadonlyMap<string, ReadonlySet<string>>;
  readonly trackedReceiverKeys: ReadonlySet<string>;
  readonly reactiveUtilsLocals: ReturnType<typeof collectReactiveUtilsLocalNames>;
  readonly esriLeafletNamespaceAlias: string;
  readonly mapLibreNamespaceAlias: string;
  readonly constructorEdits: TextEdit[];
  readonly dynamicImportEdits: TextEdit[];
  readonly eventNameEdits: TextEdit[];
  readonly importEdits: TextEdit[];
  readonly rewrittenKinds: CodemodConstructorKind[];
  readonly manualTodos: MigrationTodo[];
  readonly todoCommentEdits: TextEdit[];
  readonly requiredCompatSymbols: Set<string>;
  readonly requiredHonuaMapLibreSymbols: Set<string>;
  seamCallSites: number;
  requiresEsriLeafletImport: boolean;
  requiresMapLibreImport: boolean;
}

export function assertParsableSource(file: string, source: string): void {
  const parseProbe = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      jsx: ts.JsxEmit.Preserve,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });
  const syntaxError = parseProbe.diagnostics?.find((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (!syntaxError) return;
  const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, "\n");
  throw new Error(`Unable to parse source file: ${message}`);
}

export function createCodemodFileContext(input: CodemodFileInput, sourceFile: ts.SourceFile): CodemodFileContext {
  const imports = collectSupportedImports({
    sourceFile,
    file: input.file,
    localArcGisReExports: input.localArcGisReExports,
    sourceFilesSet: input.sourceFilesSet,
  });
  const importsByLocalName = buildFirstImportByLocalName(imports);
  const shadowedImportLocalNames = collectShadowedImportLocalNames(sourceFile, new Set(importsByLocalName.keys()));
  const clientMigrationSeams = detectClientMigrationSeams({
    sourceFile,
    importsByLocalName,
    shadowedImportLocalNames,
    unmigratedConsumers: collectUnmigratedClientBindings(sourceFile),
  });
  const fileExtension = path.extname(input.file).toLowerCase();

  return {
    file: input.file,
    source: input.source,
    sourceFile,
    compatImportPath: input.compatImportPath,
    annotateTodos: input.annotateTodos,
    target: input.target,
    isCommonJsModule: fileExtension === ".cjs" || hasCommonJsExportMarkers(input.source),
    imports,
    importsByLocalName,
    shadowedImportLocalNames,
    clientMigrationSeams,
    identifierMemberUsage: buildIdentifierMemberUsageIndex(sourceFile),
    trackedReceiverKeys: collectTrackedCompatReceiverKeys(sourceFile, importsByLocalName),
    reactiveUtilsLocals: collectReactiveUtilsLocalNames(sourceFile),
    esriLeafletNamespaceAlias:
      findNamespaceImportAlias(sourceFile, THIRD_PARTY_MAP_IMPORT_PATH) ?? THIRD_PARTY_MAP_NAMESPACE,
    mapLibreNamespaceAlias: findNamespaceImportAlias(sourceFile, MAPLIBRE_IMPORT_PATH) ?? MAPLIBRE_NAMESPACE,
    constructorEdits: [],
    dynamicImportEdits: [],
    eventNameEdits: [],
    importEdits: [],
    rewrittenKinds: [],
    manualTodos: [],
    todoCommentEdits: [],
    requiredCompatSymbols: new Set<string>(),
    requiredHonuaMapLibreSymbols: new Set<string>(),
    seamCallSites: 0,
    requiresEsriLeafletImport: false,
    requiresMapLibreImport: false,
  };
}

function buildFirstImportByLocalName(imports: readonly SourceApiImportBinding[]): Map<string, SourceApiImportBinding> {
  const importsByLocalName = new Map<string, SourceApiImportBinding>();
  for (const importBinding of imports) {
    if (!importsByLocalName.has(importBinding.localName)) {
      importsByLocalName.set(importBinding.localName, importBinding);
    }
  }
  return importsByLocalName;
}

export function finalizeCodemodEdits(ctx: CodemodFileContext): CodemodFileTransformOutput {
  const hasAstEdits =
    ctx.constructorEdits.length > 0 ||
    ctx.dynamicImportEdits.length > 0 ||
    ctx.eventNameEdits.length > 0 ||
    ctx.importEdits.length > 0;
  if (!hasAstEdits) {
    return {
      nextSource: applyTextEdits(ctx.source, ctx.todoCommentEdits),
      rewrittenImports: 0,
      rewrittenConstructors: 0,
      rewrittenDynamicImports: 0,
      rewrittenEventNames: 0,
      rewrittenKinds: [],
      addedCompatImport: false,
      removedArcGisImports: 0,
      annotatedTodoComments: ctx.todoCommentEdits.length,
      seamCallSites: ctx.seamCallSites,
      manualTodos: [...ctx.manualTodos].sort(compareTodos),
    };
  }

  const edited = applyTextEdits(ctx.source, [
    ...ctx.importEdits,
    ...ctx.constructorEdits,
    ...ctx.dynamicImportEdits,
    ...ctx.eventNameEdits,
    ...ctx.todoCommentEdits,
  ]);
  const removedArcGisImports = removeUnusedArcGisImports(ctx.file, edited);
  const injected = injectRequiredPostTransformImports(ctx, removedArcGisImports.nextSource);
  return {
    nextSource: injected.nextSource,
    rewrittenImports: ctx.importEdits.length,
    rewrittenConstructors: ctx.constructorEdits.length,
    rewrittenDynamicImports: ctx.dynamicImportEdits.length,
    rewrittenEventNames: ctx.eventNameEdits.length,
    rewrittenKinds: ctx.rewrittenKinds,
    addedCompatImport: injected.addedCompatImport,
    removedArcGisImports: removedArcGisImports.removedCount,
    annotatedTodoComments: ctx.todoCommentEdits.length,
    seamCallSites: ctx.seamCallSites,
    manualTodos: [...ctx.manualTodos].sort(compareTodos),
  };
}

function injectRequiredPostTransformImports(
  ctx: CodemodFileContext,
  initialSource: string,
): { readonly nextSource: string; readonly addedCompatImport: boolean } {
  let transformed = initialSource;
  let addedCompatImport = false;
  const compatSymbols = Array.from(ctx.requiredCompatSymbols).sort();
  if (compatSymbols.length > 0) {
    const compatResult = ctx.isCommonJsModule
      ? ensureCompatNamedRequire({
          file: ctx.file,
          source: transformed,
          symbols: compatSymbols,
          importPath: ctx.compatImportPath,
        })
      : ensureCompatNamedImports({
          file: ctx.file,
          source: transformed,
          symbols: compatSymbols,
          importPath: ctx.compatImportPath,
        });
    transformed = compatResult.nextSource;
    addedCompatImport = compatResult.changed;
  }
  const mapLibreAdded = injectHonuaMapLibreAndThirdPartyImports(ctx, transformed);
  return {
    nextSource: mapLibreAdded.nextSource,
    addedCompatImport: addedCompatImport || mapLibreAdded.changed,
  };
}

function injectHonuaMapLibreAndThirdPartyImports(
  ctx: CodemodFileContext,
  initialSource: string,
): { readonly nextSource: string; readonly changed: boolean } {
  let transformed = initialSource;
  let changed = false;
  const honuaSymbols = Array.from(ctx.requiredHonuaMapLibreSymbols).sort();
  const mapSymbols = honuaSymbols.filter((symbol) => symbol === "webmapJsonToMapLibreStyle");
  const compatMapSymbols = honuaSymbols.filter((symbol) => symbol !== "webmapJsonToMapLibreStyle");
  if (mapSymbols.length > 0) {
    const res = ensureCompatNamedImports({
      file: ctx.file,
      source: transformed,
      symbols: mapSymbols,
      importPath: "@honua/sdk-js/map",
    });
    transformed = res.nextSource;
    changed = changed || res.changed;
  }
  if (compatMapSymbols.length > 0) {
    const res = ensureCompatNamedImports({
      file: ctx.file,
      source: transformed,
      symbols: compatMapSymbols,
      importPath: HONUA_MAP_IMPORT_PATH,
    });
    transformed = res.nextSource;
    changed = changed || res.changed;
  }
  if (ctx.target === "honua-maplibre" && ctx.requiresMapLibreImport) {
    const res = ensureNamespaceImport({
      file: ctx.file,
      source: transformed,
      importPath: MAPLIBRE_IMPORT_PATH,
      namespaceAlias: ctx.mapLibreNamespaceAlias,
    });
    transformed = res.nextSource;
    changed = changed || res.changed;
  }
  if (ctx.target === "esri-leaflet" && ctx.requiresEsriLeafletImport) {
    const res = ensureNamespaceImport({
      file: ctx.file,
      source: transformed,
      importPath: THIRD_PARTY_MAP_IMPORT_PATH,
      namespaceAlias: ctx.esriLeafletNamespaceAlias,
    });
    transformed = res.nextSource;
    changed = changed || res.changed;
  }
  return { nextSource: transformed, changed };
}
