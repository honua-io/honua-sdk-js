import ts from "typescript";
import { readAmdDependencies, readImportEqualsBinding } from "../loader-bindings.js";
import { findLineStartOffset, shouldInsertTodoComment } from "./emitter.js";
import { resolveSupportedArcGisModuleKind, specForModulePath } from "./specs.js";
import {
  AMD_DEPENDENCY_MANUAL_REASON,
  type CodemodConstructorKind,
  GEOMETRY_ENGINE_COVERED_OPS,
  IMPORT_EQUALS_MANUAL_REASON,
  type MigrationTodo,
  type SourceApiImportBinding,
  TODO_MARKER,
  type TextEdit,
  geometryEngineUncoveredOpReason,
  walk,
} from "./types.js";

interface LoaderBoundClientApiBinding {
  kind: CodemodConstructorKind;
  reason: string;
}

function collectLoaderBoundClientBindings(sourceFile: ts.SourceFile): Map<string, LoaderBoundClientApiBinding> {
  const bindings = new Map<string, LoaderBoundClientApiBinding>();
  walk(sourceFile, (node) => {
    const importEquals = readImportEqualsBinding(node);
    if (importEquals) {
      const kind = resolveSupportedArcGisModuleKind(importEquals.modulePath);
      if (kind && !bindings.has(importEquals.localName)) {
        bindings.set(importEquals.localName, { kind, reason: IMPORT_EQUALS_MANUAL_REASON });
      }
      return;
    }
    if (!ts.isCallExpression(node)) return;
    const dependencies = readAmdDependencies(node);
    if (!dependencies) return;
    for (const dependency of dependencies) {
      if (!dependency.localName) continue;
      const kind = resolveSupportedArcGisModuleKind(dependency.specifier.text);
      if (kind && !bindings.has(dependency.localName)) {
        bindings.set(dependency.localName, { kind, reason: AMD_DEPENDENCY_MANUAL_REASON });
      }
    }
  });
  return bindings;
}

export function flagLoaderBoundConstructors(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  annotateTodos: boolean;
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}): void {
  const bindings = collectLoaderBoundClientBindings(options.sourceFile);
  if (bindings.size === 0) return;
  walk(options.sourceFile, (node) => {
    if (!ts.isNewExpression(node) || !ts.isIdentifier(node.expression)) return;
    const localName = node.expression.text;
    if (options.importsByLocalName.has(localName)) return;
    const binding = bindings.get(localName);
    if (!binding) return;
    recordNodeManualTodo(options, node.getStart(options.sourceFile), {
      kind: binding.kind,
      reason: binding.reason,
      difficulty: "complex",
    });
  });
}

function recordNodeManualTodo(
  options: {
    readonly source: string;
    readonly sourceFile: ts.SourceFile;
    readonly file: string;
    readonly annotateTodos: boolean;
    readonly manualTodos: MigrationTodo[];
    readonly todoCommentEdits: TextEdit[];
  },
  nodeStart: number,
  entry: {
    readonly kind: CodemodConstructorKind;
    readonly reason: string;
    readonly difficulty: "moderate" | "complex";
  },
): void {
  const location = options.sourceFile.getLineAndCharacterOfPosition(nodeStart);
  options.manualTodos.push({
    kind: entry.kind,
    file: options.file,
    line: location.line + 1,
    column: location.character + 1,
    reason: entry.reason,
    difficulty: entry.difficulty,
  });
  if (!options.annotateTodos) return;
  const lineStart = findLineStartOffset(options.source, nodeStart);
  if (shouldInsertTodoComment(options.source, lineStart, nodeStart)) {
    options.todoCommentEdits.push({
      start: lineStart,
      end: lineStart,
      text: `// ${TODO_MARKER}[${entry.kind}]: ${entry.reason}\n`,
    });
  }
}

export function collectGeometryEngineLocalNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    for (const localName of extractGeometryEngineStatementLocals(statement)) {
      names.add(localName);
    }
  }
  return names;
}

function extractGeometryEngineStatementLocals(statement: ts.Statement): string[] {
  if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
  if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "geometry-engine") return [];
  const importClause = statement.importClause;
  if (!importClause) return [];
  const locals: string[] = importClause.name ? [importClause.name.text] : [];
  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    locals.push(namedBindings.name.text);
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    const matched = namedBindings.elements.filter((element) => {
      const importedName = element.propertyName?.text ?? element.name.text;
      return importedName === "default" || importedName === "geometryEngineCompat";
    });
    locals.push(...matched.map((element) => element.name.text));
  }
  return locals;
}

export function flagUncoveredGeometryEngineOps(options: {
  sourceFile: ts.SourceFile;
  source: string;
  file: string;
  annotateTodos: boolean;
  localNames: ReadonlySet<string>;
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}): void {
  if (options.localNames.size === 0) return;
  const seen = new Set<string>();
  walk(options.sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const access = node.expression;
    if (!ts.isIdentifier(access.expression) || !options.localNames.has(access.expression.text)) return;
    const op = access.name.text;
    if (GEOMETRY_ENGINE_COVERED_OPS.has(op)) return;
    const nodeStart = node.getStart(options.sourceFile);
    const dedupeKey = `${nodeStart}:${op}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    recordNodeManualTodo(options, nodeStart, {
      kind: "geometry-engine",
      reason: geometryEngineUncoveredOpReason(op),
      difficulty: "moderate",
    });
  });
}
