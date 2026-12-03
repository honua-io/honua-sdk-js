import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { buildQueryArgumentRewrite } from "./constructors-query-and-auth.js";
import {
  buildCompatDynamicImportExpression,
  buildHonuaMapLibreConstructorExpression,
  buildThirdPartyMapConstructorExpression,
  buildThirdPartyMapDynamicImportExpression,
  esriLeafletCompatFallbackSymbolForKind,
  formatWebMapMapLibreGapReason,
  handleHonuaMapLibreWebMapNewExpression,
  isArcGisDynamicImportCall,
  isSafeConstructorCall,
  resolveEsriLeafletForcedCompatFallbackSymbol,
} from "./constructors.js";
import {
  applyTextEdits,
  ensureCompatNamedImports,
  ensureCompatNamedRequire,
  ensureNamespaceImport,
  findLineStartOffset,
  findNamespaceImportAlias,
  hasCommonJsExportMarkers,
  removeUnusedArcGisImports,
  resolveConstructorRewriteTarget,
  shouldInsertTodoComment,
} from "./emitter.js";
import {
  buildLocalServiceReExportIndex,
  collectShadowedImportLocalNames,
  collectSupportedImports,
} from "./imports-collect.js";
import {
  collectGeometryEngineLocalNames,
  flagLoaderBoundConstructors,
  flagUncoveredGeometryEngineOps,
  rewriteEsriConfigImports,
  rewriteEsriRequestImports,
  rewriteGeometryEngineImports,
  rewriteIdentityManagerImports,
  rewriteLocatorRestImports,
  rewriteReactiveUtilsImports,
} from "./imports-rewriters.js";
import {
  buildIdentifierMemberUsageIndex,
  collectReactiveUtilsLocalNames,
  collectTrackedCompatReceiverKeys,
  collectUnmigratedClientBindings,
  detectClientMigrationSeams,
  handleReactiveUtilsWatchAccessor,
  parseReactiveUtilsWatchAccessor,
  resolveReceiverKey,
} from "./seams-and-events.js";
import { createEmptyByKindMetrics, specForKind, specForModulePath } from "./specs.js";
import {
  ARCGIS_TO_COMPAT_EVENT_REMAP,
  CJS_REQUIRE_MANUAL_REASON,
  type ClientMigrationCodemodOptions,
  type ClientMigrationCodemodResult,
  type ClientMigrationSeam,
  type CodemodConstructorKind,
  type CodemodFileError,
  type CodemodFileResult,
  type CodemodMetrics,
  type CodemodTarget,
  DEFAULT_COMPAT_IMPORT_PATH,
  HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
  HONUA_MAPLIBRE_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
  HONUA_MAP_IMPORT_PATH,
  MAPLIBRE_IMPORT_PATH,
  MAPLIBRE_NAMESPACE,
  type MigrationTodo,
  type MigrationTodoDifficulty,
  SHADOWED_IMPORT_CONSTRUCTOR_REASON,
  SKIP_DIRS,
  SOURCE_EXTENSIONS,
  type SourceApiImportBinding,
  THIRD_PARTY_MAP_IMPORT_PATH,
  THIRD_PARTY_MAP_NAMESPACE,
  THIRD_PARTY_MAP_UNSUPPORTED_CONSTRUCTOR_REASON,
  THIRD_PARTY_MAP_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
  TODO_MARKER,
  type TextEdit,
  clientMigrationSeamReason,
  compareFileErrors,
  compareTodos,
  walk,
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

interface CodemodFileContext {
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

export function runClientMigrationCodemod(options: ClientMigrationCodemodOptions): ClientMigrationCodemodResult {
  const rootDir = path.resolve(options.rootDir);
  const files = collectSourceFiles(rootDir);
  const sourceFilesSet = new Set(files.map((file) => path.resolve(file)));
  const localArcGisReExports = buildLocalServiceReExportIndex(files, sourceFilesSet);
  const compatImportPath = options.compatImportPath ?? DEFAULT_COMPAT_IMPORT_PATH;
  const annotateTodos = options.annotateTodos ?? false;
  const target = options.target ?? "honua-compat";

  const metrics: CodemodMetrics = {
    totalCodemodScopedCallSites: 0,
    autoMigratedCallSites: 0,
    manualCallSites: 0,
    seamCallSites: 0,
    byKind: createEmptyByKindMetrics(),
  };
  const fileResults: CodemodFileResult[] = [];
  const manualTodos: MigrationTodo[] = [];
  const errors: CodemodFileError[] = [];

  for (const file of files) {
    let source: string;
    try {
      source = fs.readFileSync(file, "utf8");
    } catch (error) {
      errors.push({
        file,
        stage: "read",
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    let fileResult: CodemodFileTransformOutput;
    try {
      fileResult = codemodFile({
        file,
        source,
        compatImportPath,
        annotateTodos,
        target,
        localArcGisReExports,
        sourceFilesSet,
      });
    } catch (error) {
      errors.push({
        file,
        stage: "transform",
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    accumulateFileMetrics(metrics, manualTodos, fileResult);
    const recorded = recordFileResult(file, fileResult, { writeChanges: Boolean(options.write), errors });
    if (recorded) {
      fileResults.push(recorded);
    }
  }

  return {
    rootDir,
    target,
    filesScanned: files.length,
    filesChanged: fileResults.filter(hasFileChanges).length,
    metrics,
    fileResults: fileResults.sort((a, b) => a.file.localeCompare(b.file)),
    manualTodos: manualTodos.sort(compareTodos),
    errors: errors.length > 0 ? errors.sort(compareFileErrors) : undefined,
  };
}

function accumulateFileMetrics(
  metrics: CodemodMetrics,
  manualTodos: MigrationTodo[],
  fileResult: CodemodFileTransformOutput,
): void {
  for (const kind of fileResult.rewrittenKinds) {
    metrics.byKind[kind].autoMigrated += 1;
    metrics.byKind[kind].total += 1;
    metrics.autoMigratedCallSites += 1;
    metrics.totalCodemodScopedCallSites += 1;
  }
  for (const todo of fileResult.manualTodos) {
    metrics.byKind[todo.kind].manual += 1;
    metrics.byKind[todo.kind].total += 1;
    metrics.manualCallSites += 1;
    metrics.totalCodemodScopedCallSites += 1;
  }
  metrics.seamCallSites += fileResult.seamCallSites;
  manualTodos.push(...fileResult.manualTodos);
}

function hasFileChanges(item: {
  readonly rewrittenImports: number;
  readonly rewrittenConstructors: number;
  readonly rewrittenDynamicImports: number;
  readonly rewrittenEventNames: number;
  readonly addedCompatImport: boolean;
  readonly removedArcGisImports: number;
  readonly annotatedTodoComments: number;
}): boolean {
  return (
    item.rewrittenConstructors > 0 ||
    item.rewrittenImports > 0 ||
    item.rewrittenDynamicImports > 0 ||
    item.rewrittenEventNames > 0 ||
    item.addedCompatImport ||
    item.removedArcGisImports > 0 ||
    item.annotatedTodoComments > 0
  );
}

function recordFileResult(
  file: string,
  fileResult: CodemodFileTransformOutput,
  output: { readonly writeChanges: boolean; readonly errors: CodemodFileError[] },
): CodemodFileResult | undefined {
  if (hasFileChanges(fileResult)) {
    if (output.writeChanges && !tryWriteTransformedFile(file, fileResult.nextSource, output.errors)) {
      return undefined;
    }
    return {
      file,
      rewrittenImports: fileResult.rewrittenImports,
      rewrittenConstructors: fileResult.rewrittenConstructors,
      rewrittenDynamicImports: fileResult.rewrittenDynamicImports,
      rewrittenEventNames: fileResult.rewrittenEventNames,
      addedCompatImport: fileResult.addedCompatImport,
      removedArcGisImports: fileResult.removedArcGisImports,
      annotatedTodoComments: fileResult.annotatedTodoComments,
      seamCallSites: fileResult.seamCallSites,
      manualTodos: fileResult.manualTodos,
    };
  }
  if (fileResult.manualTodos.length > 0) {
    return {
      file,
      rewrittenImports: 0,
      rewrittenConstructors: 0,
      rewrittenDynamicImports: 0,
      rewrittenEventNames: 0,
      addedCompatImport: false,
      removedArcGisImports: 0,
      annotatedTodoComments: 0,
      seamCallSites: fileResult.seamCallSites,
      manualTodos: fileResult.manualTodos,
    };
  }
  return undefined;
}

function tryWriteTransformedFile(file: string, nextSource: string, errors: CodemodFileError[]): boolean {
  try {
    fs.writeFileSync(file, nextSource, "utf8");
    return true;
  } catch (error) {
    errors.push({
      file,
      stage: "write",
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function assertParsableSource(file: string, source: string): void {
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
  if (!syntaxError) {
    return;
  }

  const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, "\n");
  throw new Error(`Unable to parse source file: ${message}`);
}

interface CodemodFileInput {
  readonly file: string;
  readonly source: string;
  readonly compatImportPath: string;
  readonly annotateTodos: boolean;
  readonly target: CodemodTarget;
  readonly localArcGisReExports: ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>>;
  readonly sourceFilesSet: ReadonlySet<string>;
}

function codemodFile(input: CodemodFileInput): CodemodFileTransformOutput {
  assertParsableSource(input.file, input.source);
  const sourceFile = ts.createSourceFile(input.file, input.source, ts.ScriptTarget.Latest, true);
  const ctx = createCodemodFileContext(input, sourceFile);

  runPreWalkImportRewrites(ctx);
  walk(sourceFile, (node) => {
    if (visitDynamicImportNode(node, ctx)) return;
    if (visitEventOrReactiveWatchNode(node, ctx)) return;
    if (ts.isNewExpression(node)) {
      visitConstructorNewExpression(node, ctx);
    }
  });

  return finalizeCodemodEdits(ctx);
}

function createCodemodFileContext(input: CodemodFileInput, sourceFile: ts.SourceFile): CodemodFileContext {
  const { file, source, compatImportPath, annotateTodos, target, localArcGisReExports, sourceFilesSet } = input;
  const imports = collectSupportedImports({ sourceFile, file, localArcGisReExports, sourceFilesSet });
  const importsByLocalName = new Map<string, SourceApiImportBinding>();
  for (const importBinding of imports) {
    if (!importsByLocalName.has(importBinding.localName)) {
      importsByLocalName.set(importBinding.localName, importBinding);
    }
  }
  const shadowedImportLocalNames = collectShadowedImportLocalNames(sourceFile, new Set(importsByLocalName.keys()));
  const clientMigrationSeams = detectClientMigrationSeams({
    sourceFile,
    importsByLocalName,
    shadowedImportLocalNames,
    unmigratedConsumers: collectUnmigratedClientBindings(sourceFile),
  });
  const fileExtension = path.extname(file).toLowerCase();

  return {
    file,
    source,
    sourceFile,
    compatImportPath,
    annotateTodos,
    target,
    isCommonJsModule: fileExtension === ".cjs" || hasCommonJsExportMarkers(source),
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

function recordManualNodeTodo(
  ctx: CodemodFileContext,
  node: ts.Node,
  todo: {
    readonly kind: CodemodConstructorKind;
    readonly reason: string;
    readonly difficulty: MigrationTodoDifficulty;
    readonly commentReason?: string;
  },
): void {
  const commentReason = todo.commentReason ?? todo.reason;
  const nodeStart = node.getStart(ctx.sourceFile);
  const location = ctx.sourceFile.getLineAndCharacterOfPosition(nodeStart);
  ctx.manualTodos.push({
    kind: todo.kind,
    file: ctx.file,
    line: location.line + 1,
    column: location.character + 1,
    reason: todo.reason,
    difficulty: todo.difficulty,
  });
  if (ctx.annotateTodos) {
    const lineStart = findLineStartOffset(ctx.source, nodeStart);
    if (shouldInsertTodoComment(ctx.source, lineStart, nodeStart)) {
      ctx.todoCommentEdits.push({
        start: lineStart,
        end: lineStart,
        text: `// ${TODO_MARKER}[${todo.kind}]: ${commentReason}\n`,
      });
    }
  }
}

function runPreWalkImportRewrites(ctx: CodemodFileContext): void {
  const shared = {
    source: ctx.source,
    sourceFile: ctx.sourceFile,
    file: ctx.file,
    compatImportPath: ctx.compatImportPath,
    annotateTodos: ctx.annotateTodos,
    target: ctx.target,
  };
  const importRewriters = [
    rewriteEsriRequestImports,
    rewriteIdentityManagerImports,
    rewriteEsriConfigImports,
    rewriteReactiveUtilsImports,
    rewriteGeometryEngineImports,
    rewriteLocatorRestImports,
  ];
  for (const rewriter of importRewriters) {
    const result = rewriter(shared);
    ctx.importEdits.push(...result.edits);
    ctx.rewrittenKinds.push(...result.rewrittenKinds);
    ctx.manualTodos.push(...result.manualTodos);
    ctx.todoCommentEdits.push(...result.todoCommentEdits);
  }

  flagLoaderBoundConstructors({
    source: ctx.source,
    sourceFile: ctx.sourceFile,
    file: ctx.file,
    annotateTodos: ctx.annotateTodos,
    importsByLocalName: ctx.importsByLocalName,
    manualTodos: ctx.manualTodos,
    todoCommentEdits: ctx.todoCommentEdits,
  });

  if (ctx.target !== "honua-maplibre") {
    flagUncoveredGeometryEngineOps({
      sourceFile: ctx.sourceFile,
      source: ctx.source,
      file: ctx.file,
      annotateTodos: ctx.annotateTodos,
      localNames: collectGeometryEngineLocalNames(ctx.sourceFile),
      manualTodos: ctx.manualTodos,
      todoCommentEdits: ctx.todoCommentEdits,
    });
  }
}

function visitDynamicImportNode(node: ts.Node, ctx: CodemodFileContext): boolean {
  if (!isArcGisDynamicImportCall(node)) {
    return false;
  }
  const firstArg = node.arguments[0];
  if (!ts.isStringLiteral(firstArg)) {
    return true;
  }

  const spec = specForModulePath(firstArg.text);
  if (!spec) {
    return true;
  }

  if (ctx.target === "honua-compat") {
    ctx.dynamicImportEdits.push({
      start: node.getStart(ctx.sourceFile),
      end: node.getEnd(),
      text: buildCompatDynamicImportExpression(ctx.compatImportPath, spec.compatSymbol),
    });
    ctx.rewrittenKinds.push(spec.kind);
    return true;
  }

  if (ctx.target === "honua-maplibre") {
    recordManualNodeTodo(ctx, node, {
      kind: spec.kind,
      reason: HONUA_MAPLIBRE_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
      difficulty: "complex",
    });
    return true;
  }

  const targetExpression = buildThirdPartyMapDynamicImportExpression(spec.kind, ctx.esriLeafletNamespaceAlias);
  if (targetExpression) {
    ctx.dynamicImportEdits.push({
      start: node.getStart(ctx.sourceFile),
      end: node.getEnd(),
      text: targetExpression,
    });
    ctx.rewrittenKinds.push(spec.kind);
    ctx.requiresEsriLeafletImport = true;
    return true;
  }

  const fallbackSymbol = esriLeafletCompatFallbackSymbolForKind(spec.kind);
  if (fallbackSymbol) {
    ctx.dynamicImportEdits.push({
      start: node.getStart(ctx.sourceFile),
      end: node.getEnd(),
      text: buildCompatDynamicImportExpression(ctx.compatImportPath, fallbackSymbol),
    });
    ctx.rewrittenKinds.push(spec.kind);
    ctx.requiredCompatSymbols.add(fallbackSymbol);
    return true;
  }

  recordManualNodeTodo(ctx, node, {
    kind: spec.kind,
    reason: THIRD_PARTY_MAP_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
    difficulty: "complex",
  });
  return true;
}

function visitEventOrReactiveWatchNode(node: ts.Node, ctx: CodemodFileContext): boolean {
  if (
    ctx.imports.length > 0 &&
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    (node.expression.name.text === "on" || node.expression.name.text === "watch") &&
    node.arguments.length >= 1 &&
    ts.isStringLiteral(node.arguments[0])
  ) {
    const literal = node.arguments[0];
    const remapped = ARCGIS_TO_COMPAT_EVENT_REMAP[literal.text];
    const receiverKey = resolveReceiverKey(node.expression);
    if (remapped && receiverKey && ctx.trackedReceiverKeys.has(receiverKey)) {
      ctx.eventNameEdits.push({
        start: literal.getStart(ctx.sourceFile),
        end: literal.getEnd(),
        text: `"${remapped}"`,
      });
    }
    return true;
  }

  const isNamespaceWatch =
    ts.isCallExpression(node) &&
    node.arguments.length >= 2 &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    ctx.reactiveUtilsLocals.namespaceNames.has(node.expression.expression.text) &&
    node.expression.name.text === "watch";

  const isDirectWatch =
    ts.isCallExpression(node) &&
    node.arguments.length >= 2 &&
    ts.isIdentifier(node.expression) &&
    ctx.reactiveUtilsLocals.watchNames.has(node.expression.text);

  if (isNamespaceWatch || isDirectWatch) {
    const parsed = parseReactiveUtilsWatchAccessor(node.arguments[0], ctx.trackedReceiverKeys);
    handleReactiveUtilsWatchAccessor({
      node,
      accessor: node.arguments[0],
      parsed,
      sourceFile: ctx.sourceFile,
      source: ctx.source,
      file: ctx.file,
      annotateTodos: ctx.annotateTodos,
      eventNameEdits: ctx.eventNameEdits,
      manualTodos: ctx.manualTodos,
      todoCommentEdits: ctx.todoCommentEdits,
    });
    return true;
  }

  return false;
}

function visitConstructorNewExpression(node: ts.NewExpression, ctx: CodemodFileContext): void {
  const rewriteTarget = resolveConstructorRewriteTarget(node.expression, ctx.sourceFile, ctx.importsByLocalName);
  if (!rewriteTarget) {
    return;
  }

  const importBinding = rewriteTarget.binding;
  if (ctx.shadowedImportLocalNames.has(importBinding.localName)) {
    recordManualNodeTodo(ctx, node, {
      kind: importBinding.kind,
      reason: `${SHADOWED_IMPORT_CONSTRUCTOR_REASON} (${importBinding.localName})`,
      difficulty: "trivial",
      commentReason: SHADOWED_IMPORT_CONSTRUCTOR_REASON,
    });
    return;
  }

  const seam = ctx.clientMigrationSeams.get(node.getStart(ctx.sourceFile));
  if (seam) {
    const reason = clientMigrationSeamReason(specForKind(importBinding.kind).compatSymbol, seam);
    recordManualNodeTodo(ctx, node, { kind: importBinding.kind, reason, difficulty: "moderate" });
    ctx.seamCallSites += 1;
    return;
  }

  if (ctx.isCommonJsModule && importBinding.sourceKind === "require" && ctx.target !== "honua-compat") {
    recordManualNodeTodo(ctx, node, {
      kind: importBinding.kind,
      reason: CJS_REQUIRE_MANUAL_REASON,
      difficulty: "moderate",
    });
    return;
  }

  if (ctx.target === "honua-maplibre" && importBinding.kind === "web-map") {
    rewriteHonuaMapLibreWebMapConstructor(node, ctx);
    return;
  }

  const safeCheck = isSafeConstructorCall(importBinding.kind, node, ctx.target);
  if (!safeCheck.ok) {
    recordManualNodeTodo(ctx, node, { kind: importBinding.kind, reason: safeCheck.reason, difficulty: "moderate" });
    return;
  }

  applySafeConstructorRewrite(node, rewriteTarget, ctx);
}

function rewriteHonuaMapLibreWebMapConstructor(node: ts.NewExpression, ctx: CodemodFileContext): void {
  const webmapOutcome = handleHonuaMapLibreWebMapNewExpression(node, ctx.sourceFile);
  if (webmapOutcome.kind !== "rewrite") {
    recordManualNodeTodo(ctx, node, { kind: "web-map", reason: webmapOutcome.reason, difficulty: "complex" });
    return;
  }

  ctx.constructorEdits.push({
    start: node.getStart(ctx.sourceFile),
    end: node.getEnd(),
    text: webmapOutcome.text,
  });
  ctx.requiredHonuaMapLibreSymbols.add("webmapJsonToMapLibreStyle");
  ctx.rewrittenKinds.push("web-map");
  for (const gap of webmapOutcome.manualGaps) {
    recordManualNodeTodo(ctx, node, {
      kind: "web-map",
      reason: formatWebMapMapLibreGapReason(gap),
      difficulty: "complex",
    });
  }
}

function applySafeConstructorRewrite(
  node: ts.NewExpression,
  rewriteTarget: { readonly binding: SourceApiImportBinding; readonly start: number; readonly end: number },
  ctx: CodemodFileContext,
): void {
  const importBinding = rewriteTarget.binding;
  if (ctx.target === "honua-compat") {
    const spec = specForKind(importBinding.kind);
    ctx.requiredCompatSymbols.add(spec.compatSymbol);
    ctx.constructorEdits.push({
      start: rewriteTarget.start,
      end: rewriteTarget.end,
      text: spec.compatSymbol,
    });
    if (importBinding.kind === "query") {
      ctx.constructorEdits.push(...buildQueryArgumentRewrite(node, ctx.sourceFile, ctx.source));
    }
    ctx.rewrittenKinds.push(importBinding.kind);
    return;
  }

  if (ctx.target === "honua-maplibre") {
    const replacement = buildHonuaMapLibreConstructorExpression(importBinding.kind, node, {
      sourceFile: ctx.sourceFile,
      mapLibreNamespaceAlias: ctx.mapLibreNamespaceAlias,
    });
    if (!replacement) {
      recordManualNodeTodo(ctx, node, {
        kind: importBinding.kind,
        reason: HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
        difficulty: "complex",
      });
      return;
    }
    ctx.constructorEdits.push({
      start: node.getStart(ctx.sourceFile),
      end: node.getEnd(),
      text: replacement.text,
    });
    for (const symbol of replacement.helperSymbols) {
      ctx.requiredHonuaMapLibreSymbols.add(symbol);
    }
    if (replacement.requiresMapLibreImport) {
      ctx.requiresMapLibreImport = true;
    }
    ctx.rewrittenKinds.push(importBinding.kind);
    return;
  }

  const forcedFallbackSymbol = resolveEsriLeafletForcedCompatFallbackSymbol(importBinding.kind, node, {
    sourceFile: ctx.sourceFile,
    usageIndex: ctx.identifierMemberUsage,
  });
  if (forcedFallbackSymbol) {
    ctx.requiredCompatSymbols.add(forcedFallbackSymbol);
    ctx.constructorEdits.push({
      start: rewriteTarget.start,
      end: rewriteTarget.end,
      text: forcedFallbackSymbol,
    });
    ctx.rewrittenKinds.push(importBinding.kind);
    return;
  }

  const replacement = buildThirdPartyMapConstructorExpression(importBinding.kind, node, {
    sourceFile: ctx.sourceFile,
    namespaceAlias: ctx.esriLeafletNamespaceAlias,
  });
  if (replacement) {
    ctx.constructorEdits.push({
      start: node.getStart(ctx.sourceFile),
      end: node.getEnd(),
      text: replacement,
    });
    ctx.rewrittenKinds.push(importBinding.kind);
    ctx.requiresEsriLeafletImport = true;
    return;
  }

  const fallbackSymbol = esriLeafletCompatFallbackSymbolForKind(importBinding.kind);
  if (fallbackSymbol) {
    ctx.requiredCompatSymbols.add(fallbackSymbol);
    ctx.constructorEdits.push({
      start: rewriteTarget.start,
      end: rewriteTarget.end,
      text: fallbackSymbol,
    });
    ctx.rewrittenKinds.push(importBinding.kind);
    return;
  }

  recordManualNodeTodo(ctx, node, {
    kind: importBinding.kind,
    reason: THIRD_PARTY_MAP_UNSUPPORTED_CONSTRUCTOR_REASON,
    difficulty: "complex",
  });
}

function finalizeCodemodEdits(ctx: CodemodFileContext): CodemodFileTransformOutput {
  if (
    ctx.constructorEdits.length === 0 &&
    ctx.dynamicImportEdits.length === 0 &&
    ctx.eventNameEdits.length === 0 &&
    ctx.importEdits.length === 0
  ) {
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
      manualTodos: ctx.manualTodos.sort(compareTodos),
    };
  }

  let transformed = applyTextEdits(ctx.source, [
    ...ctx.importEdits,
    ...ctx.constructorEdits,
    ...ctx.dynamicImportEdits,
    ...ctx.eventNameEdits,
    ...ctx.todoCommentEdits,
  ]);
  const removedArcGisImports = removeUnusedArcGisImports(ctx.file, transformed);
  transformed = removedArcGisImports.nextSource;

  let addedCompatImport = false;
  const compatSymbols = Array.from(ctx.requiredCompatSymbols).sort();
  if (compatSymbols.length > 0) {
    const compatImportResult = ctx.isCommonJsModule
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
    transformed = compatImportResult.nextSource;
    addedCompatImport = compatImportResult.changed;
  }

  const honuaMapLibreSymbols = Array.from(ctx.requiredHonuaMapLibreSymbols).sort();
  if (honuaMapLibreSymbols.length > 0) {
    const mapSymbols = honuaMapLibreSymbols.filter((symbol) => symbol === "webmapJsonToMapLibreStyle");
    const compatMapSymbols = honuaMapLibreSymbols.filter((symbol) => symbol !== "webmapJsonToMapLibreStyle");
    if (mapSymbols.length > 0) {
      const mapImportResult = ensureCompatNamedImports({
        file: ctx.file,
        source: transformed,
        symbols: mapSymbols,
        importPath: "@honua/sdk-js/map",
      });
      transformed = mapImportResult.nextSource;
      addedCompatImport = addedCompatImport || mapImportResult.changed;
    }
    if (compatMapSymbols.length > 0) {
      const honuaImportResult = ensureCompatNamedImports({
        file: ctx.file,
        source: transformed,
        symbols: compatMapSymbols,
        importPath: HONUA_MAP_IMPORT_PATH,
      });
      transformed = honuaImportResult.nextSource;
      addedCompatImport = addedCompatImport || honuaImportResult.changed;
    }
  }

  if (ctx.target === "honua-maplibre" && ctx.requiresMapLibreImport) {
    const mapLibreImportResult = ensureNamespaceImport({
      file: ctx.file,
      source: transformed,
      importPath: MAPLIBRE_IMPORT_PATH,
      namespaceAlias: ctx.mapLibreNamespaceAlias,
    });
    transformed = mapLibreImportResult.nextSource;
    addedCompatImport = addedCompatImport || mapLibreImportResult.changed;
  }

  if (ctx.target === "esri-leaflet" && ctx.requiresEsriLeafletImport) {
    const esriLeafletImportResult = ensureNamespaceImport({
      file: ctx.file,
      source: transformed,
      importPath: THIRD_PARTY_MAP_IMPORT_PATH,
      namespaceAlias: ctx.esriLeafletNamespaceAlias,
    });
    transformed = esriLeafletImportResult.nextSource;
    addedCompatImport = addedCompatImport || esriLeafletImportResult.changed;
  }

  return {
    nextSource: transformed,
    rewrittenImports: ctx.importEdits.length,
    rewrittenConstructors: ctx.constructorEdits.length,
    rewrittenDynamicImports: ctx.dynamicImportEdits.length,
    rewrittenEventNames: ctx.eventNameEdits.length,
    rewrittenKinds: ctx.rewrittenKinds,
    addedCompatImport,
    removedArcGisImports: removedArcGisImports.removedCount,
    annotatedTodoComments: ctx.todoCommentEdits.length,
    seamCallSites: ctx.seamCallSites,
    manualTodos: ctx.manualTodos.sort(compareTodos),
  };
}

function collectSourceFiles(rootDir: string): string[] {
  const queue = [rootDir];
  const result: string[] = [];

  while (queue.length > 0) {
    const current = queue.pop()!;
    enqueueDirectoryEntries(current, queue, result);
  }

  return result;
}

function enqueueDirectoryEntries(dir: string, queue: string[], result: string[]): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
      queue.push(fullPath);
    } else if (!entry.isDirectory() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      result.push(fullPath);
    }
  }
}
