import ts from "typescript";
import {
  applyTextEdits,
  extractModulePathFromRequireInitializer,
  findLineStartOffset,
  shouldInsertTodoComment,
} from "./emitter-ast.js";
import {
  type CodemodConstructorKind,
  type MigrationTodo,
  type SourceApiImportBinding,
  TODO_MARKER,
  type TextEdit,
} from "./types.js";

export * from "./emitter-ast.js";

export interface ImportManualTodoEntry {
  readonly kind: CodemodConstructorKind;
  readonly reason: string;
  readonly manualTodos: MigrationTodo[];
  readonly todoCommentEdits: TextEdit[];
}

export function pushImportManualTodo(
  options: {
    source: string;
    sourceFile: ts.SourceFile;
    file: string;
    annotateTodos: boolean;
  },
  statement: ts.ImportDeclaration,
  entry: ImportManualTodoEntry,
): void {
  const { kind, reason, manualTodos, todoCommentEdits } = entry;
  const nodeStart = statement.getStart(options.sourceFile);
  const location = options.sourceFile.getLineAndCharacterOfPosition(nodeStart);
  manualTodos.push({
    kind,
    file: options.file,
    line: location.line + 1,
    column: location.character + 1,
    reason,
    difficulty: "complex",
  });
  if (!options.annotateTodos) return;
  const lineStart = findLineStartOffset(options.source, nodeStart);
  if (shouldInsertTodoComment(options.source, lineStart, nodeStart)) {
    todoCommentEdits.push({
      start: lineStart,
      end: lineStart,
      text: `// ${TODO_MARKER}[${kind}]: ${reason}\n`,
    });
  }
}

export function renderImportSpecifier(importedName: string, localName: string): string {
  return importedName === localName ? importedName : `${importedName} as ${localName}`;
}

export function hasCommonJsExportMarkers(source: string): boolean {
  return /\bmodule\.exports\b/.test(source) || /\bexports\.[A-Za-z_$][A-Za-z0-9_$]*\b/.test(source);
}

export function resolveConstructorRewriteTarget(
  expression: ts.Expression,
  sourceFile: ts.SourceFile,
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>,
): { binding: SourceApiImportBinding; start: number; end: number } | undefined {
  if (ts.isIdentifier(expression)) {
    const binding = importsByLocalName.get(expression.text);
    if (!binding || binding.importStyle !== "identifier") return undefined;
    return { binding, start: expression.getStart(sourceFile), end: expression.getEnd() };
  }
  if (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === "default" &&
    ts.isIdentifier(expression.expression)
  ) {
    const binding = importsByLocalName.get(expression.expression.text);
    if (!binding || binding.importStyle !== "namespace-default") return undefined;
    return { binding, start: expression.getStart(sourceFile), end: expression.getEnd() };
  }
  return undefined;
}

export function ensureCompatNamedImports(input: {
  readonly file: string;
  readonly source: string;
  readonly symbols: readonly string[];
  readonly importPath: string;
}): { nextSource: string; changed: boolean } {
  const { file, source, symbols, importPath } = input;
  if (symbols.length === 0) return { nextSource: source, changed: false };
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== importPath) continue;
    return mergeIntoExistingImportStatement(sourceFile, source, { statement, symbols, importPath });
  }
  const importLine = buildNamedImportText(importPath, undefined, symbols);
  return {
    nextSource: insertStatementAtOffset(source, findImportInsertionIndex(sourceFile), importLine),
    changed: true,
  };
}

function mergeIntoExistingImportStatement(
  sourceFile: ts.SourceFile,
  source: string,
  target: {
    readonly statement: ts.ImportDeclaration;
    readonly symbols: readonly string[];
    readonly importPath: string;
  },
): { nextSource: string; changed: boolean } {
  const { statement, symbols, importPath } = target;
  const importClause = statement.importClause;
  const namedBindings = importClause?.namedBindings;
  if (namedBindings && ts.isNamedImports(namedBindings)) {
    const existingSpecifiers = namedBindings.elements.map((element) => element.getText(sourceFile));
    const existingLocalNames = new Set(namedBindings.elements.map((element) => element.name.text));
    const missing = symbols.filter((symbol) => !existingLocalNames.has(symbol));
    if (missing.length === 0) return { nextSource: source, changed: false };
    const replacement = buildNamedImportText(importPath, importClause?.name?.text, [...existingSpecifiers, ...missing]);
    const nextSource = applyTextEdits(source, [
      { start: statement.getStart(sourceFile), end: statement.getEnd(), text: replacement },
    ]);
    return { nextSource, changed: true };
  }
  const importLine = `${buildNamedImportText(importPath, undefined, symbols)}\n`;
  const insertion = statement.getEnd();
  return { nextSource: `${source.slice(0, insertion)}\n${importLine}${source.slice(insertion)}`, changed: true };
}

export function ensureCompatNamedRequire(input: {
  readonly file: string;
  readonly source: string;
  readonly symbols: readonly string[];
  readonly importPath: string;
}): { nextSource: string; changed: boolean } {
  const { file, source, symbols, importPath } = input;
  if (symbols.length === 0) return { nextSource: source, changed: false };
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const updated = tryMergeIntoRequireStatement(sourceFile, source, { statement, symbols, importPath });
    if (updated) return updated;
  }
  const requireLine = `const { ${[...symbols].sort().join(", ")} } = require("${importPath}");`;
  const insertionIndex = findRequireInsertionIndexAfterDirectives(sourceFile, source);
  return { nextSource: insertStatementAtOffset(source, insertionIndex, requireLine), changed: true };
}

function tryMergeIntoRequireStatement(
  sourceFile: ts.SourceFile,
  source: string,
  target: {
    readonly statement: ts.VariableStatement;
    readonly symbols: readonly string[];
    readonly importPath: string;
  },
): { nextSource: string; changed: boolean } | undefined {
  for (const declaration of target.statement.declarationList.declarations) {
    const modulePath = declaration.initializer
      ? extractModulePathFromRequireInitializer(declaration.initializer)
      : undefined;
    if (modulePath !== target.importPath || !ts.isObjectBindingPattern(declaration.name)) continue;
    const { existingExportedNames, renderedSpecifiers } = collectRequireObjectBindingNames(declaration.name);
    const missing = target.symbols.filter((symbol) => !existingExportedNames.has(symbol));
    if (missing.length === 0) return { nextSource: source, changed: false };
    const replacement = `const { ${[...renderedSpecifiers, ...missing].join(", ")} } = require("${target.importPath}");`;
    const nextSource = applyTextEdits(source, [
      { start: target.statement.getStart(sourceFile), end: target.statement.getEnd(), text: replacement },
    ]);
    return { nextSource, changed: true };
  }
  return undefined;
}

function collectRequireObjectBindingNames(pattern: ts.ObjectBindingPattern): {
  readonly existingExportedNames: Set<string>;
  readonly renderedSpecifiers: string[];
} {
  const existingExportedNames = new Set<string>();
  const renderedSpecifiers: string[] = [];
  for (const element of pattern.elements) {
    if (!ts.isIdentifier(element.name)) continue;
    const localName = element.name.text;
    if (element.propertyName && ts.isIdentifier(element.propertyName)) {
      const exportedName = element.propertyName.text;
      renderedSpecifiers.push(`${exportedName}: ${localName}`);
      existingExportedNames.add(exportedName);
    } else {
      renderedSpecifiers.push(localName);
      existingExportedNames.add(localName);
    }
  }
  return { existingExportedNames, renderedSpecifiers };
}

function findRequireInsertionIndexAfterDirectives(sourceFile: ts.SourceFile, source: string): number {
  let lastDirectiveEnd = -1;
  for (const statement of sourceFile.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    lastDirectiveEnd = statement.getEnd();
  }
  if (lastDirectiveEnd < 0) return findImportInsertionIndex(sourceFile);
  let cursor = lastDirectiveEnd;
  while (cursor < source.length && (source[cursor] === " " || source[cursor] === "\t")) cursor += 1;
  if (cursor < source.length && source[cursor] === "\n") cursor += 1;
  return cursor;
}

export function findNamespaceImportAlias(sourceFile: ts.SourceFile, importPath: string): string | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== importPath) continue;
    const namedBindings = statement.importClause?.namedBindings;
    if (namedBindings && ts.isNamespaceImport(namedBindings)) return namedBindings.name.text;
  }
  return undefined;
}

export function ensureNamespaceImport(input: {
  readonly file: string;
  readonly source: string;
  readonly importPath: string;
  readonly namespaceAlias: string;
}): { nextSource: string; changed: boolean } {
  const { file, source, importPath, namespaceAlias } = input;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== importPath) continue;
    const namedBindings = statement.importClause?.namedBindings;
    if (namedBindings && ts.isNamespaceImport(namedBindings) && namedBindings.name.text === namespaceAlias) {
      return { nextSource: source, changed: false };
    }
    const importLine = `import * as ${namespaceAlias} from "${importPath}";\n`;
    const insertion = statement.getEnd();
    return { nextSource: `${source.slice(0, insertion)}\n${importLine}${source.slice(insertion)}`, changed: true };
  }
  const importLine = `import * as ${namespaceAlias} from "${importPath}";`;
  return {
    nextSource: insertStatementAtOffset(source, findImportInsertionIndex(sourceFile), importLine),
    changed: true,
  };
}

function insertStatementAtOffset(source: string, insertionIndex: number, statementLine: string): string {
  const prefix = source.slice(0, insertionIndex);
  const suffix = source.slice(insertionIndex);
  const leading = prefix.length > 0 && !prefix.endsWith("\n") ? "\n" : "";
  const trailing = suffix.length > 0 && !suffix.startsWith("\n") && !statementLine.endsWith("\n") ? "\n" : "";
  return `${prefix}${leading}${statementLine}${trailing}${suffix}`;
}

function buildNamedImportText(
  importPath: string,
  defaultImport: string | undefined,
  namedImports: readonly string[],
): string {
  const uniqueNamed = Array.from(new Set(namedImports));
  const namedImportText = `{ ${uniqueNamed.join(", ")} }`;
  if (defaultImport) return `import ${defaultImport}, ${namedImportText} from "${importPath}";`;
  return `import ${namedImportText} from "${importPath}";`;
}

function findImportInsertionIndex(sourceFile: ts.SourceFile): number {
  let index = 0;
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) break;
    index = statement.end;
  }
  return index;
}
