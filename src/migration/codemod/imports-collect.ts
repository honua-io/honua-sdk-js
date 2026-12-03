import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { canonicalClientModulePath } from "../module-specifiers.js";
import { extractModulePathFromRequireInitializer, extractRequireBindingFromDeclaration } from "./emitter.js";
import { ARCGIS_BARREL_KIND_BY_PATH, resolveArcGisBarrelImportKind, specForModulePath } from "./specs.js";
import { type CodemodConstructorKind, SOURCE_EXTENSIONS, type SourceApiImportBinding, walk } from "./types.js";

function resolveArcGisImportKindFromModule(
  modulePath: string,
  importedName: string,
): CodemodConstructorKind | undefined {
  const normalizedModulePath = canonicalClientModulePath(modulePath);
  const spec = specForModulePath(modulePath);
  if (spec) {
    if (importedName === "default") return spec.kind;
    const inferredSymbol = normalizedModulePath.slice(normalizedModulePath.lastIndexOf("/") + 1);
    return importedName === inferredSymbol ? spec.kind : undefined;
  }
  return resolveArcGisBarrelImportKind(normalizedModulePath, importedName);
}

function resolveArcGisExportAllKinds(modulePath: string): ReadonlyArray<readonly [string, CodemodConstructorKind]> {
  const normalizedModulePath = canonicalClientModulePath(modulePath);
  const spec = specForModulePath(modulePath);
  if (spec) {
    const inferredSymbol = normalizedModulePath.slice(normalizedModulePath.lastIndexOf("/") + 1);
    return inferredSymbol ? [[inferredSymbol, spec.kind]] : [];
  }
  const barrelKinds = ARCGIS_BARREL_KIND_BY_PATH[normalizedModulePath];
  return barrelKinds ? Object.entries(barrelKinds) : [];
}

function resolveLocalModulePath(
  importerFile: string,
  moduleSpecifier: string,
  sourceFilesSet: ReadonlySet<string>,
): string | undefined {
  if (!moduleSpecifier.startsWith(".") && !moduleSpecifier.startsWith("/")) return undefined;
  const basePath = path.resolve(path.dirname(importerFile), moduleSpecifier);
  const candidates: string[] = [basePath];
  if (!path.extname(basePath)) {
    for (const extension of SOURCE_EXTENSIONS) candidates.push(`${basePath}${extension}`);
    for (const extension of SOURCE_EXTENSIONS) candidates.push(path.join(basePath, `index${extension}`));
  }
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (sourceFilesSet.has(resolved)) return resolved;
  }
  return undefined;
}

type ReExportEdge =
  | { kind: "all"; file: string; moduleSpecifier: string }
  | {
      kind: "named";
      file: string;
      moduleSpecifier: string;
      mappings: Array<{ importedName: string; exportedName: string }>;
    };

export function buildLocalServiceReExportIndex(
  files: readonly string[],
  sourceFilesSet: ReadonlySet<string>,
): ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>> {
  return new LocalReExportIndexBuilder(sourceFilesSet).build(files);
}

class LocalReExportIndexBuilder {
  readonly #sourceFilesSet: ReadonlySet<string>;
  readonly #byFile = new Map<string, Map<string, CodemodConstructorKind>>();
  readonly #localEdges: ReExportEdge[] = [];

  public constructor(sourceFilesSet: ReadonlySet<string>) {
    this.#sourceFilesSet = sourceFilesSet;
  }

  public build(files: readonly string[]): ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>> {
    for (const file of files) this.#scanFile(file);
    while (this.#propagateOnePass()) {
      // Repeat until transitive re-exports converge.
    }
    const frozen = new Map<string, Readonly<Record<string, CodemodConstructorKind>>>();
    for (const [file, exportsBySymbol] of this.#byFile.entries()) {
      if (exportsBySymbol.size > 0) {
        frozen.set(file, Object.freeze(Object.fromEntries(exportsBySymbol.entries())));
      }
    }
    return frozen;
  }

  #scanFile(file: string): void {
    let source: string;
    try {
      source = fs.readFileSync(file, "utf8");
    } catch {
      return;
    }
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const exportsBySymbol = new Map<string, CodemodConstructorKind>();
    const reExported = sourceFile.statements.flatMap((statement) => this.#inspectStatement(file, statement));
    for (const [symbol, kind] of reExported) {
      if (!exportsBySymbol.has(symbol)) exportsBySymbol.set(symbol, kind);
    }
    if (exportsBySymbol.size > 0) this.#byFile.set(path.resolve(file), exportsBySymbol);
  }

  #inspectStatement(file: string, statement: ts.Statement): ReadonlyArray<readonly [string, CodemodConstructorKind]> {
    if (
      !ts.isExportDeclaration(statement) ||
      !statement.moduleSpecifier ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      return [];
    }
    const moduleSpecifier = statement.moduleSpecifier.text;
    if (moduleSpecifier.startsWith("@arcgis/core/")) {
      return extractArcGisReExports(statement, moduleSpecifier);
    }
    if (!moduleSpecifier.startsWith(".") && !moduleSpecifier.startsWith("/")) return [];
    if (!statement.exportClause) {
      this.#localEdges.push({ kind: "all", file, moduleSpecifier });
      return [];
    }
    if (!ts.isNamedExports(statement.exportClause)) return [];
    const mappings = statement.exportClause.elements.map((element) => ({
      importedName: element.propertyName?.text ?? element.name.text,
      exportedName: element.name.text,
    }));
    if (mappings.length > 0) this.#localEdges.push({ kind: "named", file, moduleSpecifier, mappings });
    return [];
  }

  #propagateOnePass(): boolean {
    let changed = false;
    for (const edge of this.#localEdges) {
      if (this.#applyEdge(edge)) changed = true;
    }
    return changed;
  }

  #applyEdge(edge: ReExportEdge): boolean {
    const sourcePath = resolveLocalModulePath(edge.file, edge.moduleSpecifier, this.#sourceFilesSet);
    const sourceExports = sourcePath ? this.#byFile.get(sourcePath) : undefined;
    if (!sourceExports || sourceExports.size === 0) return false;
    const resolvedTarget = path.resolve(edge.file);
    let targetExports = this.#byFile.get(resolvedTarget);
    if (!targetExports) {
      targetExports = new Map<string, CodemodConstructorKind>();
      this.#byFile.set(resolvedTarget, targetExports);
    }
    const additions =
      edge.kind === "all"
        ? [...sourceExports.entries()]
        : edge.mappings.flatMap((m) => {
            const kind = sourceExports.get(m.importedName);
            return kind ? ([[m.exportedName, kind]] as const) : [];
          });
    let changed = false;
    for (const [exportedName, kind] of additions) {
      if (!targetExports.has(exportedName)) {
        targetExports.set(exportedName, kind);
        changed = true;
      }
    }
    return changed;
  }
}

function extractArcGisReExports(
  statement: ts.ExportDeclaration,
  moduleSpecifier: string,
): ReadonlyArray<readonly [string, CodemodConstructorKind]> {
  if (!statement.exportClause) return resolveArcGisExportAllKinds(moduleSpecifier);
  if (!ts.isNamedExports(statement.exportClause)) return [];
  const pairs: Array<readonly [string, CodemodConstructorKind]> = [];
  for (const element of statement.exportClause.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = resolveArcGisImportKindFromModule(moduleSpecifier, importedName);
    if (kind) pairs.push([element.name.text, kind]);
  }
  return pairs;
}

export interface SupportedImportsInput {
  readonly sourceFile: ts.SourceFile;
  readonly file: string;
  readonly localArcGisReExports: ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>>;
  readonly sourceFilesSet: ReadonlySet<string>;
}

export function collectSupportedImports(input: SupportedImportsInput): SourceApiImportBinding[] {
  const result: SourceApiImportBinding[] = [];
  for (const statement of input.sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      result.push(...extractSupportedImportStatement(statement, input));
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      result.push(...extractSupportedRequireStatement(statement));
    }
  }
  return result;
}

function extractSupportedImportStatement(
  statement: ts.ImportDeclaration,
  input: SupportedImportsInput,
): SourceApiImportBinding[] {
  const modulePath = (statement.moduleSpecifier as ts.StringLiteral).text;
  const importClause = statement.importClause;
  if (!importClause) return [];
  const spec = specForModulePath(modulePath);
  if (spec) return extractDirectSpecImportBindings(importClause, spec.kind);

  const namedBindings = importClause.namedBindings;
  if (!namedBindings || !ts.isNamedImports(namedBindings)) return [];
  if (modulePath.startsWith(".") || modulePath.startsWith("/")) {
    return extractLocalReExportImportBindings(namedBindings, modulePath, input);
  }
  const normalizedModulePath = canonicalClientModulePath(modulePath);
  const bindings: SourceApiImportBinding[] = [];
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = resolveArcGisBarrelImportKind(normalizedModulePath, importedName);
    if (kind) bindings.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
  }
  return bindings;
}

function extractDirectSpecImportBindings(
  importClause: ts.ImportClause,
  kind: CodemodConstructorKind,
): SourceApiImportBinding[] {
  const bindings: SourceApiImportBinding[] = [];
  if (importClause.name) {
    bindings.push({ kind, localName: importClause.name.text, importStyle: "identifier", sourceKind: "import" });
  }
  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamedImports(namedBindings)) {
    const defaultElements = namedBindings.elements.filter(
      (element) => (element.propertyName?.text ?? element.name.text) === "default",
    );
    for (const element of defaultElements) {
      bindings.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
    }
  }
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    bindings.push({
      kind,
      localName: namedBindings.name.text,
      importStyle: "namespace-default",
      sourceKind: "import",
    });
  }
  return bindings;
}

function extractLocalReExportImportBindings(
  namedBindings: ts.NamedImports,
  modulePath: string,
  input: SupportedImportsInput,
): SourceApiImportBinding[] {
  const resolvedImportPath = resolveLocalModulePath(input.file, modulePath, input.sourceFilesSet);
  const reExportedKindsBySymbol = resolvedImportPath ? input.localArcGisReExports.get(resolvedImportPath) : undefined;
  if (!reExportedKindsBySymbol) return [];
  const bindings: SourceApiImportBinding[] = [];
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = reExportedKindsBySymbol[importedName];
    if (kind) bindings.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
  }
  return bindings;
}

function extractSupportedRequireStatement(statement: ts.VariableStatement): SourceApiImportBinding[] {
  const bindings: SourceApiImportBinding[] = [];
  for (const declaration of statement.declarationList.declarations) {
    const requireBinding = extractRequireBindingFromDeclaration(declaration);
    const spec = requireBinding ? specForModulePath(requireBinding.modulePath) : undefined;
    if (requireBinding && spec) {
      bindings.push({
        kind: spec.kind,
        localName: requireBinding.localName,
        importStyle: "identifier",
        sourceKind: "require",
      });
    }
  }
  return bindings;
}

export function collectShadowedImportLocalNames(
  sourceFile: ts.SourceFile,
  importLocalNames: ReadonlySet<string>,
): Set<string> {
  if (importLocalNames.size === 0) return new Set();
  const shadowed = new Set<string>();
  walk(sourceFile, (node) => {
    if (ts.isIdentifier(node) && importLocalNames.has(node.text) && isShadowingDeclarationIdentifier(node)) {
      shadowed.add(node.text);
    }
  });
  return shadowed;
}

function isShadowingDeclarationIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isImportClause(parent) || ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent)) return false;
  if (isArcGisRequireBindingIdentifier(node)) return false;
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isEnumDeclaration(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  return ts.isCatchClause(parent) && parent.variableDeclaration?.name === node;
}

function isArcGisRequireBindingIdentifier(node: ts.Identifier): boolean {
  if (ts.isVariableDeclaration(node.parent) && node.parent.name === node) {
    if (!node.parent.initializer) return false;
    const modulePath = extractModulePathFromRequireInitializer(node.parent.initializer);
    return modulePath !== undefined && specForModulePath(modulePath) !== undefined;
  }
  if (
    ts.isBindingElement(node.parent) &&
    node.parent.name === node &&
    ts.isObjectBindingPattern(node.parent.parent) &&
    ts.isVariableDeclaration(node.parent.parent.parent) &&
    node.parent.parent.parent.initializer
  ) {
    const modulePath = extractModulePathFromRequireInitializer(node.parent.parent.parent.initializer);
    return modulePath !== undefined && specForModulePath(modulePath) !== undefined;
  }
  return false;
}
