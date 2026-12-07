import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { splitPackageDiscoverabilityErrors } from "./package-discoverability.mjs";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BOUNDARIES_MANIFEST_PATH = "config/workspace-package-boundaries.v1.json";
export const BOUNDARIES_SCHEMA_PATH = "config/workspace-package-boundaries.schema.json";

const WORKSPACE_EXTRACTION_STATES = new Set(["workspace-boundary", "extracted-package"]);

function normalizePosix(value) {
  return String(value).replaceAll("\\", "/");
}

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

export async function validateWorkspaceBoundariesSchema(manifest, schema) {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const Ajv2020 = require("ajv/dist/2020").default;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (validate(manifest)) return [];
  return (validate.errors ?? []).map((error) => `manifest${error.instancePath} ${error.message}`);
}

export function detectDependencyCycles(packages) {
  const byName = new Map(packages.map((pkg) => [pkg.npmName, pkg.allowedWorkspaceDependencies ?? []]));
  const state = new Map();
  const stack = [];
  const cycles = [];

  const visit = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const neighbor of byName.get(node) ?? []) {
      if (!byName.has(neighbor)) continue;
      const neighborState = state.get(neighbor) ?? 0;
      if (neighborState === 1) cycles.push([...stack.slice(stack.indexOf(neighbor)), neighbor]);
      else if (neighborState === 0) visit(neighbor);
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const pkg of packages) {
    if ((state.get(pkg.npmName) ?? 0) === 0) visit(pkg.npmName);
  }
  return cycles;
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

function walkSourceFiles(directory, collected) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walkSourceFiles(fullPath, collected);
    else if (/\.(?:ts|tsx)$/u.test(entry.name) && !entry.name.endsWith(".d.ts")) collected.push(fullPath);
  }
}

export function collectSrcImportGraph(root = PROJECT_ROOT) {
  const srcRoot = path.join(root, "src");
  const topEntries = fs
    .readdirSync(srcRoot, { withFileTypes: true })
    .map((entry) => entry.name)
    .sort();
  const topEntrySet = new Set(topEntries);

  const sourceFiles = [];
  walkSourceFiles(srcRoot, sourceFiles);
  sourceFiles.sort();

  const edges = [];
  for (const absoluteFile of sourceFiles) {
    const fromFile = normalizePosix(path.relative(srcRoot, absoluteFile));
    const fromTop = srcTopLevelEntry(fromFile, topEntrySet);
    const sourceText = fs.readFileSync(absoluteFile, "utf8");
    for (const { specifier, kind } of extractRelativeSpecifiers(fromFile, sourceText)) {
      const resolved = normalizePosix(path.relative(srcRoot, path.resolve(path.dirname(absoluteFile), specifier)));
      if (resolved.startsWith("..") || path.isAbsolute(resolved)) continue;
      edges.push({ fromFile, fromTop, toModule: resolved, toTop: srcTopLevelEntry(resolved, topEntrySet), kind });
    }
  }
  return { topEntries, sourceFileCount: sourceFiles.length, edges };
}

function violationKey(entry) {
  return `${entry.fromPackage}|${entry.toPackage}|${entry.fromFile}|${entry.toModule}|${entry.kind}`;
}

function validatePackageRegistry(packages, errors) {
  const byName = new Map();
  const seenIds = new Set();
  for (const pkg of packages) {
    if (seenIds.has(pkg.id)) errors.push(`duplicate package id "${pkg.id}"`);
    seenIds.add(pkg.id);
    if (byName.has(pkg.npmName)) errors.push(`duplicate package npmName "${pkg.npmName}"`);
    byName.set(pkg.npmName, pkg);
  }
  for (const pkg of packages) {
    for (const dependency of pkg.allowedWorkspaceDependencies ?? []) {
      if (dependency === pkg.npmName) errors.push(`${pkg.npmName} cannot list itself in allowedWorkspaceDependencies`);
      else if (!byName.has(dependency)) errors.push(`${pkg.npmName} lists undeclared workspace dependency "${dependency}"`);
    }
  }
  for (const cycle of detectDependencyCycles(packages)) {
    errors.push(`declared allowedWorkspaceDependencies contain a cycle: ${cycle.join(" -> ")}`);
  }
  return byName;
}

function validateSrcOwnership(packages, srcGraph, errors) {
  const ownerBySrcRoot = new Map();
  for (const pkg of packages) {
    for (const srcRootEntry of pkg.ownedSrcRoots ?? []) {
      const existing = ownerBySrcRoot.get(srcRootEntry);
      if (existing) errors.push(`src/${srcRootEntry} is claimed by both ${existing} and ${pkg.npmName}`);
      else ownerBySrcRoot.set(srcRootEntry, pkg.npmName);
    }
  }
  const actualTopSet = new Set(srcGraph.topEntries);
  for (const actualEntry of srcGraph.topEntries) {
    if (!ownerBySrcRoot.has(actualEntry)) {
      errors.push(`src/${actualEntry} has no owning package in ${BOUNDARIES_MANIFEST_PATH}`);
    }
  }
  for (const [declaredEntry, owner] of ownerBySrcRoot) {
    if (!actualTopSet.has(declaredEntry)) errors.push(`${owner} claims src/${declaredEntry}, which does not exist on disk`);
  }
  return ownerBySrcRoot;
}

function validateExternalManifestCoherence(context, errors) {
  const { byName, ownerBySrcRoot, rootPackageJson, releaseArtifacts, publicSurface } = context;
  for (const artifact of releaseArtifacts?.included ?? []) {
    const declared = byName.get(artifact.npmName);
    if (!declared) {
      errors.push(`release-artifacts.v1.json includes "${artifact.npmName}", which is missing from ${BOUNDARIES_MANIFEST_PATH}`);
      continue;
    }
    if (artifact.source?.kind === "split-package" && declared.splitPackageDirectory !== artifact.source.splitPackageDirectory) {
      errors.push(
        `${artifact.npmName} declares splitPackageDirectory "${declared.splitPackageDirectory ?? "<missing>"}" ` +
          `but release-artifacts.v1.json declares "${artifact.source.splitPackageDirectory}"`,
      );
    }
  }
  const umbrella = rootPackageJson ? byName.get("@honua/sdk-js") : undefined;
  if (umbrella) {
    const expected = sortedUnique(Object.keys(rootPackageJson.exports ?? {}));
    const declared = sortedUnique(umbrella.publicEntrypoints ?? []);
    if (expected.join("|") !== declared.join("|")) {
      errors.push(
        `@honua/sdk-js publicEntrypoints drifted from root package.json exports: expected [${expected.join(", ")}], declared [${declared.join(", ")}]`,
      );
    }
  }
  const appPlatform = publicSurface ? byName.get("@honua/app-platform") : undefined;
  if (!appPlatform) return;
  const declared = new Set(appPlatform.publicEntrypoints ?? []);
  for (const subpath of publicSurface.appPlatformSubpaths ?? []) {
    if (!declared.has(subpath)) errors.push(`@honua/app-platform publicEntrypoints is missing appPlatformSubpath "${subpath}"`);
    const rootDir = subpath.replace(/^\.\//u, "").split("/")[0];
    if (ownerBySrcRoot.get(rootDir) !== "@honua/app-platform") {
      errors.push(`src/${rootDir} backs appPlatformSubpath "${subpath}" and must be owned by @honua/app-platform`);
    }
  }
}

function validateImportGraph(context, errors) {
  const { byName, ownerBySrcRoot, srcGraph, knownViolations } = context;
  const knownByKey = new Map();
  for (const violation of knownViolations) {
    const key = violationKey(violation);
    if (knownByKey.has(key)) {
      errors.push(`duplicate knownViolation entry for ${violation.fromFile} -> ${violation.toModule} (${violation.kind})`);
    }
    knownByKey.set(key, violation);
  }

  const matchedKnown = new Set();
  const seenCrossEdges = new Set();
  for (const edge of srcGraph.edges) {
    const fromPackage = ownerBySrcRoot.get(edge.fromTop);
    const toPackage = ownerBySrcRoot.get(edge.toTop);
    if (!fromPackage || !toPackage || fromPackage === toPackage) continue;
    const key = `${fromPackage}|${toPackage}|${edge.fromFile}|${edge.toModule}|${edge.kind}`;
    if (seenCrossEdges.has(key)) continue;
    seenCrossEdges.add(key);

    const allowed = new Set(byName.get(fromPackage)?.allowedWorkspaceDependencies ?? []);
    if (allowed.has(toPackage)) continue;
    if (knownByKey.has(key)) {
      matchedKnown.add(key);
      continue;
    }
    errors.push(
      `disallowed cross-package ${edge.kind} import: ${fromPackage} (${edge.fromFile}) -> ` +
        `${toPackage} (${edge.toModule}). Allowed workspace dependencies for ${fromPackage}: ` +
        `[${[...allowed].sort().join(", ") || "none"}]`,
    );
  }

  for (const [key, violation] of knownByKey) {
    if (!matchedKnown.has(key)) {
      errors.push(
        `stale knownViolation entry: ${violation.fromPackage} (${violation.fromFile}) -> ` +
          `${violation.toPackage} (${violation.toModule}) [${violation.kind}] no longer exists; remove it from ${BOUNDARIES_MANIFEST_PATH}`,
      );
    }
  }
  return seenCrossEdges.size;
}

function validateSingleWorkspacePackage(pkg, context, errors) {
  const { declaredWorkspaces, workspacePackagesOnDisk, rootPackageJson } = context;
  if (!declaredWorkspaces.has(pkg.workspaceDirectory)) {
    errors.push(
      `${pkg.npmName} is in extractionState "${pkg.extractionState}" but root package.json "workspaces" does not include "${pkg.workspaceDirectory}"`,
    );
  }
  const disk = workspacePackagesOnDisk[pkg.workspaceDirectory];
  if (!disk?.packageJson) {
    errors.push(`${pkg.npmName} is missing authored package manifest at ${pkg.workspaceDirectory}/package.json`);
    return;
  }
  if (!disk.hasTsconfig) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/tsconfig.json`);
  if (!disk.hasReadme) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/README.md`);
  if (!disk.hasLicense) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/LICENSE`);

  const authored = disk.packageJson;
  const manifestLabel = `${pkg.workspaceDirectory}/package.json`;
  if (authored.name !== pkg.npmName) {
    errors.push(`${manifestLabel} declares name "${authored.name ?? "<missing>"}" instead of "${pkg.npmName}"`);
  }
  if (pkg.extractionState === "workspace-boundary" && authored.private !== true) {
    errors.push(`${manifestLabel} must set "private": true while extractionState is "workspace-boundary"`);
  }
  if (pkg.extractionState === "extracted-package" && rootPackageJson && authored.version !== rootPackageJson.version) {
    errors.push(`${manifestLabel} version "${authored.version ?? "<missing>"}" drifted from root package.json version "${rootPackageJson.version}"`);
  }
  if (authored.type !== "module") errors.push(`${manifestLabel} must set "type": "module"`);
  if (authored.engines?.node !== ">=22.12.0") {
    errors.push(`${manifestLabel} engines.node must be ">=22.12.0" (got "${authored.engines?.node ?? "<missing>"}")`);
  }
  if (rootPackageJson && authored.license !== rootPackageJson.license) {
    errors.push(`${manifestLabel} license "${authored.license ?? "<missing>"}" must match root license "${rootPackageJson.license}"`);
  }
  for (const discoverabilityError of splitPackageDiscoverabilityErrors(authored, pkg.npmName)) {
    errors.push(`${manifestLabel} discoverability: ${discoverabilityError}`);
  }
  validateWorkspaceDependencies(pkg, authored, rootPackageJson, errors);
}

function validateWorkspaceDependencies(pkg, authored, rootPackageJson, errors) {
  if (!rootPackageJson) return;
  const manifestLabel = `${pkg.workspaceDirectory}/package.json`;
  for (const [depName, depRange] of Object.entries(authored.dependencies ?? {})) {
    const rootRange = rootPackageJson.dependencies?.[depName] ?? rootPackageJson.devDependencies?.[depName];
    if (rootRange !== depRange) {
      errors.push(`${manifestLabel} dependency "${depName}": "${depRange}" drifted from root manifest "${rootRange ?? "<missing>"}"`);
    }
  }
  if (
    pkg.extractionState === "extracted-package" &&
    authored.peerDependencies?.["@honua/sdk"] !== undefined &&
    authored.peerDependencies["@honua/sdk"] !== rootPackageJson.version
  ) {
    errors.push(`${manifestLabel} peerDependencies["@honua/sdk"] must match root version "${rootPackageJson.version}"`);
  }
}

export function evaluateWorkspaceBoundaries({
  manifest,
  srcGraph,
  rootPackageJson,
  releaseArtifacts,
  publicSurface,
  workspacePackagesOnDisk = {},
}) {
  const errors = [];
  const packages = manifest?.packages ?? [];
  const knownViolations = manifest?.knownViolations ?? [];

  const byName = validatePackageRegistry(packages, errors);
  const ownerBySrcRoot = validateSrcOwnership(packages, srcGraph, errors);
  validateExternalManifestCoherence({ byName, ownerBySrcRoot, rootPackageJson, releaseArtifacts, publicSurface }, errors);
  const crossPackageEdgeCount = validateImportGraph({ byName, ownerBySrcRoot, srcGraph, knownViolations }, errors);

  const declaredWorkspaces = new Set(Array.isArray(rootPackageJson?.workspaces) ? rootPackageJson.workspaces : []);
  const workspaceContext = { declaredWorkspaces, workspacePackagesOnDisk, rootPackageJson };
  let workspaceBoundaryCount = 0;
  for (const pkg of packages) {
    if (!WORKSPACE_EXTRACTION_STATES.has(pkg.extractionState)) continue;
    workspaceBoundaryCount += 1;
    validateSingleWorkspacePackage(pkg, workspaceContext, errors);
  }

  return {
    errors,
    summary: {
      packageCount: packages.length,
      ownedSrcRootCount: ownerBySrcRoot.size,
      sourceFileCount: srcGraph.sourceFileCount,
      crossPackageEdgeCount,
      knownViolationCount: knownViolations.length,
      workspaceBoundaryCount,
    },
  };
}

export function collectWorkspaceBoundaryInputs(root = PROJECT_ROOT) {
  const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
  const manifest = readJson(BOUNDARIES_MANIFEST_PATH);
  const workspacePackagesOnDisk = {};
  for (const pkg of manifest.packages ?? []) {
    if (!WORKSPACE_EXTRACTION_STATES.has(pkg.extractionState)) continue;
    const directory = path.join(root, pkg.workspaceDirectory);
    const manifestFile = path.join(directory, "package.json");
    workspacePackagesOnDisk[pkg.workspaceDirectory] = {
      packageJson: fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : null,
      hasTsconfig: fs.existsSync(path.join(directory, "tsconfig.json")),
      hasReadme: fs.existsSync(path.join(directory, "README.md")),
      hasLicense: fs.existsSync(path.join(directory, "LICENSE")),
    };
  }
  return {
    manifest,
    schema: readJson(BOUNDARIES_SCHEMA_PATH),
    srcGraph: collectSrcImportGraph(root),
    rootPackageJson: readJson("package.json"),
    releaseArtifacts: readJson("config/release-artifacts.v1.json"),
    publicSurface: readJson("config/public-surface.json"),
    workspacePackagesOnDisk,
  };
}
