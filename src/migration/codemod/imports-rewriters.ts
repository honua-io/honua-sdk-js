import ts from "typescript";
import { readAmdDependencies, readImportEqualsBinding } from "../loader-bindings.js";
import { canonicalClientModulePath } from "../module-specifiers.js";
import {
  findLineStartOffset,
  pushImportManualTodo,
  renderImportSpecifier,
  shouldInsertTodoComment,
} from "./emitter.js";
import { resolveSupportedArcGisModuleKind, specForKind, specForModulePath } from "./specs.js";
import {
  AMD_DEPENDENCY_MANUAL_REASON,
  ARCGIS_REST_LOCATOR_MODULE,
  CLIENT_CONFIG_IMPORT_UNSUPPORTED_REASON,
  CLIENT_REQUEST_IMPORT_UNSUPPORTED_REASON,
  type CodemodConstructorKind,
  type CodemodTarget,
  GEOMETRY_ENGINE_COVERED_OPS,
  GEOMETRY_ENGINE_IMPORT_UNSUPPORTED_REASON,
  HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
  IDENTITY_MANAGER_IMPORT_UNSUPPORTED_REASON,
  IMPORT_EQUALS_MANUAL_REASON,
  LOCATOR_REST_COMPAT_SYMBOLS,
  LOCATOR_REST_IMPORT_UNSUPPORTED_REASON,
  LOCATOR_REST_PROVIDER_REASON,
  type MigrationTodo,
  REACTIVE_UTILS_IMPORT_UNSUPPORTED_REASON,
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

/**
 * Locals an AMD dependency array or a TypeScript import-equals binds to an
 * ArcGIS module the codemod has a kind for.
 *
 * `esri/dijit/*` and other 3.x-only modules resolve to no kind and are absent
 * here by construction — they are reported by the scanner as unhandled modules
 * instead of being mapped onto a 4.x construct they are not.
 */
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

    if (!ts.isCallExpression(node)) {
      return;
    }
    const dependencies = readAmdDependencies(node);
    if (!dependencies) {
      return;
    }
    for (const dependency of dependencies) {
      if (!dependency.localName) {
        continue;
      }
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
  if (bindings.size === 0) {
    return;
  }

  walk(options.sourceFile, (node) => {
    if (!ts.isNewExpression(node) || !ts.isIdentifier(node.expression)) {
      return;
    }
    const localName = node.expression.text;
    // An ES import binding for the same local name is already counted (and
    // rewritten) by the main pass.
    if (options.importsByLocalName.has(localName)) {
      return;
    }
    const binding = bindings.get(localName);
    if (!binding) {
      return;
    }

    const nodeStart = node.getStart(options.sourceFile);
    const location = options.sourceFile.getLineAndCharacterOfPosition(nodeStart);
    options.manualTodos.push({
      kind: binding.kind,
      file: options.file,
      line: location.line + 1,
      column: location.character + 1,
      reason: binding.reason,
      difficulty: "complex",
    });

    if (!options.annotateTodos) {
      return;
    }
    const lineStart = findLineStartOffset(options.source, nodeStart);
    if (shouldInsertTodoComment(options.source, lineStart, nodeStart)) {
      options.todoCommentEdits.push({
        start: lineStart,
        end: lineStart,
        text: `// ${TODO_MARKER}[${binding.kind}]: ${binding.reason}\n`,
      });
    }
  });
}

export function rewriteReactiveUtilsImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "reactive-utils") {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "reactive-utils",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const replacement = buildReactiveUtilsCompatImport(statement, options.compatImportPath);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "reactive-utils",
        reason: REACTIVE_UTILS_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("reactive-utils");
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

/**
 * `geometryEngine` is a namespace/default module (like reactiveUtils), so it is
 * rewritten import-first rather than by constructor. The default/namespace local
 * name is aliased to the `geometryEngineCompat` (or `geometryEngineAsyncCompat`)
 * export of the compat package; covered ops then resolve to the shim and
 * uncovered ops are flagged per call site by {@link flagUncoveredGeometryEngineOps}.
 */
export function rewriteGeometryEngineImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "geometry-engine") {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "geometry-engine",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const isAsync = /geometryEngineAsync(\.js)?$/.test(statement.moduleSpecifier.text);
    const compatSymbol = isAsync ? "geometryEngineAsyncCompat" : "geometryEngineCompat";
    const replacement = buildGeometryEngineCompatImport(statement, options.compatImportPath, compatSymbol);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "geometry-engine",
        reason: GEOMETRY_ENGINE_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("geometry-engine");
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

/**
 * `@arcgis/core/rest/locator` is a module of functions (like `geometryEngine`),
 * so it is rewritten import-first: each supported function is aliased to its
 * `locator*` counterpart on the compat package, keeping call sites byte-identical.
 *
 * The rewrite is deliberately paired with a manual TODO: the compat functions
 * take a configured `LocatorCompat` (carrying a geocoding provider) where ArcGIS
 * took a GeocodeServer URL, and choosing the provider is a human decision the
 * codemod must not invent (issue #956).
 */
export function rewriteLocatorRestImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (canonicalClientModulePath(statement.moduleSpecifier.text) !== ARCGIS_REST_LOCATOR_MODULE) {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "locator",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const replacement = buildLocatorRestCompatImport(statement, options.compatImportPath);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "locator",
        reason: LOCATOR_REST_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("locator");
    pushImportManualTodo(options, statement, {
      kind: "locator",
      reason: LOCATOR_REST_PROVIDER_REASON,
      manualTodos,
      todoCommentEdits,
    });
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

function buildLocatorRestCompatImport(statement: ts.ImportDeclaration, compatImportPath: string): string | undefined {
  const importClause = statement.importClause;
  if (!importClause || importClause.name) {
    return undefined;
  }

  const namedBindings = importClause.namedBindings;
  if (!namedBindings || !ts.isNamedImports(namedBindings)) {
    return undefined;
  }

  const specifiers: string[] = [];
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const compatSymbol = LOCATOR_REST_COMPAT_SYMBOLS[importedName];
    if (!compatSymbol) {
      return undefined;
    }
    specifiers.push(renderImportSpecifier(compatSymbol, element.name.text));
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    return undefined;
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

function buildGeometryEngineCompatImport(
  statement: ts.ImportDeclaration,
  compatImportPath: string,
  compatSymbol: string,
): string | undefined {
  const importClause = statement.importClause;
  if (!importClause) {
    return undefined;
  }

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier(compatSymbol, importClause.name.text));
  }

  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier(compatSymbol, namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    if (!collectMatchingNamedImportSpecifiers(namedBindings, compatSymbol, { allowedExtras: [], specifiers })) {
      return undefined;
    }
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    return undefined;
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

/**
 * Collect the local identifier names that resolve to a geometryEngine import
 * binding (default or namespace import). Used to scope the uncovered-op scan to
 * genuine `<geometryEngine>.<op>()` call sites.
 */
export function collectGeometryEngineLocalNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "geometry-engine") {
      continue;
    }
    const importClause = statement.importClause;
    if (!importClause) {
      continue;
    }
    if (importClause.name) {
      names.add(importClause.name.text);
    }
    const namedBindings = importClause.namedBindings;
    if (namedBindings && ts.isNamespaceImport(namedBindings)) {
      names.add(namedBindings.name.text);
      continue;
    }
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      addMatchingGeometryEngineNamedBindings(namedBindings, names);
    }
  }
  return names;
}

function addMatchingGeometryEngineNamedBindings(namedBindings: ts.NamedImports, names: Set<string>): void {
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    if (importedName === "default" || importedName === "geometryEngineCompat") {
      names.add(element.name.text);
    }
  }
}

function collectMatchingNamedImportSpecifiers(
  namedBindings: ts.NamedImports,
  compatSymbol: string,
  state: { readonly allowedExtras: readonly string[]; readonly specifiers: string[] },
): boolean {
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const localName = element.name.text;
    if (importedName === "default" || importedName === compatSymbol) {
      state.specifiers.push(renderImportSpecifier(compatSymbol, localName));
      continue;
    }
    if (state.allowedExtras.includes(importedName)) {
      state.specifiers.push(renderImportSpecifier(importedName, localName));
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Emit a manual TODO for every `<geometryEngine>.<op>()` call whose op is not
 * covered by the geometryEngineCompat shim. Covered ops are left untouched (they
 * resolve to the rewritten import), so only genuinely unsupported operations
 * keep a manual-intervention warning.
 */
export function flagUncoveredGeometryEngineOps(options: {
  sourceFile: ts.SourceFile;
  source: string;
  file: string;
  annotateTodos: boolean;
  localNames: ReadonlySet<string>;
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}): void {
  if (options.localNames.size === 0) {
    return;
  }
  const seen = new Set<string>();
  walk(options.sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
      return;
    }
    const access = node.expression;
    if (!ts.isIdentifier(access.expression) || !options.localNames.has(access.expression.text)) {
      return;
    }
    const op = access.name.text;
    if (GEOMETRY_ENGINE_COVERED_OPS.has(op)) {
      return;
    }
    const nodeStart = node.getStart(options.sourceFile);
    const dedupeKey = `${nodeStart}:${op}`;
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);
    const location = options.sourceFile.getLineAndCharacterOfPosition(nodeStart);
    const reason = geometryEngineUncoveredOpReason(op);
    options.manualTodos.push({
      kind: "geometry-engine",
      file: options.file,
      line: location.line + 1,
      column: location.character + 1,
      reason,
      difficulty: "moderate",
    });
    if (options.annotateTodos) {
      const lineStart = findLineStartOffset(options.source, nodeStart);
      if (shouldInsertTodoComment(options.source, lineStart, nodeStart)) {
        options.todoCommentEdits.push({
          start: lineStart,
          end: lineStart,
          text: `// ${TODO_MARKER}[geometry-engine]: ${reason}\n`,
        });
      }
    }
  });
}

export function rewriteEsriRequestImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (!statement.importClause) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "client-request") {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "client-request",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const replacement = buildClientRequestCompatImport(statement, options.compatImportPath);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "client-request",
        reason: CLIENT_REQUEST_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("client-request");
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

function buildClientRequestCompatImport(statement: ts.ImportDeclaration, compatImportPath: string): string | undefined {
  const compatSymbol = specForKind("client-request").compatSymbol;
  const importClause = statement.importClause;
  if (!importClause) {
    return undefined;
  }

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier(compatSymbol, importClause.name.text));
  }

  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier(compatSymbol, namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    if (!collectMatchingNamedImportSpecifiers(namedBindings, compatSymbol, { allowedExtras: [], specifiers })) {
      return undefined;
    }
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    uniqueSpecifiers.push(compatSymbol);
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

export function rewriteIdentityManagerImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (!statement.importClause) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "identity-manager") {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "identity-manager",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const replacement = buildIdentityManagerCompatImport(statement, options.compatImportPath);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "identity-manager",
        reason: IDENTITY_MANAGER_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("identity-manager");
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

function buildIdentityManagerCompatImport(
  statement: ts.ImportDeclaration,
  compatImportPath: string,
): string | undefined {
  const importClause = statement.importClause;
  if (!importClause) {
    return undefined;
  }

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier("identityManager", importClause.name.text));
  }

  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier("identityManager", namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    if (!collectMatchingNamedImportSpecifiers(namedBindings, "identityManager", { allowedExtras: [], specifiers })) {
      return undefined;
    }
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    uniqueSpecifiers.push("identityManager");
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

export function rewriteEsriConfigImports(options: {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}): {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
} {
  const edits: TextEdit[] = [];
  const rewrittenKinds: CodemodConstructorKind[] = [];
  const manualTodos: MigrationTodo[] = [];
  const todoCommentEdits: TextEdit[] = [];

  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (!statement.importClause) {
      continue;
    }
    if (specForModulePath(statement.moduleSpecifier.text)?.kind !== "client-config") {
      continue;
    }

    if (options.target === "honua-maplibre") {
      pushImportManualTodo(options, statement, {
        kind: "client-config",
        reason: HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    const replacement = buildClientConfigCompatImport(statement, options.compatImportPath);
    if (!replacement) {
      pushImportManualTodo(options, statement, {
        kind: "client-config",
        reason: CLIENT_CONFIG_IMPORT_UNSUPPORTED_REASON,
        manualTodos,
        todoCommentEdits,
      });
      continue;
    }

    edits.push({
      start: statement.getStart(options.sourceFile),
      end: statement.getEnd(),
      text: replacement,
    });
    rewrittenKinds.push("client-config");
  }

  return {
    edits,
    rewrittenKinds,
    manualTodos,
    todoCommentEdits,
  };
}

function buildClientConfigCompatImport(statement: ts.ImportDeclaration, compatImportPath: string): string | undefined {
  const compatSymbol = specForKind("client-config").compatSymbol;
  const importClause = statement.importClause;
  if (!importClause) {
    return undefined;
  }

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier(compatSymbol, importClause.name.text));
  }

  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier(compatSymbol, namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    const allowedExtras = ["resetClientConfig", "getClientConfigHonuaInterceptors"];
    if (!collectMatchingNamedImportSpecifiers(namedBindings, compatSymbol, { allowedExtras, specifiers })) {
      return undefined;
    }
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    uniqueSpecifiers.push(compatSymbol);
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

function buildReactiveUtilsCompatImport(statement: ts.ImportDeclaration, compatImportPath: string): string | undefined {
  const importClause = statement.importClause;
  if (!importClause) {
    return `import { reactiveUtils } from "${compatImportPath}";`;
  }

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier("reactiveUtils", importClause.name.text));
  }

  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier("reactiveUtils", namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    const allowedExtras = ["watch", "when", "whenOnce"];
    if (!collectMatchingNamedImportSpecifiers(namedBindings, "reactiveUtils", { allowedExtras, specifiers })) {
      return undefined;
    }
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    uniqueSpecifiers.push("reactiveUtils");
  }

  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}
