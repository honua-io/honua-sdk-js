import ts from "typescript";
import { isSupportedArcGisBarrelModulePath, specForModulePath } from "./specs.js";
import {
  type CodemodConstructorKind,
  type MigrationTodo,
  type RequireBinding,
  type SourceApiImportBinding,
  TODO_MARKER,
  type TextEdit,
  walk,
} from "./types.js";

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

  if (!options.annotateTodos) {
    return;
  }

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
    if (!binding || binding.importStyle !== "identifier") {
      return undefined;
    }

    return {
      binding,
      start: expression.getStart(sourceFile),
      end: expression.getEnd(),
    };
  }

  if (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === "default" &&
    ts.isIdentifier(expression.expression)
  ) {
    const binding = importsByLocalName.get(expression.expression.text);
    if (!binding || binding.importStyle !== "namespace-default") {
      return undefined;
    }

    return {
      binding,
      start: expression.getStart(sourceFile),
      end: expression.getEnd(),
    };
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
  if (symbols.length === 0) {
    return { nextSource: source, changed: false };
  }

  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== importPath) {
      continue;
    }
    return mergeIntoExistingImportStatement(sourceFile, source, { statement, symbols, importPath });
  }

  const insertionIndex = findImportInsertionIndex(sourceFile);
  const importLine = buildNamedImportText(importPath, undefined, symbols);
  const prefix = source.slice(0, insertionIndex);
  const suffix = source.slice(insertionIndex);
  const needsLeadingNewline = prefix.length > 0 && !prefix.endsWith("\n");
  const leading = needsLeadingNewline ? "\n" : "";
  const needsTrailingNewline = suffix.length > 0 && !suffix.startsWith("\n") && !importLine.endsWith("\n");
  const trailing = needsTrailingNewline ? "\n" : "";

  return {
    nextSource: `${prefix}${leading}${importLine}${trailing}${suffix}`,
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
    if (missing.length === 0) {
      return { nextSource: source, changed: false };
    }

    const mergedSymbols = [...existingSpecifiers, ...missing];
    const replacement = buildNamedImportText(importPath, importClause?.name?.text, mergedSymbols);

    const nextSource = applyTextEdits(source, [
      {
        start: statement.getStart(sourceFile),
        end: statement.getEnd(),
        text: replacement,
      },
    ]);
    return { nextSource, changed: true };
  }

  const importLine = `${buildNamedImportText(importPath, undefined, symbols)}\n`;
  const insertion = statement.getEnd();
  const nextSource = `${source.slice(0, insertion)}\n${importLine}${source.slice(insertion)}`;
  return { nextSource, changed: true };
}

export function ensureCompatNamedRequire(input: {
  readonly file: string;
  readonly source: string;
  readonly symbols: readonly string[];
  readonly importPath: string;
}): { nextSource: string; changed: boolean } {
  const { file, source, symbols, importPath } = input;
  if (symbols.length === 0) {
    return { nextSource: source, changed: false };
  }

  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    const updated = tryMergeIntoRequireStatement(sourceFile, source, { statement, symbols, importPath });
    if (updated) return updated;
  }

  const requireLine = `const { ${[...symbols].sort().join(", ")} } = require("${importPath}");`;
  const insertionIndex = findRequireInsertionIndexAfterDirectives(sourceFile, source);
  const prefix = source.slice(0, insertionIndex);
  const suffix = source.slice(insertionIndex);
  const needsLeadingNewline = prefix.length > 0 && !prefix.endsWith("\n");
  const leading = needsLeadingNewline ? "\n" : "";
  const needsTrailingNewline = suffix.length > 0 && !suffix.startsWith("\n");
  const trailing = needsTrailingNewline ? "\n" : "";
  return {
    nextSource: `${prefix}${leading}${requireLine}${trailing}${suffix}`,
    changed: true,
  };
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
    if (modulePath !== target.importPath || !ts.isObjectBindingPattern(declaration.name)) {
      continue;
    }
    const { existingExportedNames, renderedSpecifiers } = collectRequireObjectBindingNames(declaration.name);
    const missing = target.symbols.filter((symbol) => !existingExportedNames.has(symbol));
    if (missing.length === 0) {
      return { nextSource: source, changed: false };
    }
    const mergedSpecifiers = [...renderedSpecifiers, ...missing];
    const replacement = `const { ${mergedSpecifiers.join(", ")} } = require("${target.importPath}");`;
    const nextSource = applyTextEdits(source, [
      {
        start: target.statement.getStart(sourceFile),
        end: target.statement.getEnd(),
        text: replacement,
      },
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
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) {
      break;
    }
    lastDirectiveEnd = statement.getEnd();
  }
  if (lastDirectiveEnd < 0) {
    return findImportInsertionIndex(sourceFile);
  }
  let cursor = lastDirectiveEnd;
  while (cursor < source.length && (source[cursor] === " " || source[cursor] === "\t")) {
    cursor += 1;
  }
  if (cursor < source.length && source[cursor] === "\n") {
    cursor += 1;
  }
  return cursor;
}

export function findNamespaceImportAlias(sourceFile: ts.SourceFile, importPath: string): string | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== importPath) {
      continue;
    }

    const namedBindings = statement.importClause?.namedBindings;
    if (namedBindings && ts.isNamespaceImport(namedBindings)) {
      return namedBindings.name.text;
    }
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
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== importPath) {
      continue;
    }

    const namedBindings = statement.importClause?.namedBindings;
    if (namedBindings && ts.isNamespaceImport(namedBindings) && namedBindings.name.text === namespaceAlias) {
      return { nextSource: source, changed: false };
    }

    const importLine = `import * as ${namespaceAlias} from "${importPath}";\n`;
    const insertion = statement.getEnd();
    return {
      nextSource: `${source.slice(0, insertion)}\n${importLine}${source.slice(insertion)}`,
      changed: true,
    };
  }

  const insertionIndex = findImportInsertionIndex(sourceFile);
  const importLine = `import * as ${namespaceAlias} from "${importPath}";`;
  const prefix = source.slice(0, insertionIndex);
  const suffix = source.slice(insertionIndex);
  const needsLeadingNewline = prefix.length > 0 && !prefix.endsWith("\n");
  const leading = needsLeadingNewline ? "\n" : "";
  const needsTrailingNewline = suffix.length > 0 && !suffix.startsWith("\n") && !importLine.endsWith("\n");
  const trailing = needsTrailingNewline ? "\n" : "";

  return {
    nextSource: `${prefix}${leading}${importLine}${trailing}${suffix}`,
    changed: true,
  };
}

function buildNamedImportText(
  importPath: string,
  defaultImport: string | undefined,
  namedImports: readonly string[],
): string {
  const uniqueNamed = Array.from(new Set(namedImports));
  const namedImportText = `{ ${uniqueNamed.join(", ")} }`;
  if (defaultImport) {
    return `import ${defaultImport}, ${namedImportText} from "${importPath}";`;
  }

  return `import ${namedImportText} from "${importPath}";`;
}

function findImportInsertionIndex(sourceFile: ts.SourceFile): number {
  let index = 0;
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) {
      break;
    }
    index = statement.end;
  }
  return index;
}

export function removeUnusedArcGisImports(file: string, source: string): { nextSource: string; removedCount: number } {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const removals: TextEdit[] = [];

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const modulePath = statement.moduleSpecifier.text;
    if (specForModulePath(modulePath) === undefined && !isSupportedArcGisBarrelModulePath(modulePath)) {
      continue;
    }

    const importClause = statement.importClause;
    if (!importClause) {
      continue;
    }

    const localIdentifiers = extractImportClauseLocalIdentifiers(importClause);
    if (localIdentifiers.length === 0) {
      continue;
    }

    const hasReferences = localIdentifiers.some(
      (identifier) => countIdentifierUsagesExcludingImports(sourceFile, identifier) > 0,
    );
    if (hasReferences) {
      continue;
    }

    const bounds = expandToFullLine(source, statement.getStart(sourceFile), statement.getEnd());
    removals.push({
      start: bounds.start,
      end: bounds.end,
      text: "",
    });
  }

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }

    if (statement.declarationList.declarations.length !== 1) {
      continue;
    }

    const declaration = statement.declarationList.declarations[0];
    const requireBinding = extractRequireBindingFromDeclaration(declaration);
    if (!requireBinding) {
      continue;
    }

    if (specForModulePath(requireBinding.modulePath) === undefined) {
      continue;
    }

    const references = countIdentifierUsagesExcludingImportsAndDefinitions(sourceFile, requireBinding.localName);
    if (references > 0) {
      continue;
    }

    const bounds = expandToFullLine(source, statement.getStart(sourceFile), statement.getEnd());
    removals.push({
      start: bounds.start,
      end: bounds.end,
      text: "",
    });
  }

  if (removals.length === 0) {
    return { nextSource: source, removedCount: 0 };
  }

  return {
    nextSource: applyTextEdits(source, removals),
    removedCount: removals.length,
  };
}

export function extractModulePathFromRequireInitializer(initializer: ts.Expression): string | undefined {
  if (ts.isCallExpression(initializer) && initializer.arguments.length === 1) {
    if (
      ts.isIdentifier(initializer.expression) &&
      initializer.expression.text === "require" &&
      ts.isStringLiteral(initializer.arguments[0])
    ) {
      return initializer.arguments[0].text;
    }
    return undefined;
  }

  if (
    ts.isPropertyAccessExpression(initializer) &&
    initializer.name.text === "default" &&
    ts.isCallExpression(initializer.expression) &&
    initializer.expression.arguments.length === 1 &&
    ts.isIdentifier(initializer.expression.expression) &&
    initializer.expression.expression.text === "require" &&
    ts.isStringLiteral(initializer.expression.arguments[0])
  ) {
    return initializer.expression.arguments[0].text;
  }

  return undefined;
}

export function extractRequireBindingFromDeclaration(declaration: ts.VariableDeclaration): RequireBinding | undefined {
  if (!declaration.initializer) {
    return undefined;
  }

  const modulePath = extractModulePathFromRequireInitializer(declaration.initializer);
  if (!modulePath) {
    return undefined;
  }

  if (ts.isIdentifier(declaration.name)) {
    return {
      modulePath,
      localName: declaration.name.text,
    };
  }

  if (!ts.isObjectBindingPattern(declaration.name)) {
    return undefined;
  }

  for (const element of declaration.name.elements) {
    let propertyNameText: string | undefined;
    if (!element.propertyName) {
      propertyNameText = ts.isIdentifier(element.name) ? element.name.text : undefined;
    } else if (ts.isIdentifier(element.propertyName)) {
      propertyNameText = element.propertyName.text;
    } else {
      propertyNameText = element.propertyName.getText();
    }
    if (propertyNameText !== "default") {
      continue;
    }
    if (!ts.isIdentifier(element.name)) {
      continue;
    }
    return {
      modulePath,
      localName: element.name.text,
    };
  }

  return undefined;
}

function extractImportClauseLocalIdentifiers(importClause: ts.ImportClause): string[] {
  const names: string[] = [];
  if (importClause.name) {
    names.push(importClause.name.text);
  }

  const namedBindings = importClause.namedBindings;
  if (!namedBindings) {
    return names;
  }

  if (ts.isNamespaceImport(namedBindings)) {
    names.push(namedBindings.name.text);
    return names;
  }

  for (const element of namedBindings.elements) {
    names.push(element.name.text);
  }

  return names;
}

function countIdentifierUsagesExcludingImports(sourceFile: ts.SourceFile, name: string): number {
  let count = 0;

  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || node.text !== name) {
      return;
    }
    if (isInImportContext(node)) {
      return;
    }
    if (isPropertyAccessName(node)) {
      return;
    }
    count += 1;
  });

  return count;
}

function countIdentifierUsagesExcludingImportsAndDefinitions(sourceFile: ts.SourceFile, name: string): number {
  let count = 0;

  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || node.text !== name) {
      return;
    }
    if (isInImportContext(node)) {
      return;
    }
    if (isVariableDeclarationName(node)) {
      return;
    }
    if (isPropertyAccessName(node)) {
      return;
    }
    count += 1;
  });

  return count;
}

function isInImportContext(node: ts.Identifier): boolean {
  let current: ts.Node | undefined = node;
  while (current) {
    if (
      ts.isImportClause(current) ||
      ts.isImportDeclaration(current) ||
      ts.isImportSpecifier(current) ||
      ts.isNamespaceImport(current) ||
      ts.isNamedImports(current)
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function isPropertyAccessName(node: ts.Identifier): boolean {
  return ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
}

function isVariableDeclarationName(node: ts.Identifier): boolean {
  return (
    (ts.isVariableDeclaration(node.parent) && node.parent.name === node) ||
    (ts.isBindingElement(node.parent) && node.parent.name === node)
  );
}

function expandToFullLine(source: string, start: number, end: number): { start: number; end: number } {
  let expandedStart = start;
  while (expandedStart > 0 && source[expandedStart - 1] !== "\n") {
    expandedStart -= 1;
  }

  let expandedEnd = end;
  while (expandedEnd < source.length && source[expandedEnd] !== "\n") {
    expandedEnd += 1;
  }
  if (expandedEnd < source.length && source[expandedEnd] === "\n") {
    expandedEnd += 1;
  }

  return { start: expandedStart, end: expandedEnd };
}

export function findLineStartOffset(source: string, position: number): number {
  let start = position;
  while (start > 0 && source[start - 1] !== "\n") {
    start -= 1;
  }
  return start;
}

export function shouldInsertTodoComment(source: string, lineStart: number, nodeStart: number): boolean {
  const currentPrefix = source.slice(lineStart, nodeStart);
  if (currentPrefix.includes(TODO_MARKER)) {
    return false;
  }

  if (lineStart === 0) {
    return true;
  }

  const previousLineEnd = lineStart - 1;
  const previousLineStart = findLineStartOffset(source, previousLineEnd);
  const previousLine = source.slice(previousLineStart, lineStart);
  return !previousLine.includes(TODO_MARKER);
}

export function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = edits.slice().sort((a, b) => (a.start === b.start ? b.end - a.end : b.start - a.start));

  let previousStart = source.length + 1;
  for (const edit of sorted) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > source.length) {
      throw new Error("Invalid text edit range.");
    }
    if (edit.end > previousStart) {
      throw new Error("Overlapping text edits are not supported.");
    }
    previousStart = edit.start;
  }

  let nextSource = source;
  for (const edit of sorted) {
    nextSource = `${nextSource.slice(0, edit.start)}${edit.text}${nextSource.slice(edit.end)}`;
  }
  return nextSource;
}

export function collectUnsupportedPropertyNames(
  arg: ts.ObjectLiteralExpression,
  allowed: ReadonlySet<string>,
): string[] {
  const unsupported: string[] = [];
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) continue;
    const name = getObjectPropertyName(property);
    if (!name || !allowed.has(name)) {
      unsupported.push(name ?? "<computed>");
    }
  }
  return unsupported;
}

export function objectLiteralHasProperty(arg: ts.ObjectLiteralExpression, propertyName: string): boolean {
  return arg.properties.some(
    (property) => isAssignableObjectProperty(property) && getObjectPropertyName(property) === propertyName,
  );
}

export function addObjectLiteralPropertyText(
  arg: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
  property: { readonly propertyName: string; readonly valueText: string },
): string {
  const text = arg.getText(sourceFile);
  const inner = text.slice(1, -1).trim();
  if (!inner) {
    return `{ ${property.propertyName}: ${property.valueText} }`;
  }
  return `{ ${property.propertyName}: ${property.valueText}, ${inner} }`;
}

export function getPropertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name)) {
    return name.text;
  }
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  return undefined;
}

export function isAssignableObjectProperty(property: ts.ObjectLiteralElementLike): boolean {
  return ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property);
}

export function getObjectPropertyName(property: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isPropertyAssignment(property)) {
    return getPropertyNameText(property.name);
  }
  if (ts.isShorthandPropertyAssignment(property)) {
    return property.name.text;
  }
  return undefined;
}
