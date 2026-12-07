import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { splitPackageDiscoverabilityErrors } from "./package-discoverability.mjs";
import { collectSrcImportGraph, extractRelativeSpecifiers, srcTopLevelEntry } from "./workspace-import-graph.mjs";

export { collectSrcImportGraph, extractRelativeSpecifiers, srcTopLevelEntry };

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BOUNDARIES_MANIFEST_PATH = "config/workspace-package-boundaries.v1.json";
export const BOUNDARIES_SCHEMA_PATH = "config/workspace-package-boundaries.schema.json";

const STATE_WORKSPACE_BOUNDARY = "workspace-boundary";
const STATE_EXTRACTED_PACKAGE = "extracted-package";
const WORKSPACE_EXTRACTION_STATES = new Set([STATE_WORKSPACE_BOUNDARY, STATE_EXTRACTED_PACKAGE]);
const PUBLISHED_NODE_ENGINE = ">=22.12.0";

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

function violationKey(entry) {
  return `${entry.fromPackage}|${entry.toPackage}|${entry.fromFile}|${entry.toModule}|${entry.kind}`;
}

function validateAllowedDependencies(pkg, byName) {
  const errors = [];
  for (const dependency of pkg.allowedWorkspaceDependencies ?? []) {
    if (dependency === pkg.npmName) {
      errors.push(`${pkg.npmName} cannot list itself in allowedWorkspaceDependencies`);
    } else if (!byName.has(dependency)) {
      errors.push(`${pkg.npmName} lists undeclared workspace dependency "${dependency}"`);
    }
  }
  return errors;
}

function validatePackageRegistry(packages) {
  const errors = [];
  const byName = new Map();
  const seenIds = new Set();
  for (const pkg of packages) {
    if (seenIds.has(pkg.id)) errors.push(`duplicate package id "${pkg.id}"`);
    seenIds.add(pkg.id);
    if (byName.has(pkg.npmName)) errors.push(`duplicate package npmName "${pkg.npmName}"`);
    byName.set(pkg.npmName, pkg);
  }
  for (const pkg of packages) errors.push(...validateAllowedDependencies(pkg, byName));
  for (const cycle of detectDependencyCycles(packages)) {
    errors.push(`declared allowedWorkspaceDependencies contain a cycle: ${cycle.join(" -> ")}`);
  }
  return { byName, errors };
}

function assignOwnedRoots(packages) {
  const ownerBySrcRoot = new Map();
  const errors = [];
  const entries = packages.flatMap((pkg) =>
    (pkg.ownedSrcRoots ?? []).map((srcRootEntry) => ({ pkgName: pkg.npmName, srcRootEntry })),
  );
  for (const { pkgName, srcRootEntry } of entries) {
    const existing = ownerBySrcRoot.get(srcRootEntry);
    if (existing) errors.push(`src/${srcRootEntry} is claimed by both ${existing} and ${pkgName}`);
    else ownerBySrcRoot.set(srcRootEntry, pkgName);
  }
  return { ownerBySrcRoot, errors };
}

function validateSrcOwnership(packages, srcGraph) {
  const { ownerBySrcRoot, errors } = assignOwnedRoots(packages);
  const actualTopSet = new Set(srcGraph.topEntries);
  for (const actualEntry of srcGraph.topEntries) {
    if (!ownerBySrcRoot.has(actualEntry)) {
      errors.push(`src/${actualEntry} has no owning package in ${BOUNDARIES_MANIFEST_PATH}`);
    }
  }
  for (const [declaredEntry, owner] of ownerBySrcRoot) {
    if (!actualTopSet.has(declaredEntry)) errors.push(`${owner} claims src/${declaredEntry}, which does not exist on disk`);
  }
  return { ownerBySrcRoot, errors };
}

function validateReleaseArtifactCoherence(byName, releaseArtifacts) {
  const errors = [];
  for (const artifact of releaseArtifacts?.included ?? []) {
    const declared = byName.get(artifact.npmName);
    if (!declared) {
      errors.push(`release-artifacts.v1.json includes "${artifact.npmName}", which is missing from ${BOUNDARIES_MANIFEST_PATH}`);
      continue;
    }
    if (artifact.source?.kind !== "split-package") continue;
    if (declared.splitPackageDirectory !== artifact.source.splitPackageDirectory) {
      errors.push(
        `${artifact.npmName} declares splitPackageDirectory "${declared.splitPackageDirectory ?? "<missing>"}" ` +
          `but release-artifacts.v1.json declares "${artifact.source.splitPackageDirectory}"`,
      );
    }
  }
  return errors;
}

function validateUmbrellaEntrypoints(byName, rootPackageJson) {
  const umbrella = rootPackageJson ? byName.get("@honua/sdk-js") : undefined;
  if (!umbrella) return [];
  const expected = sortedUnique(Object.keys(rootPackageJson.exports ?? {}));
  const declared = sortedUnique(umbrella.publicEntrypoints ?? []);
  if (expected.join("|") === declared.join("|")) return [];
  return [
    `@honua/sdk-js publicEntrypoints drifted from root package.json exports: expected [${expected.join(", ")}], declared [${declared.join(", ")}]`,
  ];
}

function validateAppPlatformSubpaths(byName, ownerBySrcRoot, publicSurface) {
  const appPlatform = publicSurface ? byName.get("@honua/app-platform") : undefined;
  if (!appPlatform) return [];
  const errors = [];
  const declared = new Set(appPlatform.publicEntrypoints ?? []);
  for (const subpath of publicSurface.appPlatformSubpaths ?? []) {
    if (!declared.has(subpath)) errors.push(`@honua/app-platform publicEntrypoints is missing appPlatformSubpath "${subpath}"`);
    const rootDir = subpath.replace(/^\.\//u, "").split("/")[0];
    if (ownerBySrcRoot.get(rootDir) !== "@honua/app-platform") {
      errors.push(`src/${rootDir} backs appPlatformSubpath "${subpath}" and must be owned by @honua/app-platform`);
    }
  }
  return errors;
}

function indexKnownViolations(knownViolations) {
  const knownByKey = new Map();
  const errors = [];
  for (const violation of knownViolations) {
    const key = violationKey(violation);
    if (knownByKey.has(key)) {
      errors.push(`duplicate knownViolation entry for ${violation.fromFile} -> ${violation.toModule} (${violation.kind})`);
    }
    knownByKey.set(key, violation);
  }
  return { knownByKey, errors };
}

function formatDisallowedImport({ fromPackage, toPackage, edge, allowed }) {
  return (
    `disallowed cross-package ${edge.kind} import: ${fromPackage} (${edge.fromFile}) -> ` +
    `${toPackage} (${edge.toModule}). Allowed workspace dependencies for ${fromPackage}: ` +
    `[${[...allowed].sort().join(", ") || "none"}]`
  );
}

function findStaleViolations(knownByKey, matchedKnown) {
  const errors = [];
  for (const [key, violation] of knownByKey) {
    if (!matchedKnown.has(key)) {
      errors.push(
        `stale knownViolation entry: ${violation.fromPackage} (${violation.fromFile}) -> ` +
          `${violation.toPackage} (${violation.toModule}) [${violation.kind}] no longer exists; remove it from ${BOUNDARIES_MANIFEST_PATH}`,
      );
    }
  }
  return errors;
}

function validateImportGraph(context) {
  const { byName, ownerBySrcRoot, srcGraph, knownViolations } = context;
  const { knownByKey, errors } = indexKnownViolations(knownViolations);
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
    if (knownByKey.has(key)) matchedKnown.add(key);
    else errors.push(formatDisallowedImport({ fromPackage, toPackage, edge, allowed }));
  }

  return {
    crossPackageEdgeCount: seenCrossEdges.size,
    errors: [...errors, ...findStaleViolations(knownByKey, matchedKnown)],
  };
}

function validateWorkspaceFiles(pkg, disk) {
  const errors = [];
  if (!disk.hasTsconfig) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/tsconfig.json`);
  if (!disk.hasReadme) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/README.md`);
  if (!disk.hasLicense) errors.push(`${pkg.npmName} is missing ${pkg.workspaceDirectory}/LICENSE`);
  return errors;
}

function validateWorkspaceIdentity({ pkg, authored, rootPackageJson }) {
  const errors = [];
  const label = `${pkg.workspaceDirectory}/package.json`;
  if (authored.name !== pkg.npmName) {
    errors.push(`${label} declares name "${authored.name ?? "<missing>"}" instead of "${pkg.npmName}"`);
  }
  if (pkg.extractionState === STATE_WORKSPACE_BOUNDARY && authored.private !== true) {
    errors.push(`${label} must set "private": true while extractionState is "${STATE_WORKSPACE_BOUNDARY}"`);
  }
  if (pkg.extractionState === STATE_EXTRACTED_PACKAGE && rootPackageJson && authored.version !== rootPackageJson.version) {
    errors.push(`${label} version "${authored.version ?? "<missing>"}" drifted from root package.json version "${rootPackageJson.version}"`);
  }
  return errors;
}

function validateWorkspaceRuntimeMeta({ pkg, authored, rootPackageJson }) {
  const errors = [];
  const label = `${pkg.workspaceDirectory}/package.json`;
  if (authored.type !== "module") errors.push(`${label} must set "type": "module"`);
  if (authored.engines?.node !== PUBLISHED_NODE_ENGINE) {
    errors.push(`${label} engines.node must be "${PUBLISHED_NODE_ENGINE}" (got "${authored.engines?.node ?? "<missing>"}")`);
  }
  if (rootPackageJson && authored.license !== rootPackageJson.license) {
    errors.push(`${label} license "${authored.license ?? "<missing>"}" must match root license "${rootPackageJson.license}"`);
  }
  for (const discoverabilityError of splitPackageDiscoverabilityErrors(authored, pkg.npmName)) {
    errors.push(`${label} discoverability: ${discoverabilityError}`);
  }
  return errors;
}

function checkDependencyPin(label, [depName, depRange], rootPackageJson) {
  const rootRange = rootPackageJson.dependencies?.[depName] ?? rootPackageJson.devDependencies?.[depName];
  if (rootRange === depRange) return null;
  return `${label} dependency "${depName}": "${depRange}" drifted from root manifest "${rootRange ?? "<missing>"}"`;
}

function checkSdkPeerPin(pkg, authored, rootPackageJson) {
  if (pkg.extractionState !== STATE_EXTRACTED_PACKAGE) return null;
  const sdkPeer = authored.peerDependencies?.["@honua/sdk"];
  if (sdkPeer === undefined || sdkPeer === rootPackageJson.version) return null;
  return `${pkg.workspaceDirectory}/package.json peerDependencies["@honua/sdk"] must match root version "${rootPackageJson.version}"`;
}

function validateWorkspaceDependencies({ pkg, authored, rootPackageJson }) {
  if (!rootPackageJson) return [];
  const label = `${pkg.workspaceDirectory}/package.json`;
  const errors = Object.entries(authored.dependencies ?? {})
    .map((entry) => checkDependencyPin(label, entry, rootPackageJson))
    .filter(Boolean);
  const peerError = checkSdkPeerPin(pkg, authored, rootPackageJson);
  if (peerError) errors.push(peerError);
  return errors;
}

function validateSingleWorkspacePackage(pkg, context) {
  const { declaredWorkspaces, workspacePackagesOnDisk, rootPackageJson } = context;
  const errors = [];
  if (!declaredWorkspaces.has(pkg.workspaceDirectory)) {
    errors.push(
      `${pkg.npmName} is in extractionState "${pkg.extractionState}" but root package.json "workspaces" does not include "${pkg.workspaceDirectory}"`,
    );
  }
  const disk = workspacePackagesOnDisk[pkg.workspaceDirectory];
  if (!disk?.packageJson) {
    errors.push(`${pkg.npmName} is missing authored package manifest at ${pkg.workspaceDirectory}/package.json`);
    return errors;
  }
  const manifestInput = { pkg, authored: disk.packageJson, rootPackageJson };
  return [
    ...errors,
    ...validateWorkspaceFiles(pkg, disk),
    ...validateWorkspaceIdentity(manifestInput),
    ...validateWorkspaceRuntimeMeta(manifestInput),
    ...validateWorkspaceDependencies(manifestInput),
  ];
}

function validateWorkspaceBoundariesOnDisk(packages, rootPackageJson, workspacePackagesOnDisk) {
  const declaredWorkspaces = new Set(Array.isArray(rootPackageJson?.workspaces) ? rootPackageJson.workspaces : []);
  const context = { declaredWorkspaces, workspacePackagesOnDisk, rootPackageJson };
  const workspacePackages = packages.filter((pkg) => WORKSPACE_EXTRACTION_STATES.has(pkg.extractionState));
  return {
    count: workspacePackages.length,
    errors: workspacePackages.flatMap((pkg) => validateSingleWorkspacePackage(pkg, context)),
  };
}

export function evaluateWorkspaceBoundaries({
  manifest,
  srcGraph,
  rootPackageJson,
  releaseArtifacts,
  publicSurface,
  workspacePackagesOnDisk = {},
}) {
  const packages = manifest?.packages ?? [];
  const knownViolations = manifest?.knownViolations ?? [];
  const registry = validatePackageRegistry(packages);
  const ownership = validateSrcOwnership(packages, srcGraph);
  const importCheck = validateImportGraph({ byName: registry.byName, ownerBySrcRoot: ownership.ownerBySrcRoot, srcGraph, knownViolations });
  const workspaceCheck = validateWorkspaceBoundariesOnDisk(packages, rootPackageJson, workspacePackagesOnDisk);

  return {
    errors: [
      ...registry.errors,
      ...ownership.errors,
      ...validateReleaseArtifactCoherence(registry.byName, releaseArtifacts),
      ...validateUmbrellaEntrypoints(registry.byName, rootPackageJson),
      ...validateAppPlatformSubpaths(registry.byName, ownership.ownerBySrcRoot, publicSurface),
      ...importCheck.errors,
      ...workspaceCheck.errors,
    ],
    summary: {
      packageCount: packages.length,
      ownedSrcRootCount: ownership.ownerBySrcRoot.size,
      sourceFileCount: srcGraph.sourceFileCount,
      crossPackageEdgeCount: importCheck.crossPackageEdgeCount,
      knownViolationCount: knownViolations.length,
      workspaceBoundaryCount: workspaceCheck.count,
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
