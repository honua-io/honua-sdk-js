import ts from "typescript";
import {
  buildCompatDynamicImportExpression,
  buildThirdPartyMapDynamicImportExpression,
  esriLeafletCompatFallbackSymbolForKind,
  isArcGisDynamicImportCall,
  isSafeConstructorCall,
} from "./constructors.js";
import { findLineStartOffset, resolveConstructorRewriteTarget, shouldInsertTodoComment } from "./emitter.js";
import { ConstructorCallRewriter } from "./file-constructor-rewrite.js";
import {
  type CodemodFileContext,
  type CodemodFileInput,
  type CodemodFileTransformOutput,
  assertParsableSource,
  createCodemodFileContext,
  finalizeCodemodEdits,
} from "./file-finalize.js";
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
  handleReactiveUtilsWatchAccessor,
  parseReactiveUtilsWatchAccessor,
  resolveReceiverKey,
} from "./seams-and-events.js";
import { specForKind, specForModulePath } from "./specs.js";
import {
  ARCGIS_TO_COMPAT_EVENT_REMAP,
  CJS_REQUIRE_MANUAL_REASON,
  type CodemodConstructorKind,
  HONUA_MAPLIBRE_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
  type MigrationTodoDifficulty,
  SHADOWED_IMPORT_CONSTRUCTOR_REASON,
  type SourceApiImportBinding,
  THIRD_PARTY_MAP_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
  TODO_MARKER,
  clientMigrationSeamReason,
  walk,
} from "./types.js";

export type { CodemodFileInput, CodemodFileTransformOutput } from "./file-finalize.js";

const PRE_WALK_IMPORT_REWRITERS = [
  rewriteEsriRequestImports,
  rewriteIdentityManagerImports,
  rewriteEsriConfigImports,
  rewriteReactiveUtilsImports,
  rewriteGeometryEngineImports,
  rewriteLocatorRestImports,
] as const;

export function codemodFile(input: CodemodFileInput): CodemodFileTransformOutput {
  assertParsableSource(input.file, input.source);
  const sourceFile = ts.createSourceFile(input.file, input.source, ts.ScriptTarget.Latest, true);
  return new CodemodFileTransformer(createCodemodFileContext(input, sourceFile)).transform();
}

class CodemodFileTransformer {
  readonly #ctx: CodemodFileContext;
  readonly #constructorRewriter: ConstructorCallRewriter;

  public constructor(ctx: CodemodFileContext) {
    this.#ctx = ctx;
    this.#constructorRewriter = new ConstructorCallRewriter(ctx, (node, todo) =>
      this.#recordManualNodeTodo(node, todo),
    );
  }

  public transform(): CodemodFileTransformOutput {
    this.#runPreWalkImportRewrites();
    walk(this.#ctx.sourceFile, (node) => {
      if (this.#visitDynamicImportNode(node)) return;
      if (this.#visitEventOrReactiveWatchNode(node)) return;
      if (ts.isNewExpression(node)) this.#visitConstructorNewExpression(node);
    });
    return finalizeCodemodEdits(this.#ctx);
  }

  #recordManualNodeTodo(
    node: ts.Node,
    todo: {
      readonly kind: CodemodConstructorKind;
      readonly reason: string;
      readonly difficulty: MigrationTodoDifficulty;
      readonly commentReason?: string;
    },
  ): void {
    const commentReason = todo.commentReason ?? todo.reason;
    const nodeStart = node.getStart(this.#ctx.sourceFile);
    const location = this.#ctx.sourceFile.getLineAndCharacterOfPosition(nodeStart);
    this.#ctx.manualTodos.push({
      kind: todo.kind,
      file: this.#ctx.file,
      line: location.line + 1,
      column: location.character + 1,
      reason: todo.reason,
      difficulty: todo.difficulty,
    });
    if (!this.#ctx.annotateTodos) return;
    const lineStart = findLineStartOffset(this.#ctx.source, nodeStart);
    if (shouldInsertTodoComment(this.#ctx.source, lineStart, nodeStart)) {
      this.#ctx.todoCommentEdits.push({
        start: lineStart,
        end: lineStart,
        text: `// ${TODO_MARKER}[${todo.kind}]: ${commentReason}\n`,
      });
    }
  }

  #runPreWalkImportRewrites(): void {
    const shared = {
      source: this.#ctx.source,
      sourceFile: this.#ctx.sourceFile,
      file: this.#ctx.file,
      compatImportPath: this.#ctx.compatImportPath,
      annotateTodos: this.#ctx.annotateTodos,
      target: this.#ctx.target,
    };
    for (const rewriter of PRE_WALK_IMPORT_REWRITERS) {
      const result = rewriter(shared);
      this.#ctx.importEdits.push(...result.edits);
      this.#ctx.rewrittenKinds.push(...result.rewrittenKinds);
      this.#ctx.manualTodos.push(...result.manualTodos);
      this.#ctx.todoCommentEdits.push(...result.todoCommentEdits);
    }
    flagLoaderBoundConstructors({
      source: this.#ctx.source,
      sourceFile: this.#ctx.sourceFile,
      file: this.#ctx.file,
      annotateTodos: this.#ctx.annotateTodos,
      importsByLocalName: this.#ctx.importsByLocalName,
      manualTodos: this.#ctx.manualTodos,
      todoCommentEdits: this.#ctx.todoCommentEdits,
    });
    if (this.#ctx.target !== "honua-maplibre") {
      flagUncoveredGeometryEngineOps({
        sourceFile: this.#ctx.sourceFile,
        source: this.#ctx.source,
        file: this.#ctx.file,
        annotateTodos: this.#ctx.annotateTodos,
        localNames: collectGeometryEngineLocalNames(this.#ctx.sourceFile),
        manualTodos: this.#ctx.manualTodos,
        todoCommentEdits: this.#ctx.todoCommentEdits,
      });
    }
  }

  #visitDynamicImportNode(node: ts.Node): boolean {
    if (!isArcGisDynamicImportCall(node)) return false;
    const firstArg = node.arguments[0];
    if (!ts.isStringLiteral(firstArg)) return true;
    const spec = specForModulePath(firstArg.text);
    if (!spec) return true;

    if (this.#ctx.target === "honua-compat") {
      this.#pushDynamicImportEdit(
        node,
        buildCompatDynamicImportExpression(this.#ctx.compatImportPath, spec.compatSymbol),
      );
      this.#ctx.rewrittenKinds.push(spec.kind);
      return true;
    }
    if (this.#ctx.target === "honua-maplibre") {
      this.#recordManualNodeTodo(node, {
        kind: spec.kind,
        reason: HONUA_MAPLIBRE_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
        difficulty: "complex",
      });
      return true;
    }
    this.#rewriteEsriLeafletDynamicImport(node, spec.kind);
    return true;
  }

  #rewriteEsriLeafletDynamicImport(node: ts.CallExpression, kind: CodemodConstructorKind): void {
    const targetExpression = buildThirdPartyMapDynamicImportExpression(kind, this.#ctx.esriLeafletNamespaceAlias);
    if (targetExpression) {
      this.#pushDynamicImportEdit(node, targetExpression);
      this.#ctx.rewrittenKinds.push(kind);
      this.#ctx.requiresEsriLeafletImport = true;
      return;
    }
    const fallbackSymbol = esriLeafletCompatFallbackSymbolForKind(kind);
    if (fallbackSymbol) {
      this.#pushDynamicImportEdit(node, buildCompatDynamicImportExpression(this.#ctx.compatImportPath, fallbackSymbol));
      this.#ctx.rewrittenKinds.push(kind);
      this.#ctx.requiredCompatSymbols.add(fallbackSymbol);
      return;
    }
    this.#recordManualNodeTodo(node, {
      kind,
      reason: THIRD_PARTY_MAP_UNSUPPORTED_DYNAMIC_IMPORT_REASON,
      difficulty: "complex",
    });
  }

  #pushDynamicImportEdit(node: ts.CallExpression, text: string): void {
    this.#ctx.dynamicImportEdits.push({ start: node.getStart(this.#ctx.sourceFile), end: node.getEnd(), text });
  }

  #visitEventOrReactiveWatchNode(node: ts.Node): boolean {
    if (this.#tryVisitReceiverEventCall(node)) return true;
    if (!ts.isCallExpression(node) || node.arguments.length < 2) return false;
    if (!this.#isReactiveUtilsWatchCall(node.expression)) return false;

    const parsed = parseReactiveUtilsWatchAccessor(node.arguments[0], this.#ctx.trackedReceiverKeys);
    handleReactiveUtilsWatchAccessor({
      node,
      accessor: node.arguments[0],
      parsed,
      sourceFile: this.#ctx.sourceFile,
      source: this.#ctx.source,
      file: this.#ctx.file,
      annotateTodos: this.#ctx.annotateTodos,
      eventNameEdits: this.#ctx.eventNameEdits,
      manualTodos: this.#ctx.manualTodos,
      todoCommentEdits: this.#ctx.todoCommentEdits,
    });
    return true;
  }

  #tryVisitReceiverEventCall(node: ts.Node): boolean {
    if (
      this.#ctx.imports.length === 0 ||
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      (node.expression.name.text !== "on" && node.expression.name.text !== "watch") ||
      node.arguments.length < 1 ||
      !ts.isStringLiteral(node.arguments[0])
    ) {
      return false;
    }
    const literal = node.arguments[0];
    const remapped = ARCGIS_TO_COMPAT_EVENT_REMAP[literal.text];
    const receiverKey = resolveReceiverKey(node.expression);
    if (remapped && receiverKey && this.#ctx.trackedReceiverKeys.has(receiverKey)) {
      this.#ctx.eventNameEdits.push({
        start: literal.getStart(this.#ctx.sourceFile),
        end: literal.getEnd(),
        text: `"${remapped}"`,
      });
    }
    return true;
  }

  #isReactiveUtilsWatchCall(callee: ts.Expression): boolean {
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      this.#ctx.reactiveUtilsLocals.namespaceNames.has(callee.expression.text) &&
      callee.name.text === "watch"
    ) {
      return true;
    }
    return ts.isIdentifier(callee) && this.#ctx.reactiveUtilsLocals.watchNames.has(callee.text);
  }

  #visitConstructorNewExpression(node: ts.NewExpression): void {
    const rewriteTarget = resolveConstructorRewriteTarget(
      node.expression,
      this.#ctx.sourceFile,
      this.#ctx.importsByLocalName,
    );
    if (!rewriteTarget) return;
    const importBinding = rewriteTarget.binding;
    if (this.#recordConstructorManualTodo(node, importBinding)) return;
    if (this.#ctx.target === "honua-maplibre" && importBinding.kind === "web-map") {
      this.#constructorRewriter.rewriteWebMapForMapLibre(node);
      return;
    }
    const safeCheck = isSafeConstructorCall(importBinding.kind, node, this.#ctx.target);
    if (!safeCheck.ok) {
      this.#recordManualNodeTodo(node, { kind: importBinding.kind, reason: safeCheck.reason, difficulty: "moderate" });
      return;
    }
    this.#constructorRewriter.applySafeRewrite(node, rewriteTarget);
  }

  #recordConstructorManualTodo(node: ts.NewExpression, importBinding: SourceApiImportBinding): boolean {
    if (this.#ctx.shadowedImportLocalNames.has(importBinding.localName)) {
      this.#recordManualNodeTodo(node, {
        kind: importBinding.kind,
        reason: `${SHADOWED_IMPORT_CONSTRUCTOR_REASON} (${importBinding.localName})`,
        difficulty: "trivial",
        commentReason: SHADOWED_IMPORT_CONSTRUCTOR_REASON,
      });
      return true;
    }
    const seam = this.#ctx.clientMigrationSeams.get(node.getStart(this.#ctx.sourceFile));
    if (seam) {
      const reason = clientMigrationSeamReason(specForKind(importBinding.kind).compatSymbol, seam);
      this.#recordManualNodeTodo(node, { kind: importBinding.kind, reason, difficulty: "moderate" });
      this.#ctx.seamCallSites += 1;
      return true;
    }
    if (this.#ctx.isCommonJsModule && importBinding.sourceKind === "require" && this.#ctx.target !== "honua-compat") {
      this.#recordManualNodeTodo(node, {
        kind: importBinding.kind,
        reason: CJS_REQUIRE_MANUAL_REASON,
        difficulty: "moderate",
      });
      return true;
    }
    return false;
  }
}
