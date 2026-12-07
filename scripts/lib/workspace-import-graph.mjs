import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

function normalizePosix(value) {
  return String(value).replaceAll("\\", "/");
}

function isTypeOnlyImport(clause) {
  if (clause?.isTypeOnly) return true;
  if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings) || clause.name) return false;
  const elements = clause.namedBindings.elements;
  return elements.length > 0 && elements.every((element) => element.isTypeOnly);
}

function isTypeOnlyExport(node) {
  if (node.isTypeOnly) return true;
  if (!node.exportClause || !ts.isNamedExports(node.exportClause)) return false;
  const elements = node.exportClause.elements;
  return elements.length > 0 && elements.every((element) => element.isTypeOnly);
}

function isDynamicStringImport(node) {
  return (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0])
  );
}

export function extractRelativeSpecifiers(filePath, sourceText) {
  const scriptKind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const results = [];
  const push = (specifier, kind) => {
    if (specifier.startsWith("./") || specifier.startsWith("../")) results.push({ specifier, kind });
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, isTypeOnlyImport(node.importClause) ? "type" : "value");
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, isTypeOnlyExport(node) ? "type" : "value");
    } else if (isDynamicStringImport(node)) {
      push(node.arguments[0].text, "value");
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return results;
}

export function srcTopLevelEntry(srcRelativePath, knownTopLevelEntries) {
  const normalized = normalizePosix(srcRelativePath);
  const firstSegment = normalized.split("/")[0];
  if (normalized.includes("/") || knownTopLevelEntries?.has(firstSegment)) return firstSegment;
  const asTs = firstSegment.replace(/\.(?:js|mjs|cjs)$/u, ".ts");
  if (knownTopLevelEntries?.has(asTs)) return asTs;
  const asTsx = firstSegment.replace(/\.(?:js|mjs|cjs)$/u, ".tsx");
  return knownTopLevelEntries?.has(asTsx) ? asTsx : asTs;
}

function listSourceFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(fullPath));
    } else if (/\.(?:ts|tsx)$/u.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectFileEdges(srcRoot, absoluteFile, topEntrySet) {
  const fromFile = normalizePosix(path.relative(srcRoot, absoluteFile));
  const fromTop = srcTopLevelEntry(fromFile, topEntrySet);
  const sourceText = fs.readFileSync(absoluteFile, "utf8");
  const edges = [];
  for (const { specifier, kind } of extractRelativeSpecifiers(fromFile, sourceText)) {
    const resolved = normalizePosix(path.relative(srcRoot, path.resolve(path.dirname(absoluteFile), specifier)));
    if (resolved.startsWith("..") || path.isAbsolute(resolved)) continue;
    edges.push({ fromFile, fromTop, toModule: resolved, toTop: srcTopLevelEntry(resolved, topEntrySet), kind });
  }
  return edges;
}

export function collectSrcImportGraph(root) {
  const srcRoot = path.join(root, "src");
  const topEntries = fs
    .readdirSync(srcRoot, { withFileTypes: true })
    .map((entry) => entry.name)
    .sort();
  const topEntrySet = new Set(topEntries);
  const sourceFiles = listSourceFiles(srcRoot).sort();
  const edges = sourceFiles.flatMap((file) => collectFileEdges(srcRoot, file, topEntrySet));
  return { topEntries, sourceFileCount: sourceFiles.length, edges };
}
