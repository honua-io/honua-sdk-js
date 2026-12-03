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
    if (importedName === "default") {
      return spec.kind;
    }
    const inferredSymbol = normalizedModulePath.slice(normalizedModulePath.lastIndexOf("/") + 1);
    if (importedName === inferredSymbol) {
      return spec.kind;
    }
    return undefined;
  }

  return resolveArcGisBarrelImportKind(normalizedModulePath, importedName);
}

function resolveArcGisExportAllKinds(modulePath: string): ReadonlyArray<readonly [string, CodemodConstructorKind]> {
  const normalizedModulePath = canonicalClientModulePath(modulePath);
  const spec = specForModulePath(modulePath);
  if (spec) {
    const inferredSymbol = normalizedModulePath.slice(normalizedModulePath.lastIndexOf("/") + 1);
    if (!inferredSymbol) {
      return [];
    }
    return [[inferredSymbol, spec.kind]];
  }

  const barrelKinds = ARCGIS_BARREL_KIND_BY_PATH[normalizedModulePath];
  if (!barrelKinds) {
    return [];
  }
  return Object.entries(barrelKinds);
}

function resolveLocalModulePath(
  importerFile: string,
  moduleSpecifier: string,
  sourceFilesSet: ReadonlySet<string>,
): string | undefined {
  if (!moduleSpecifier.startsWith(".") && !moduleSpecifier.startsWith("/")) {
    return undefined;
  }

  const basePath = path.resolve(path.dirname(importerFile), moduleSpecifier);
  const candidates: string[] = [];

  if (path.extname(basePath)) {
    candidates.push(basePath);
  } else {
    candidates.push(basePath);
    for (const extension of SOURCE_EXTENSIONS) {
      candidates.push(`${basePath}${extension}`);
    }
    for (const extension of SOURCE_EXTENSIONS) {
      candidates.push(path.join(basePath, `index${extension}`));
    }
  }

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (sourceFilesSet.has(resolved)) {
      return resolved;
    }
  }
  return undefined;
}

type ReExportEdge =
  | {
      kind: "all";
      file: string;
      moduleSpecifier: string;
    }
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
  const byFile = new Map<string, Map<string, CodemodConstructorKind>>();
  const localEdges: ReExportEdge[] = [];

  for (const file of files) {
    scanFileReExports(file, byFile, localEdges);
  }

  propagateReExportEdges(byFile, localEdges, sourceFilesSet);

  const frozen = new Map<string, Readonly<Record<string, CodemodConstructorKind>>>();
  for (const [file, exportsBySymbol] of byFile.entries()) {
    if (exportsBySymbol.size === 0) {
      continue;
    }
    frozen.set(file, Object.freeze(Object.fromEntries(exportsBySymbol.entries())));
  }
  return frozen;
}

function scanFileReExports(
  file: string,
  byFile: Map<string, Map<string, CodemodConstructorKind>>,
  localEdges: ReExportEdge[],
): void {
  let source: string;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }

  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const exportsBySymbol = new Map<string, CodemodConstructorKind>();

  for (const statement of sourceFile.statements) {
    collectStatementReExport(file, statement, { exportsBySymbol, localEdges });
  }

  if (exportsBySymbol.size > 0) {
    byFile.set(path.resolve(file), exportsBySymbol);
  }
}

function collectStatementReExport(
  file: string,
  statement: ts.Statement,
  state: { readonly exportsBySymbol: Map<string, CodemodConstructorKind>; readonly localEdges: ReExportEdge[] },
): void {
  if (
    !ts.isExportDeclaration(statement) ||
    !statement.moduleSpecifier ||
    !ts.isStringLiteral(statement.moduleSpecifier)
  ) {
    return;
  }
  const moduleSpecifier = statement.moduleSpecifier.text;
  if (moduleSpecifier.startsWith("@arcgis/core/")) {
    collectArcGisReExportStatement(statement, moduleSpecifier, state.exportsBySymbol);
    return;
  }
  if (!moduleSpecifier.startsWith(".") && !moduleSpecifier.startsWith("/")) {
    return;
  }
  if (!statement.exportClause) {
    state.localEdges.push({ kind: "all", file, moduleSpecifier });
    return;
  }
  if (!ts.isNamedExports(statement.exportClause)) return;
  const mappings = statement.exportClause.elements.map((element) => ({
    importedName: element.propertyName?.text ?? element.name.text,
    exportedName: element.name.text,
  }));
  if (mappings.length > 0) {
    state.localEdges.push({ kind: "named", file, moduleSpecifier, mappings });
  }
}

function collectArcGisReExportStatement(
  statement: ts.ExportDeclaration,
  moduleSpecifier: string,
  exportsBySymbol: Map<string, CodemodConstructorKind>,
): void {
  if (!statement.exportClause) {
    collectArcGisExportAllKinds(moduleSpecifier, exportsBySymbol);
    return;
  }
  if (!ts.isNamedExports(statement.exportClause)) return;
  for (const element of statement.exportClause.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = resolveArcGisImportKindFromModule(moduleSpecifier, importedName);
    if (kind && !exportsBySymbol.has(element.name.text)) {
      exportsBySymbol.set(element.name.text, kind);
    }
  }
}

function collectArcGisExportAllKinds(
  moduleSpecifier: string,
  exportsBySymbol: Map<string, CodemodConstructorKind>,
): void {
  for (const [symbol, kind] of resolveArcGisExportAllKinds(moduleSpecifier)) {
    if (!exportsBySymbol.has(symbol)) exportsBySymbol.set(symbol, kind);
  }
}

function propagateReExportEdges(
  byFile: Map<string, Map<string, CodemodConstructorKind>>,
  localEdges: readonly ReExportEdge[],
  sourceFilesSet: ReadonlySet<string>,
): void {
  let changed = true;
  while (changed) {
    changed = propagateOneReExportPass(byFile, localEdges, sourceFilesSet);
  }
}

function propagateOneReExportPass(
  byFile: Map<string, Map<string, CodemodConstructorKind>>,
  localEdges: readonly ReExportEdge[],
  sourceFilesSet: ReadonlySet<string>,
): boolean {
  let changed = false;
  for (const edge of localEdges) {
    if (applyReExportEdge(byFile, edge, sourceFilesSet)) {
      changed = true;
    }
  }
  return changed;
}

function applyReExportEdge(
  byFile: Map<string, Map<string, CodemodConstructorKind>>,
  edge: ReExportEdge,
  sourceFilesSet: ReadonlySet<string>,
): boolean {
  const sourcePath = resolveLocalModulePath(edge.file, edge.moduleSpecifier, sourceFilesSet);
  const sourceExports = sourcePath ? byFile.get(sourcePath) : undefined;
  if (!sourceExports || sourceExports.size === 0) return false;

  let targetExports = byFile.get(path.resolve(edge.file));
  if (!targetExports) {
    targetExports = new Map<string, CodemodConstructorKind>();
    byFile.set(path.resolve(edge.file), targetExports);
  }

  if (edge.kind === "all") {
    return mergeAllReExports(sourceExports, targetExports);
  }
  return mergeNamedReExports(sourceExports, targetExports, edge.mappings);
}

function mergeAllReExports(
  sourceExports: ReadonlyMap<string, CodemodConstructorKind>,
  targetExports: Map<string, CodemodConstructorKind>,
): boolean {
  let changed = false;
  for (const [exportedName, kind] of sourceExports.entries()) {
    if (!targetExports.has(exportedName)) {
      targetExports.set(exportedName, kind);
      changed = true;
    }
  }
  return changed;
}

function mergeNamedReExports(
  sourceExports: ReadonlyMap<string, CodemodConstructorKind>,
  targetExports: Map<string, CodemodConstructorKind>,
  mappings: ReadonlyArray<{ readonly importedName: string; readonly exportedName: string }>,
): boolean {
  let changed = false;
  for (const mapping of mappings) {
    const kind = sourceExports.get(mapping.importedName);
    if (kind && !targetExports.has(mapping.exportedName)) {
      targetExports.set(mapping.exportedName, kind);
      changed = true;
    }
  }
  return changed;
}

export interface SupportedImportsInput {
  readonly sourceFile: ts.SourceFile;
  readonly file: string;
  readonly localArcGisReExports: ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>>;
  readonly sourceFilesSet: ReadonlySet<string>;
}

export function collectSupportedImports(input: SupportedImportsInput): SourceApiImportBinding[] {
  const { sourceFile } = input;
  const result: SourceApiImportBinding[] = [];

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      collectSupportedImportStatement(statement, input, result);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      collectSupportedRequireStatement(statement, result);
    }
  }

  return result;
}

function collectSupportedImportStatement(
  statement: ts.ImportDeclaration,
  input: SupportedImportsInput,
  result: SourceApiImportBinding[],
): void {
  const modulePath = (statement.moduleSpecifier as ts.StringLiteral).text;
  const importClause = statement.importClause;
  if (!importClause) return;

  const spec = specForModulePath(modulePath);
  if (spec) {
    collectDirectSpecImportBindings(importClause, spec.kind, result);
    return;
  }

  const namedBindings = importClause.namedBindings;
  if (!namedBindings || !ts.isNamedImports(namedBindings)) return;

  if (modulePath.startsWith(".") || modulePath.startsWith("/")) {
    collectLocalReExportImportBindings(namedBindings, modulePath, { input, result });
    return;
  }

  const normalizedModulePath = canonicalClientModulePath(modulePath);
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = resolveArcGisBarrelImportKind(normalizedModulePath, importedName);
    if (kind) {
      result.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
    }
  }
}

function collectDirectSpecImportBindings(
  importClause: ts.ImportClause,
  kind: CodemodConstructorKind,
  result: SourceApiImportBinding[],
): void {
  if (importClause.name) {
    result.push({ kind, localName: importClause.name.text, importStyle: "identifier", sourceKind: "import" });
  }
  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamedImports(namedBindings)) {
    collectNamedDefaultSpecBindings(namedBindings, kind, result);
  }
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    result.push({ kind, localName: namedBindings.name.text, importStyle: "namespace-default", sourceKind: "import" });
  }
}

function collectNamedDefaultSpecBindings(
  namedBindings: ts.NamedImports,
  kind: CodemodConstructorKind,
  result: SourceApiImportBinding[],
): void {
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    if (importedName === "default") {
      result.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
    }
  }
}

function collectLocalReExportImportBindings(
  namedBindings: ts.NamedImports,
  modulePath: string,
  state: { readonly input: SupportedImportsInput; readonly result: SourceApiImportBinding[] },
): void {
  const resolvedImportPath = resolveLocalModulePath(state.input.file, modulePath, state.input.sourceFilesSet);
  const reExportedKindsBySymbol = resolvedImportPath
    ? state.input.localArcGisReExports.get(resolvedImportPath)
    : undefined;
  if (!reExportedKindsBySymbol) return;

  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const kind = reExportedKindsBySymbol[importedName];
    if (kind) {
      state.result.push({ kind, localName: element.name.text, importStyle: "identifier", sourceKind: "import" });
    }
  }
}

function collectSupportedRequireStatement(statement: ts.VariableStatement, result: SourceApiImportBinding[]): void {
  for (const declaration of statement.declarationList.declarations) {
    const requireBinding = extractRequireBindingFromDeclaration(declaration);
    const spec = requireBinding ? specForModulePath(requireBinding.modulePath) : undefined;
    if (requireBinding && spec) {
      result.push({
        kind: spec.kind,
        localName: requireBinding.localName,
        importStyle: "identifier",
        sourceKind: "require",
      });
    }
  }
}

export function collectShadowedImportLocalNames(
  sourceFile: ts.SourceFile,
  importLocalNames: ReadonlySet<string>,
): Set<string> {
  if (importLocalNames.size === 0) {
    return new Set();
  }

  const shadowed = new Set<string>();
  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || !importLocalNames.has(node.text)) {
      return;
    }
    if (!isShadowingDeclarationIdentifier(node)) {
      return;
    }
    shadowed.add(node.text);
  });

  return shadowed;
}

function isShadowingDeclarationIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;

  if (ts.isImportClause(parent) || ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent)) {
    return false;
  }
  if (isArcGisRequireBindingIdentifier(node)) {
    return false;
  }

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

  if (ts.isCatchClause(parent) && parent.variableDeclaration?.name === node) {
    return true;
  }

  return false;
}

function isArcGisRequireBindingIdentifier(node: ts.Identifier): boolean {
  if (ts.isVariableDeclaration(node.parent) && node.parent.name === node) {
    if (!node.parent.initializer) {
      return false;
    }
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
