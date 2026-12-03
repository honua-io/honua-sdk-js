import ts from "typescript";
import { canonicalClientModulePath } from "../module-specifiers.js";
import { pushImportManualTodo, renderImportSpecifier } from "./emitter.js";
import { specForKind, specForModulePath } from "./specs.js";
import {
  ARCGIS_REST_LOCATOR_MODULE,
  CLIENT_CONFIG_IMPORT_UNSUPPORTED_REASON,
  CLIENT_REQUEST_IMPORT_UNSUPPORTED_REASON,
  type CodemodConstructorKind,
  type CodemodTarget,
  GEOMETRY_ENGINE_IMPORT_UNSUPPORTED_REASON,
  HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON,
  IDENTITY_MANAGER_IMPORT_UNSUPPORTED_REASON,
  LOCATOR_REST_COMPAT_SYMBOLS,
  LOCATOR_REST_IMPORT_UNSUPPORTED_REASON,
  LOCATOR_REST_PROVIDER_REASON,
  type MigrationTodo,
  REACTIVE_UTILS_IMPORT_UNSUPPORTED_REASON,
  type TextEdit,
} from "./types.js";

export * from "./imports-loader-and-geometry.js";

export interface ImportRewritePassOptions {
  source: string;
  sourceFile: ts.SourceFile;
  file: string;
  compatImportPath: string;
  annotateTodos: boolean;
  target: CodemodTarget;
}

export interface ImportRewritePassResult {
  edits: TextEdit[];
  rewrittenKinds: CodemodConstructorKind[];
  manualTodos: MigrationTodo[];
  todoCommentEdits: TextEdit[];
}

interface ModuleImportRewriteRule {
  readonly kind: CodemodConstructorKind;
  readonly unsupportedReason: string;
  readonly requireImportClause?: boolean;
  readonly matchesModule: (modulePath: string) => boolean;
  readonly buildReplacement: (statement: ts.ImportDeclaration, compatImportPath: string) => string | undefined;
  readonly postRewriteTodoReason?: string;
}

function runModuleImportRewrite(
  options: ImportRewritePassOptions,
  rule: ModuleImportRewriteRule,
): ImportRewritePassResult {
  const result: ImportRewritePassResult = { edits: [], rewrittenKinds: [], manualTodos: [], todoCommentEdits: [] };
  for (const statement of options.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (rule.requireImportClause && !statement.importClause) continue;
    if (!rule.matchesModule(statement.moduleSpecifier.text)) continue;
    rewriteModuleImportStatement({ options, rule }, statement, result);
  }
  return result;
}

function rewriteModuleImportStatement(
  pass: { readonly options: ImportRewritePassOptions; readonly rule: ModuleImportRewriteRule },
  statement: ts.ImportDeclaration,
  result: ImportRewritePassResult,
): void {
  const { options, rule } = pass;
  const recordTodo = (reason: string) =>
    pushImportManualTodo(options, statement, {
      kind: rule.kind,
      reason,
      manualTodos: result.manualTodos,
      todoCommentEdits: result.todoCommentEdits,
    });
  if (options.target === "honua-maplibre") {
    recordTodo(HONUA_MAPLIBRE_UNSUPPORTED_IMPORT_REASON);
    return;
  }
  const replacement = rule.buildReplacement(statement, options.compatImportPath);
  if (!replacement) {
    recordTodo(rule.unsupportedReason);
    return;
  }
  result.edits.push({ start: statement.getStart(options.sourceFile), end: statement.getEnd(), text: replacement });
  result.rewrittenKinds.push(rule.kind);
  if (rule.postRewriteTodoReason) recordTodo(rule.postRewriteTodoReason);
}

export function rewriteReactiveUtilsImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "reactive-utils",
    unsupportedReason: REACTIVE_UTILS_IMPORT_UNSUPPORTED_REASON,
    matchesModule: (modulePath) => specForModulePath(modulePath)?.kind === "reactive-utils",
    buildReplacement: (statement, compatImportPath) =>
      statement.importClause
        ? buildModuleNamespaceCompatImport(statement, compatImportPath, {
            compatSymbol: "reactiveUtils",
            allowedExtras: ["watch", "when", "whenOnce"],
            fallbackToSymbolWhenEmpty: true,
          })
        : `import { reactiveUtils } from "${compatImportPath}";`,
  });
}

export function rewriteGeometryEngineImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "geometry-engine",
    unsupportedReason: GEOMETRY_ENGINE_IMPORT_UNSUPPORTED_REASON,
    matchesModule: (modulePath) => specForModulePath(modulePath)?.kind === "geometry-engine",
    buildReplacement: (statement, compatImportPath) => {
      const moduleText = (statement.moduleSpecifier as ts.StringLiteral).text;
      const isAsync = /geometryEngineAsync(\.js)?$/.test(moduleText);
      return buildModuleNamespaceCompatImport(statement, compatImportPath, {
        compatSymbol: isAsync ? "geometryEngineAsyncCompat" : "geometryEngineCompat",
        allowedExtras: [],
        fallbackToSymbolWhenEmpty: false,
      });
    },
  });
}

export function rewriteLocatorRestImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "locator",
    unsupportedReason: LOCATOR_REST_IMPORT_UNSUPPORTED_REASON,
    postRewriteTodoReason: LOCATOR_REST_PROVIDER_REASON,
    matchesModule: (modulePath) => canonicalClientModulePath(modulePath) === ARCGIS_REST_LOCATOR_MODULE,
    buildReplacement: buildLocatorRestCompatImport,
  });
}

export function rewriteEsriRequestImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "client-request",
    unsupportedReason: CLIENT_REQUEST_IMPORT_UNSUPPORTED_REASON,
    requireImportClause: true,
    matchesModule: (modulePath) => specForModulePath(modulePath)?.kind === "client-request",
    buildReplacement: (statement, compatImportPath) =>
      buildModuleNamespaceCompatImport(statement, compatImportPath, {
        compatSymbol: specForKind("client-request").compatSymbol,
        allowedExtras: [],
        fallbackToSymbolWhenEmpty: true,
      }),
  });
}

export function rewriteIdentityManagerImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "identity-manager",
    unsupportedReason: IDENTITY_MANAGER_IMPORT_UNSUPPORTED_REASON,
    requireImportClause: true,
    matchesModule: (modulePath) => specForModulePath(modulePath)?.kind === "identity-manager",
    buildReplacement: (statement, compatImportPath) =>
      buildModuleNamespaceCompatImport(statement, compatImportPath, {
        compatSymbol: "identityManager",
        allowedExtras: [],
        fallbackToSymbolWhenEmpty: true,
      }),
  });
}

export function rewriteEsriConfigImports(options: ImportRewritePassOptions): ImportRewritePassResult {
  return runModuleImportRewrite(options, {
    kind: "client-config",
    unsupportedReason: CLIENT_CONFIG_IMPORT_UNSUPPORTED_REASON,
    requireImportClause: true,
    matchesModule: (modulePath) => specForModulePath(modulePath)?.kind === "client-config",
    buildReplacement: (statement, compatImportPath) =>
      buildModuleNamespaceCompatImport(statement, compatImportPath, {
        compatSymbol: specForKind("client-config").compatSymbol,
        allowedExtras: ["resetClientConfig", "getClientConfigHonuaInterceptors"],
        fallbackToSymbolWhenEmpty: true,
      }),
  });
}

function buildLocatorRestCompatImport(statement: ts.ImportDeclaration, compatImportPath: string): string | undefined {
  const importClause = statement.importClause;
  if (!importClause || importClause.name) return undefined;
  const namedBindings = importClause.namedBindings;
  if (!namedBindings || !ts.isNamedImports(namedBindings)) return undefined;

  const specifiers: string[] = [];
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const compatSymbol = LOCATOR_REST_COMPAT_SYMBOLS[importedName];
    if (!compatSymbol) return undefined;
    specifiers.push(renderImportSpecifier(compatSymbol, element.name.text));
  }
  const uniqueSpecifiers = Array.from(new Set(specifiers));
  return uniqueSpecifiers.length > 0
    ? `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`
    : undefined;
}

function buildModuleNamespaceCompatImport(
  statement: ts.ImportDeclaration,
  compatImportPath: string,
  config: {
    readonly compatSymbol: string;
    readonly allowedExtras: readonly string[];
    readonly fallbackToSymbolWhenEmpty: boolean;
  },
): string | undefined {
  const importClause = statement.importClause;
  if (!importClause) return undefined;

  const specifiers: string[] = [];
  if (importClause.name) {
    specifiers.push(renderImportSpecifier(config.compatSymbol, importClause.name.text));
  }
  const namedBindings = importClause.namedBindings;
  if (namedBindings && ts.isNamespaceImport(namedBindings)) {
    specifiers.push(renderImportSpecifier(config.compatSymbol, namedBindings.name.text));
  } else if (namedBindings && ts.isNamedImports(namedBindings)) {
    const named = extractMatchingNamedImportSpecifiers(namedBindings, config.compatSymbol, config.allowedExtras);
    if (!named) return undefined;
    specifiers.push(...named);
  }

  const uniqueSpecifiers = Array.from(new Set(specifiers));
  if (uniqueSpecifiers.length === 0) {
    if (!config.fallbackToSymbolWhenEmpty) return undefined;
    uniqueSpecifiers.push(config.compatSymbol);
  }
  return `import { ${uniqueSpecifiers.join(", ")} } from "${compatImportPath}";`;
}

function extractMatchingNamedImportSpecifiers(
  namedBindings: ts.NamedImports,
  compatSymbol: string,
  allowedExtras: readonly string[],
): string[] | undefined {
  const specifiers: string[] = [];
  for (const element of namedBindings.elements) {
    const importedName = element.propertyName?.text ?? element.name.text;
    const localName = element.name.text;
    if (importedName === "default" || importedName === compatSymbol) {
      specifiers.push(renderImportSpecifier(compatSymbol, localName));
      continue;
    }
    if (allowedExtras.includes(importedName)) {
      specifiers.push(renderImportSpecifier(importedName, localName));
      continue;
    }
    return undefined;
  }
  return specifiers;
}
