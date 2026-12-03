import ts from "typescript";
import { isSupportedArcGisBarrelModulePath, specForModulePath } from "./specs.js";
import { type RequireBinding, TODO_MARKER, type TextEdit, walk } from "./types.js";

export function removeUnusedArcGisImports(file: string, source: string): { nextSource: string; removedCount: number } {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const removals = [
    ...collectUnusedEsmArcGisImportRemovals(sourceFile, source),
    ...collectUnusedCjsArcGisRequireRemovals(sourceFile, source),
  ];
  if (removals.length === 0) return { nextSource: source, removedCount: 0 };
  return { nextSource: applyTextEdits(source, removals), removedCount: removals.length };
}

function collectUnusedEsmArcGisImportRemovals(sourceFile: ts.SourceFile, source: string): TextEdit[] {
  const removals: TextEdit[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const modulePath = statement.moduleSpecifier.text;
    if (specForModulePath(modulePath) === undefined && !isSupportedArcGisBarrelModulePath(modulePath)) continue;
    const importClause = statement.importClause;
    if (!importClause) continue;
    const localIdentifiers = extractImportClauseLocalIdentifiers(importClause);
    if (localIdentifiers.length === 0) continue;
    const hasReferences = localIdentifiers.some((id) => countIdentifierUsagesExcludingImports(sourceFile, id) > 0);
    if (hasReferences) continue;
    const bounds = expandToFullLine(source, statement.getStart(sourceFile), statement.getEnd());
    removals.push({ start: bounds.start, end: bounds.end, text: "" });
  }
  return removals;
}

function collectUnusedCjsArcGisRequireRemovals(sourceFile: ts.SourceFile, source: string): TextEdit[] {
  const removals: TextEdit[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || statement.declarationList.declarations.length !== 1) continue;
    const requireBinding = extractRequireBindingFromDeclaration(statement.declarationList.declarations[0]);
    if (!requireBinding || specForModulePath(requireBinding.modulePath) === undefined) continue;
    const references = countIdentifierUsagesExcludingImportsAndDefinitions(sourceFile, requireBinding.localName);
    if (references > 0) continue;
    const bounds = expandToFullLine(source, statement.getStart(sourceFile), statement.getEnd());
    removals.push({ start: bounds.start, end: bounds.end, text: "" });
  }
  return removals;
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
  if (!declaration.initializer) return undefined;
  const modulePath = extractModulePathFromRequireInitializer(declaration.initializer);
  if (!modulePath) return undefined;
  if (ts.isIdentifier(declaration.name)) return { modulePath, localName: declaration.name.text };
  if (!ts.isObjectBindingPattern(declaration.name)) return undefined;
  const localName = findDefaultBindingLocalName(declaration.name);
  return localName ? { modulePath, localName } : undefined;
}

function findDefaultBindingLocalName(pattern: ts.ObjectBindingPattern): string | undefined {
  for (const element of pattern.elements) {
    const propertyNameText = !element.propertyName
      ? ts.isIdentifier(element.name)
        ? element.name.text
        : undefined
      : ts.isIdentifier(element.propertyName)
        ? element.propertyName.text
        : element.propertyName.getText();
    if (propertyNameText === "default" && ts.isIdentifier(element.name)) {
      return element.name.text;
    }
  }
  return undefined;
}

function extractImportClauseLocalIdentifiers(importClause: ts.ImportClause): string[] {
  const names: string[] = [];
  if (importClause.name) names.push(importClause.name.text);
  const namedBindings = importClause.namedBindings;
  if (!namedBindings) return names;
  if (ts.isNamespaceImport(namedBindings)) {
    names.push(namedBindings.name.text);
    return names;
  }
  for (const element of namedBindings.elements) names.push(element.name.text);
  return names;
}

function countIdentifierUsagesExcludingImports(sourceFile: ts.SourceFile, name: string): number {
  let count = 0;
  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || node.text !== name) return;
    if (isInImportContext(node) || isPropertyAccessName(node)) return;
    count += 1;
  });
  return count;
}

function countIdentifierUsagesExcludingImportsAndDefinitions(sourceFile: ts.SourceFile, name: string): number {
  let count = 0;
  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || node.text !== name) return;
    if (isInImportContext(node) || isVariableDeclarationName(node) || isPropertyAccessName(node)) return;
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
  while (expandedStart > 0 && source[expandedStart - 1] !== "\n") expandedStart -= 1;
  let expandedEnd = end;
  while (expandedEnd < source.length && source[expandedEnd] !== "\n") expandedEnd += 1;
  if (expandedEnd < source.length && source[expandedEnd] === "\n") expandedEnd += 1;
  return { start: expandedStart, end: expandedEnd };
}

export function findLineStartOffset(source: string, position: number): number {
  let start = position;
  while (start > 0 && source[start - 1] !== "\n") start -= 1;
  return start;
}

export function shouldInsertTodoComment(source: string, lineStart: number, nodeStart: number): boolean {
  if (source.slice(lineStart, nodeStart).includes(TODO_MARKER)) return false;
  if (lineStart === 0) return true;
  const previousLineStart = findLineStartOffset(source, lineStart - 1);
  return !source.slice(previousLineStart, lineStart).includes(TODO_MARKER);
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
    if (!name || !allowed.has(name)) unsupported.push(name ?? "<computed>");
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
  const inner = arg.getText(sourceFile).slice(1, -1).trim();
  if (!inner) return `{ ${property.propertyName}: ${property.valueText} }`;
  return `{ ${property.propertyName}: ${property.valueText}, ${inner} }`;
}

export function getPropertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  return undefined;
}

export function isAssignableObjectProperty(property: ts.ObjectLiteralElementLike): boolean {
  return ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property);
}

export function getObjectPropertyName(property: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isPropertyAssignment(property)) return getPropertyNameText(property.name);
  if (ts.isShorthandPropertyAssignment(property)) return property.name.text;
  return undefined;
}

export type CompatCallValidationResult = { ok: true } | { ok: false; reason: string };

export function validateSingleOptionsCompatCall(
  node: ts.NewExpression,
  spec: {
    readonly className: string;
    readonly allowed: ReadonlySet<string>;
    readonly extraCheck?: (arg: ts.ObjectLiteralExpression) => CompatCallValidationResult;
  },
): CompatCallValidationResult {
  const args = node.arguments;
  if (!args || args.length === 0) return { ok: true };
  if (args.length !== 1) {
    return {
      ok: false,
      reason: `${spec.className} constructor has more than one argument; requires manual migration.`,
    };
  }
  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return { ok: false, reason: `${spec.className} constructor argument is not an object literal.` };
  }
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: `${spec.className} options contain spread/method/computed property syntax; requires manual migration.`,
      };
    }
  }
  const unsupported = collectUnsupportedPropertyNames(arg, spec.allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `${spec.className} options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }
  return spec.extraCheck ? spec.extraCheck(arg) : { ok: true };
}
