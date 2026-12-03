import ts from "typescript";
import { canonicalClientModulePath, isArcGisModuleSpecifier } from "../module-specifiers.js";
import {
  extractRequireBindingFromDeclaration,
  findLineStartOffset,
  resolveConstructorRewriteTarget,
  shouldInsertTodoComment,
} from "./emitter.js";
import { resolveArcGisBarrelImportKind, specForModulePath } from "./specs.js";
import {
  type ClientMigrationSeam,
  type MigrationTodo,
  REACTIVE_UTILS_WATCH_ACCESSOR_REASON,
  SEAM_VALUE_DEPTH_LIMIT,
  type SourceApiImportBinding,
  TODO_MARKER,
  type TextEdit,
  walk,
} from "./types.js";

interface UnmigratedClientApiConsumer {
  localName: string;
  modulePath: string;
}

/**
 * Locals this file binds to ArcGIS modules the codemod has no rewrite for.
 *
 * These are the far side of a potential seam: every one of them stays on
 * `@arcgis/core` after the codemod runs, so any compat value handed to one is
 * a handoff the migrated app has to reconcile by hand. Modules that *do* map
 * to a `CodemodConstructorKind` are excluded — those get migrated too, so
 * there is no seam.
 */
export function collectUnmigratedClientBindings(sourceFile: ts.SourceFile): Map<string, string> {
  const bindings = new Map<string, string>();
  const register = (localName: string, modulePath: string): void => {
    if (!bindings.has(localName)) {
      bindings.set(localName, modulePath);
    }
  };

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      collectUnmigratedImportStatement(statement, register);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      collectUnmigratedRequireStatement(statement, register);
    }
  }

  return bindings;
}

function collectUnmigratedImportStatement(
  statement: ts.ImportDeclaration,
  register: (localName: string, modulePath: string) => void,
): void {
  const modulePath = (statement.moduleSpecifier as ts.StringLiteral).text;
  if (!isArcGisModuleSpecifier(modulePath)) return;
  const importClause = statement.importClause;
  if (!importClause || importClause.isTypeOnly || specForModulePath(modulePath)) return;

  if (importClause.name) {
    register(importClause.name.text, modulePath);
  }
  const namedBindings = importClause.namedBindings;
  if (!namedBindings) return;
  if (ts.isNamespaceImport(namedBindings)) {
    register(namedBindings.name.text, modulePath);
    return;
  }
  const normalizedModulePath = canonicalClientModulePath(modulePath);
  for (const element of namedBindings.elements) {
    if (element.isTypeOnly) continue;
    const importedName = element.propertyName?.text ?? element.name.text;
    if (!resolveArcGisBarrelImportKind(normalizedModulePath, importedName)) {
      register(element.name.text, modulePath);
    }
  }
}

function collectUnmigratedRequireStatement(
  statement: ts.VariableStatement,
  register: (localName: string, modulePath: string) => void,
): void {
  for (const declaration of statement.declarationList.declarations) {
    const requireBinding = extractRequireBindingFromDeclaration(declaration);
    if (!requireBinding || !isArcGisModuleSpecifier(requireBinding.modulePath)) continue;
    if (!specForModulePath(requireBinding.modulePath)) {
      register(requireBinding.localName, requireBinding.modulePath);
    }
  }
}

interface SeamResolutionContext {
  sourceFile: ts.SourceFile;
  producerStarts: ReadonlySet<number>;
  producerStartsByVariable: Map<string, Set<number>>;
  producerStartsByFunction: Map<string, Set<number>>;
}

/** Strips the wrappers that do not change which value an expression produces. */
function unwrapSeamValueExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Which in-scope constructor call sites (by node start offset) an expression
 * can evaluate to, following only same-file bindings and only to
 * `SEAM_VALUE_DEPTH_LIMIT`.
 */
function resolveSeamValueProducers(
  expression: ts.Expression,
  context: SeamResolutionContext,
  state: { readonly depth: number; readonly found: Set<number> },
): void {
  if (state.depth > SEAM_VALUE_DEPTH_LIMIT) {
    return;
  }
  const value = unwrapSeamValueExpression(expression);

  if (ts.isNewExpression(value)) {
    const start = value.getStart(context.sourceFile);
    if (context.producerStarts.has(start)) {
      state.found.add(start);
    }
    return;
  }
  if (ts.isIdentifier(value)) {
    for (const start of context.producerStartsByVariable.get(value.text) ?? []) {
      state.found.add(start);
    }
    return;
  }
  if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
    for (const start of context.producerStartsByFunction.get(value.expression.text) ?? []) {
      state.found.add(start);
    }
    return;
  }
  const nextState = { depth: state.depth + 1, found: state.found };
  if (ts.isObjectLiteralExpression(value)) {
    resolveObjectLiteralSeamProducers(value, context, nextState);
    return;
  }
  if (ts.isArrayLiteralExpression(value)) {
    for (const element of value.elements) {
      resolveSeamValueProducers(element, context, nextState);
    }
    return;
  }
  if (ts.isSpreadElement(value)) {
    resolveSeamValueProducers(value.expression, context, nextState);
    return;
  }
  if (ts.isConditionalExpression(value)) {
    resolveSeamValueProducers(value.whenTrue, context, nextState);
    resolveSeamValueProducers(value.whenFalse, context, nextState);
    return;
  }
  if (
    ts.isBinaryExpression(value) &&
    (value.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
      value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    resolveSeamValueProducers(value.left, context, nextState);
    resolveSeamValueProducers(value.right, context, nextState);
  }
}

function resolveObjectLiteralSeamProducers(
  value: ts.ObjectLiteralExpression,
  context: SeamResolutionContext,
  state: { readonly depth: number; readonly found: Set<number> },
): void {
  for (const property of value.properties) {
    if (ts.isPropertyAssignment(property)) {
      resolveSeamValueProducers(property.initializer, context, state);
    } else if (ts.isShorthandPropertyAssignment(property)) {
      resolveSeamValueProducers(property.name, context, state);
    } else if (ts.isSpreadAssignment(property)) {
      resolveSeamValueProducers(property.expression, context, state);
    }
  }
}

/** The function-like expression a variable is bound to, if it is one. */
function asSeamFunctionLikeExpression(expression: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | undefined {
  const value = unwrapSeamValueExpression(expression);
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
    return value;
  }
  return undefined;
}

/**
 * Expressions a function body returns directly. Nested functions are not
 * descended into: their returns belong to the nested function, not this one.
 */
function collectSeamReturnExpressions(
  fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration,
): ts.Expression[] {
  const body = fn.body;
  if (!body) {
    return [];
  }
  if (!ts.isBlock(body)) {
    return [body];
  }

  const expressions: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isClassDeclaration(node) ||
      ts.isClassExpression(node)
    ) {
      return;
    }
    if (ts.isReturnStatement(node)) {
      if (node.expression) {
        expressions.push(node.expression);
      }
      return;
    }
    node.forEachChild(visit);
  };
  body.forEachChild(visit);
  return expressions;
}

/** The un-migrated ArcGIS consumer a callee expression addresses, if any. */
function resolveUnmigratedArcGisConsumer(
  expression: ts.Expression,
  unmigratedConsumers: ReadonlyMap<string, string>,
): UnmigratedClientApiConsumer | undefined {
  if (ts.isIdentifier(expression)) {
    const modulePath = unmigratedConsumers.get(expression.text);
    return modulePath ? { localName: expression.text, modulePath } : undefined;
  }
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    const modulePath = unmigratedConsumers.get(expression.expression.text);
    if (!modulePath) {
      return undefined;
    }
    return { localName: `${expression.expression.text}.${expression.name.text}`, modulePath };
  }
  return undefined;
}

/**
 * Constructor call sites whose value the codemod would hand to an ArcGIS
 * module it leaves alone (#1012).
 *
 * The analysis is purely syntactic and file-local. It follows three bounded
 * hops — `new X()` directly in a consumer argument, a local bound to one, and
 * a local function that returns one — and stops there. It never resolves
 * types, never opens another file, and never builds a `ts.Program`, so it
 * behaves identically for `.js` and `.ts` inputs (NFR-001).
 *
 * Its bias is precision: a value it cannot follow is not a seam, so a missed
 * seam degrades to today's behavior rather than to a spurious manual TODO.
 */
export function detectClientMigrationSeams(options: {
  sourceFile: ts.SourceFile;
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
  shadowedImportLocalNames: ReadonlySet<string>;
  unmigratedConsumers: ReadonlyMap<string, string>;
}): Map<number, ClientMigrationSeam> {
  const { sourceFile, importsByLocalName, shadowedImportLocalNames, unmigratedConsumers } = options;
  const seams = new Map<number, ClientMigrationSeam>();
  if (unmigratedConsumers.size === 0 || importsByLocalName.size === 0) {
    return seams;
  }

  const producerStarts = new Set<number>();
  const variableInitializers: Array<{ name: string; expression: ts.Expression }> = [];
  const returnExpressionsByFunction = new Map<string, ts.Expression[]>();
  const consumerInstances = new Map<string, UnmigratedClientApiConsumer>();

  walk(sourceFile, (node) => {
    if (ts.isNewExpression(node)) {
      const rewriteTarget = resolveConstructorRewriteTarget(node.expression, sourceFile, importsByLocalName);
      if (rewriteTarget && !shadowedImportLocalNames.has(rewriteTarget.binding.localName)) {
        producerStarts.add(node.getStart(sourceFile));
      }
    }

    if (ts.isFunctionDeclaration(node) && node.name) {
      const returns = collectSeamReturnExpressions(node);
      if (returns.length > 0) {
        returnExpressionsByFunction.set(node.name.text, returns);
      }
      return;
    }

    if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isIdentifier(node.name)) {
      return;
    }
    const name = node.name.text;
    const initializer = unwrapSeamValueExpression(node.initializer);
    if (ts.isNewExpression(initializer)) {
      const consumer = resolveUnmigratedArcGisConsumer(initializer.expression, unmigratedConsumers);
      if (consumer) {
        // Name the instance, not the class: `effect.filter = ...` is what the
        // reader has to go fix, and the module path already identifies the class.
        consumerInstances.set(name, { localName: name, modulePath: consumer.modulePath });
      }
    }
    const fn = asSeamFunctionLikeExpression(node.initializer);
    if (fn) {
      const returns = collectSeamReturnExpressions(fn);
      if (returns.length > 0) {
        returnExpressionsByFunction.set(name, returns);
      }
      return;
    }
    variableInitializers.push({ name, expression: node.initializer });
  });

  if (producerStarts.size === 0) {
    return seams;
  }

  const context: SeamResolutionContext = {
    sourceFile,
    producerStarts,
    producerStartsByVariable: new Map<string, Set<number>>(),
    producerStartsByFunction: new Map<string, Set<number>>(),
  };
  const record = (target: Map<string, Set<number>>, name: string, found: ReadonlySet<number>): void => {
    if (found.size === 0) {
      return;
    }
    let bucket = target.get(name);
    if (!bucket) {
      bucket = new Set<number>();
      target.set(name, bucket);
    }
    for (const start of found) {
      bucket.add(start);
    }
  };

  // Hop 1: locals bound directly to a producer (`const f = new FeatureFilter()`).
  for (const entry of variableInitializers) {
    const found = new Set<number>();
    resolveSeamValueProducers(entry.expression, context, { depth: 0, found });
    record(context.producerStartsByVariable, entry.name, found);
  }
  // Hop 2: local functions that return one (`const make = () => new FeatureFilter()`).
  for (const [name, expressions] of returnExpressionsByFunction) {
    const found = new Set<number>();
    for (const expression of expressions) {
      resolveSeamValueProducers(expression, context, { depth: 0, found });
    }
    record(context.producerStartsByFunction, name, found);
  }
  // Hop 3: locals bound to the result of such a function (`const f = make()`).
  for (const entry of variableInitializers) {
    const found = new Set<number>();
    resolveSeamValueProducers(entry.expression, context, { depth: 0, found });
    record(context.producerStartsByVariable, entry.name, found);
  }

  const recordSeam = (expression: ts.Expression, seam: ClientMigrationSeam): void => {
    const found = new Set<number>();
    resolveSeamValueProducers(expression, context, { depth: 0, found });
    for (const start of found) {
      if (!seams.has(start)) {
        seams.set(start, seam);
      }
    }
  };

  walk(sourceFile, (node) => {
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const consumer = resolveCallOrNewConsumer(node.expression, unmigratedConsumers, consumerInstances);
      if (consumer) {
        recordCallArgumentSeams(node.arguments, consumer, recordSeam);
      }
      return;
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression)
    ) {
      const consumer = consumerInstances.get(node.left.expression.text);
      if (consumer) {
        recordSeam(node.right, {
          consumerLocalName: `${consumer.localName}.${node.left.name.text}`,
          consumerModulePath: consumer.modulePath,
          flow: "property-assignment",
        });
      }
    }
  });

  return seams;
}

function recordCallArgumentSeams(
  args: ts.NodeArray<ts.Expression> | undefined,
  consumer: { readonly localName: string; readonly modulePath: string },
  recordSeam: (expression: ts.Expression, seam: ClientMigrationSeam) => void,
): void {
  for (const argument of args ?? []) {
    recordSeam(argument, {
      consumerLocalName: consumer.localName,
      consumerModulePath: consumer.modulePath,
      flow: "argument",
    });
  }
}

function resolveCallOrNewConsumer(
  callee: ts.Expression,
  unmigratedConsumers: ReadonlyMap<string, string>,
  consumerInstances: ReadonlyMap<string, { localName: string; modulePath: string }>,
): { localName: string; modulePath: string } | undefined {
  const direct = resolveUnmigratedArcGisConsumer(callee, unmigratedConsumers);
  if (direct) return direct;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    const instance = consumerInstances.get(callee.expression.text);
    if (instance) {
      return { localName: `${instance.localName}.${callee.name.text}`, modulePath: instance.modulePath };
    }
  }
  return undefined;
}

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
    // Constructor passed into a push call cannot be reliably tracked to subsequent member access.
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

  const nodeStart = node.getStart(sourceFile);
  const statement = findEnclosingStatement(node);
  if (!statement) {
    return undefined;
  }
  if (statement.getStart(sourceFile) > nodeStart) {
    return undefined;
  }
  return undefined;
}

export function buildIdentifierMemberUsageIndex(sourceFile: ts.SourceFile): Map<string, Set<string>> {
  const usageByIdentifier = new Map<string, Set<string>>();

  walk(sourceFile, (node) => {
    if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) {
      return;
    }
    const identifier = node.expression.text;
    const member = node.name.text;
    if (!identifier || !member) {
      return;
    }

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
    if (ts.isStatement(current)) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

/**
 * Receiver key for tracking which identifiers/this-properties are bound to a
 * tracked arcgis `new XCompat(...)`. Identifiers are stored as their text; this
 * member accesses are stored as `this.<name>`.
 */
function receiverKeyForExpression(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (
    ts.isPropertyAccessExpression(expression) &&
    expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
    ts.isIdentifier(expression.name)
  ) {
    return `this.${expression.name.text}`;
  }
  return undefined;
}

/**
 * Collect the set of receiver keys (identifier names and `this.<name>`
 * patterns) that are bound to a `new X(...)` whose constructor identifier
 * resolves through the codemod's tracked imports. The result is used to scope
 * receiver-sensitive rewrites (event-name remap, reactiveUtils.watch accessor)
 * so we don't touch unrelated emitters that happen to live in a file with
 * arcgis imports.
 */
export function collectTrackedCompatReceiverKeys(
  sourceFile: ts.SourceFile,
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>,
): Set<string> {
  const keys = new Set<string>();

  walk(sourceFile, (node) => {
    if (!ts.isNewExpression(node)) {
      return;
    }
    const rewriteTarget = resolveConstructorRewriteTarget(node.expression, sourceFile, importsByLocalName);
    if (!rewriteTarget) {
      return;
    }

    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
      keys.add(parent.name.text);
      return;
    }
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      parent.right === node
    ) {
      const key = receiverKeyForExpression(parent.left);
      if (key) {
        keys.add(key);
      }
      return;
    }
    if (
      ts.isAsExpression(parent) &&
      ts.isVariableDeclaration(parent.parent) &&
      parent.parent.initializer === parent &&
      ts.isIdentifier(parent.parent.name)
    ) {
      keys.add(parent.parent.name.text);
      return;
    }
    if (ts.isPropertyDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
      keys.add(`this.${parent.name.text}`);
      return;
    }
  });

  return keys;
}

/**
 * Resolve the local name of a property access receiver used as `<receiver>.on`
 * or `<receiver>.watch` — returning an identifier text or `this.<name>`.
 */
export function resolveReceiverKey(expression: ts.PropertyAccessExpression): string | undefined {
  return receiverKeyForExpression(expression.expression);
}

/**
 * Collect the local names that resolve to the reactiveUtils import binding
 * (any of namespace import, default import, or `reactiveUtils` named import).
 * `watch`-as-named-import is handled separately via the `watch` local name.
 */
export function collectReactiveUtilsLocalNames(sourceFile: ts.SourceFile): {
  namespaceNames: Set<string>;
  watchNames: Set<string>;
} {
  const namespaceNames = new Set<string>();
  const watchNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "reactive-utils") {
      continue;
    }
    const importClause = statement.importClause;
    if (!importClause) {
      continue;
    }
    if (importClause.name) {
      namespaceNames.add(importClause.name.text);
    }
    const namedBindings = importClause.namedBindings;
    if (!namedBindings) {
      continue;
    }
    if (ts.isNamespaceImport(namedBindings)) {
      namespaceNames.add(namedBindings.name.text);
      continue;
    }
    collectNamedReactiveUtilsBindings(namedBindings, namespaceNames, watchNames);
  }
  return { namespaceNames, watchNames };
}

function collectNamedReactiveUtilsBindings(
  namedBindings: ts.NamedImports,
  namespaceNames: Set<string>,
  watchNames: Set<string>,
): void {
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    if (importedName === "default" || importedName === "reactiveUtils") {
      namespaceNames.add(element.name.text);
    } else if (importedName === "watch") {
      watchNames.add(element.name.text);
    }
  }
}

/**
 * Inspect an arrow/function accessor passed to `reactiveUtils.watch(accessor, h)`.
 * If the accessor body is a single property access chain on a tracked compat
 * receiver, return the receiver key and the dot-joined property path. Otherwise
 * return undefined so the caller can emit a manual TODO.
 */
export function parseReactiveUtilsWatchAccessor(
  accessor: ts.Expression,
  trackedReceivers: ReadonlySet<string>,
): { kind: "simple"; receiverText: string; propertyPath: string } | { kind: "complex" } | undefined {
  if (!ts.isArrowFunction(accessor) && !ts.isFunctionExpression(accessor)) {
    return undefined;
  }
  if (accessor.parameters.length !== 0) {
    return { kind: "complex" };
  }
  let bodyExpression: ts.Expression | undefined;
  if (ts.isArrowFunction(accessor) && !ts.isBlock(accessor.body)) {
    bodyExpression = accessor.body;
  } else {
    const block = accessor.body as ts.Block;
    if (block.statements.length !== 1) {
      return { kind: "complex" };
    }
    const only = block.statements[0];
    if (ts.isReturnStatement(only) && only.expression) {
      bodyExpression = only.expression;
    } else if (ts.isExpressionStatement(only)) {
      bodyExpression = only.expression;
    } else {
      return { kind: "complex" };
    }
  }
  if (!bodyExpression) {
    return { kind: "complex" };
  }
  // Walk a property access chain. The deepest node must be an identifier (or `this`).
  const segments: string[] = [];
  let current: ts.Expression = bodyExpression;
  while (ts.isPropertyAccessExpression(current)) {
    if (!ts.isIdentifier(current.name)) {
      return { kind: "complex" };
    }
    segments.unshift(current.name.text);
    current = current.expression;
  }
  const receiverKey = receiverKeyForExpression(current);
  if (!receiverKey || segments.length === 0) {
    return { kind: "complex" };
  }
  if (!trackedReceivers.has(receiverKey)) {
    return { kind: "complex" };
  }
  // current is the receiver expression — produce its raw text using getText() at
  // call site (we only have its node here, not the source file). The caller
  // computes the receiver text from the original source.
  return { kind: "simple", receiverText: receiverKey, propertyPath: segments.join(".") };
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
  if (!parsed) {
    return;
  }
  if (parsed.kind === "complex") {
    recordComplexReactiveWatchTodo(options);
    return;
  }
  // Simple: rewrite the accessor argument to `receiver, "propertyPath"`.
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
