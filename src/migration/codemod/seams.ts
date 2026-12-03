import ts from "typescript";
import { canonicalClientModulePath, isArcGisModuleSpecifier } from "../module-specifiers.js";
import { extractRequireBindingFromDeclaration, resolveConstructorRewriteTarget } from "./emitter.js";
import { resolveArcGisBarrelImportKind, specForModulePath } from "./specs.js";
import { type ClientMigrationSeam, SEAM_VALUE_DEPTH_LIMIT, type SourceApiImportBinding, walk } from "./types.js";

interface UnmigratedClientApiConsumer {
  localName: string;
  modulePath: string;
}

/** Locals this file binds to ArcGIS modules the codemod has no rewrite for. */
export function collectUnmigratedClientBindings(sourceFile: ts.SourceFile): Map<string, string> {
  const bindings = new Map<string, string>();
  const register = (localName: string, modulePath: string): void => {
    if (!bindings.has(localName)) bindings.set(localName, modulePath);
  };
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      collectUnmigratedImportStatement(statement, register);
    } else if (ts.isVariableStatement(statement)) {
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

  if (importClause.name) register(importClause.name.text, modulePath);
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

function asSeamFunctionLikeExpression(expression: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | undefined {
  const value = unwrapSeamValueExpression(expression);
  return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? value : undefined;
}

function collectSeamReturnExpressions(
  fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration,
): ts.Expression[] {
  const body = fn.body;
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];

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
      if (node.expression) expressions.push(node.expression);
      return;
    }
    node.forEachChild(visit);
  };
  body.forEachChild(visit);
  return expressions;
}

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
    if (!modulePath) return undefined;
    return { localName: `${expression.expression.text}.${expression.name.text}`, modulePath };
  }
  return undefined;
}

/**
 * Constructor call sites whose value the codemod would hand to an ArcGIS
 * module it leaves alone.
 */
export function detectClientMigrationSeams(options: {
  sourceFile: ts.SourceFile;
  importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
  shadowedImportLocalNames: ReadonlySet<string>;
  unmigratedConsumers: ReadonlyMap<string, string>;
}): Map<number, ClientMigrationSeam> {
  if (options.unmigratedConsumers.size === 0 || options.importsByLocalName.size === 0) {
    return new Map();
  }
  return new SeamGraphAnalyzer(options).detect();
}

class SeamGraphAnalyzer {
  readonly #sourceFile: ts.SourceFile;
  readonly #importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
  readonly #shadowedImportLocalNames: ReadonlySet<string>;
  readonly #unmigratedConsumers: ReadonlyMap<string, string>;

  readonly #producerStarts = new Set<number>();
  readonly #variableInitializers: Array<{ name: string; expression: ts.Expression }> = [];
  readonly #returnExpressionsByFunction = new Map<string, ts.Expression[]>();
  readonly #consumerInstances = new Map<string, UnmigratedClientApiConsumer>();
  readonly #producerStartsByVariable = new Map<string, Set<number>>();
  readonly #producerStartsByFunction = new Map<string, Set<number>>();
  readonly #seams = new Map<number, ClientMigrationSeam>();

  public constructor(options: {
    sourceFile: ts.SourceFile;
    importsByLocalName: ReadonlyMap<string, SourceApiImportBinding>;
    shadowedImportLocalNames: ReadonlySet<string>;
    unmigratedConsumers: ReadonlyMap<string, string>;
  }) {
    this.#sourceFile = options.sourceFile;
    this.#importsByLocalName = options.importsByLocalName;
    this.#shadowedImportLocalNames = options.shadowedImportLocalNames;
    this.#unmigratedConsumers = options.unmigratedConsumers;
  }

  public detect(): Map<number, ClientMigrationSeam> {
    walk(this.#sourceFile, (node) => this.#indexDeclarations(node));
    if (this.#producerStarts.size === 0) return this.#seams;
    this.#resolveThreeHopProducers();
    walk(this.#sourceFile, (node) => this.#scanSeamHandoffs(node));
    return this.#seams;
  }

  #indexDeclarations(node: ts.Node): void {
    if (ts.isNewExpression(node)) {
      const target = resolveConstructorRewriteTarget(node.expression, this.#sourceFile, this.#importsByLocalName);
      if (target && !this.#shadowedImportLocalNames.has(target.binding.localName)) {
        this.#producerStarts.add(node.getStart(this.#sourceFile));
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      const returns = collectSeamReturnExpressions(node);
      if (returns.length > 0) this.#returnExpressionsByFunction.set(node.name.text, returns);
      return;
    }
    if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isIdentifier(node.name)) return;
    this.#indexVariableDeclaration(node.name.text, node.initializer);
  }

  #indexVariableDeclaration(name: string, rawInitializer: ts.Expression): void {
    const initializer = unwrapSeamValueExpression(rawInitializer);
    if (ts.isNewExpression(initializer)) {
      const consumer = resolveUnmigratedArcGisConsumer(initializer.expression, this.#unmigratedConsumers);
      if (consumer) {
        this.#consumerInstances.set(name, { localName: name, modulePath: consumer.modulePath });
      }
    }
    const fn = asSeamFunctionLikeExpression(rawInitializer);
    if (fn) {
      const returns = collectSeamReturnExpressions(fn);
      if (returns.length > 0) this.#returnExpressionsByFunction.set(name, returns);
      return;
    }
    this.#variableInitializers.push({ name, expression: rawInitializer });
  }

  #resolveThreeHopProducers(): void {
    for (const entry of this.#variableInitializers) {
      this.#recordVariableProducers(entry.name, this.#resolveValueProducers(entry.expression, 0));
    }
    for (const [name, expressions] of this.#returnExpressionsByFunction) {
      const starts = expressions.flatMap((expression) => [...this.#resolveValueProducers(expression, 0)]);
      this.#recordFunctionProducers(name, new Set(starts));
    }
    for (const entry of this.#variableInitializers) {
      this.#recordVariableProducers(entry.name, this.#resolveValueProducers(entry.expression, 0));
    }
  }

  #recordVariableProducers(name: string, found: ReadonlySet<number>): void {
    if (found.size === 0) return;
    const bucket = this.#producerStartsByVariable.get(name) ?? new Set<number>();
    for (const start of found) bucket.add(start);
    this.#producerStartsByVariable.set(name, bucket);
  }

  #recordFunctionProducers(name: string, found: ReadonlySet<number>): void {
    if (found.size === 0) return;
    const bucket = this.#producerStartsByFunction.get(name) ?? new Set<number>();
    for (const start of found) bucket.add(start);
    this.#producerStartsByFunction.set(name, bucket);
  }

  #resolveValueProducers(expression: ts.Expression, depth: number): Set<number> {
    if (depth > SEAM_VALUE_DEPTH_LIMIT) return new Set();
    const value = unwrapSeamValueExpression(expression);
    if (ts.isNewExpression(value)) {
      const start = value.getStart(this.#sourceFile);
      return this.#producerStarts.has(start) ? new Set([start]) : new Set();
    }
    if (ts.isIdentifier(value)) {
      return new Set(this.#producerStartsByVariable.get(value.text) ?? []);
    }
    if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
      return new Set(this.#producerStartsByFunction.get(value.expression.text) ?? []);
    }
    return this.#resolveCompositeProducers(value, depth + 1);
  }

  #resolveCompositeProducers(value: ts.Expression, nextDepth: number): Set<number> {
    const childExpressions = extractCompositeChildExpressions(value);
    const found = new Set<number>();
    for (const child of childExpressions) {
      for (const start of this.#resolveValueProducers(child, nextDepth)) found.add(start);
    }
    return found;
  }

  #scanSeamHandoffs(node: ts.Node): void {
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const consumer = resolveCallOrNewConsumer(node.expression, this.#unmigratedConsumers, this.#consumerInstances);
      if (!consumer) return;
      for (const argument of node.arguments ?? []) {
        this.#recordSeam(argument, {
          consumerLocalName: consumer.localName,
          consumerModulePath: consumer.modulePath,
          flow: "argument",
        });
      }
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression)
    ) {
      const consumer = this.#consumerInstances.get(node.left.expression.text);
      if (!consumer) return;
      this.#recordSeam(node.right, {
        consumerLocalName: `${consumer.localName}.${node.left.name.text}`,
        consumerModulePath: consumer.modulePath,
        flow: "property-assignment",
      });
    }
  }

  #recordSeam(expression: ts.Expression, seam: ClientMigrationSeam): void {
    for (const start of this.#resolveValueProducers(expression, 0)) {
      if (!this.#seams.has(start)) this.#seams.set(start, seam);
    }
  }
}

function extractCompositeChildExpressions(value: ts.Expression): ts.Expression[] {
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.flatMap(extractObjectPropertyChild);
  }
  if (ts.isArrayLiteralExpression(value)) return [...value.elements];
  if (ts.isSpreadElement(value)) return [value.expression];
  if (ts.isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  if (
    ts.isBinaryExpression(value) &&
    (value.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
      value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    return [value.left, value.right];
  }
  return [];
}

function extractObjectPropertyChild(prop: ts.ObjectLiteralElementLike): ts.Expression[] {
  if (ts.isPropertyAssignment(prop)) return [prop.initializer];
  if (ts.isShorthandPropertyAssignment(prop)) return [prop.name];
  if (ts.isSpreadAssignment(prop)) return [prop.expression];
  return [];
}

function resolveCallOrNewConsumer(
  callee: ts.Expression,
  unmigratedConsumers: ReadonlyMap<string, string>,
  consumerInstances: ReadonlyMap<string, UnmigratedClientApiConsumer>,
): UnmigratedClientApiConsumer | undefined {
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
