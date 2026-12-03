import ts from "typescript";
import { findLineStartOffset, resolveConstructorRewriteTarget, shouldInsertTodoComment } from "./emitter.js";
import { specForModulePath } from "./specs.js";
import {
  type MigrationTodo,
  REACTIVE_UTILS_WATCH_ACCESSOR_REASON,
  type SourceApiImportBinding,
  TODO_MARKER,
  type TextEdit,
  walk,
} from "./types.js";

export function resolveAssignedIdentifierForNewExpression(
  node: ts.NewExpression,
  sourceFile: ts.SourceFile,
): string | undefined {
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === node &&
    ts.isIdentifier(parent.left)
  ) {
    return parent.left.text;
  }
  if (
    ts.isCallExpression(parent) &&
    ts.isPropertyAccessExpression(parent.expression) &&
    parent.expression.name.text === "push" &&
    parent.arguments.some((argument) => argument === node)
  ) {
    return undefined;
  }
  if (
    ts.isAsExpression(parent) &&
    ts.isVariableDeclaration(parent.parent) &&
    parent.parent.initializer === parent &&
    ts.isIdentifier(parent.parent.name)
  ) {
    return parent.parent.name.text;
  }
  const statement = findEnclosingStatement(node);
  if (!statement || statement.getStart(sourceFile) > node.getStart(sourceFile)) return undefined;
  return undefined;
}

export function buildIdentifierMemberUsageIndex(sourceFile: ts.SourceFile): Map<string, Set<string>> {
  const usageByIdentifier = new Map<string, Set<string>>();
  walk(sourceFile, (node) => {
    if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return;
    const identifier = node.expression.text;
    const member = node.name.text;
    if (!identifier || !member) return;
    let memberUsage = usageByIdentifier.get(identifier);
    if (!memberUsage) {
      memberUsage = new Set();
      usageByIdentifier.set(identifier, memberUsage);
    }
    memberUsage.add(member);
  });
  return usageByIdentifier;
}

function findEnclosingStatement(node: ts.Node): ts.Statement | undefined {
  let current: ts.Node | undefined = node;
  while (current) {
    if (ts.isStatement(current)) return current;
    current = current.parent;
  }
  return undefined;
}

function receiverKeyForExpression(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (
    ts.isPropertyAccessExpression(expression) &&
    expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
    ts.isIdentifier(expression.name)
  ) {
    return `this.${expression.name.text}`;
  }
  return undefined;
}

export function collectTrackedCompatReceiverKeys(
  sourceFile: ts.SourceFile,
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>,
): Set<string> {
  const keys = new Set<string>();
  walk(sourceFile, (node) => {
    if (!ts.isNewExpression(node)) return;
    const rewriteTarget = resolveConstructorRewriteTarget(node.expression, sourceFile, importsByLocalName);
    if (!rewriteTarget) return;
    const key = extractBoundReceiverKey(node);
    if (key) keys.add(key);
  });
  return keys;
}

function extractBoundReceiverKey(node: ts.NewExpression): string | undefined {
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === node
  ) {
    return receiverKeyForExpression(parent.left);
  }
  if (
    ts.isAsExpression(parent) &&
    ts.isVariableDeclaration(parent.parent) &&
    parent.parent.initializer === parent &&
    ts.isIdentifier(parent.parent.name)
  ) {
    return parent.parent.name.text;
  }
  if (ts.isPropertyDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    return `this.${parent.name.text}`;
  }
  return undefined;
}

export function resolveReceiverKey(expression: ts.PropertyAccessExpression): string | undefined {
  return receiverKeyForExpression(expression.expression);
}

export function collectReactiveUtilsLocalNames(sourceFile: ts.SourceFile): {
  namespaceNames: Set<string>;
  watchNames: Set<string>;
} {
  const namespaceNames = new Set<string>();
  const watchNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "reactive-utils") continue;
    const importClause = statement.importClause;
    if (!importClause) continue;
    if (importClause.name) namespaceNames.add(importClause.name.text);
    const namedBindings = importClause.namedBindings;
    if (!namedBindings) continue;
    if (ts.isNamespaceImport(namedBindings)) {
      namespaceNames.add(namedBindings.name.text);
      continue;
    }
    for (const element of namedBindings.elements) {
      const importedName = element.propertyName?.text ?? element.name.text;
      const targetSet =
        importedName === "default" || importedName === "reactiveUtils"
          ? namespaceNames
          : importedName === "watch"
            ? watchNames
            : undefined;
      targetSet?.add(element.name.text);
    }
  }
  return { namespaceNames, watchNames };
}

export function parseReactiveUtilsWatchAccessor(
  accessor: ts.Expression,
  trackedReceivers: ReadonlySet<string>,
): { kind: "simple"; receiverText: string; propertyPath: string } | { kind: "complex" } | undefined {
  if (!ts.isArrowFunction(accessor) && !ts.isFunctionExpression(accessor)) return undefined;
  if (accessor.parameters.length !== 0) return { kind: "complex" };
  const bodyExpression = extractAccessorBodyExpression(accessor);
  if (!bodyExpression) return { kind: "complex" };

  const segments: string[] = [];
  let current: ts.Expression = bodyExpression;
  while (ts.isPropertyAccessExpression(current)) {
    if (!ts.isIdentifier(current.name)) return { kind: "complex" };
    segments.unshift(current.name.text);
    current = current.expression;
  }
  const receiverKey = receiverKeyForExpression(current);
  if (!receiverKey || segments.length === 0 || !trackedReceivers.has(receiverKey)) {
    return { kind: "complex" };
  }
  return { kind: "simple", receiverText: receiverKey, propertyPath: segments.join(".") };
}

function extractAccessorBodyExpression(accessor: ts.ArrowFunction | ts.FunctionExpression): ts.Expression | undefined {
  if (ts.isArrowFunction(accessor) && !ts.isBlock(accessor.body)) return accessor.body;
  const block = accessor.body as ts.Block;
  if (block.statements.length !== 1) return undefined;
  const only = block.statements[0];
  if (ts.isReturnStatement(only) && only.expression) return only.expression;
  if (ts.isExpressionStatement(only)) return only.expression;
  return undefined;
}

export function handleReactiveUtilsWatchAccessor(options: {
  node: ts.CallExpression;
  accessor: ts.Expression;
  parsed: ReturnType<typeof parseReactiveUtilsWatchAccessor>;
  sourceFile: ts.SourceFile;
  source: string;
  file: string;
  annotateTodos: boolean;
  eventNameEdits: TextEdit[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}): void {
  const { accessor, parsed, sourceFile } = options;
  if (!parsed) return;
  if (parsed.kind === "complex") {
    recordComplexReactiveWatchTodo(options);
    return;
  }
  options.eventNameEdits.push({
    start: accessor.getStart(sourceFile),
    end: accessor.getEnd(),
    text: `${parsed.receiverText}, "${parsed.propertyPath}"`,
  });
}

function recordComplexReactiveWatchTodo(options: {
  node: ts.CallExpression;
  sourceFile: ts.SourceFile;
  source: string;
  file: string;
  annotateTodos: boolean;
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}): void {
  const nodeStart = options.node.getStart(options.sourceFile);
  const location = options.sourceFile.getLineAndCharacterOfPosition(nodeStart);
  options.manualTodos.push({
    kind: "reactive-utils",
    file: options.file,
    line: location.line + 1,
    column: location.character + 1,
    reason: REACTIVE_UTILS_WATCH_ACCESSOR_REASON,
    difficulty: "moderate",
  });
  if (!options.annotateTodos) return;
  const lineStart = findLineStartOffset(options.source, nodeStart);
  if (shouldInsertTodoComment(options.source, lineStart, nodeStart)) {
    options.todoCommentEdits.push({
      start: lineStart,
      end: lineStart,
      text: `// ${TODO_MARKER}[reactive-utils]: ${REACTIVE_UTILS_WATCH_ACCESSOR_REASON}\n`,
    });
  }
}
