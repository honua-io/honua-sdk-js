import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { compareDeclarationSurfaces, compareStableApiSurfaces, inspectDeclarationSurface, resolvePackageTypesPath } from "./api-semver.mjs";
import { entrypointsInTier, loadPublicSurface } from "./public-surface.mjs";

const API_TRIGGER_PATHS = ["src", "config/public-surface.json", "package.json"];
const SAFE_GIT_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/@~^-]*$/;

function runGit(rootDir, args) {
  return execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function resolveGitBaseCommit(rootDir, baseRef) {
  if (!SAFE_GIT_REF_PATTERN.test(baseRef)) {
    throw new Error(`Invalid git base reference: "${baseRef}".`);
  }
  try {
    return runGit(rootDir, ["merge-base", "HEAD", baseRef]);
  } catch {
    return runGit(rootDir, ["rev-parse", "--verify", `${baseRef}^{commit}`]);
  }
}

export function listChangedApiFiles(rootDir, baseCommit) {
  const output = runGit(rootDir, ["diff", "--name-only", baseCommit, "--", ...API_TRIGGER_PATHS]);
  return output.length === 0 ? [] : output.split("\n").filter(Boolean);
}

export function loadStableEntryFiles(rootDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const surfacePath = path.join(rootDir, "config", "public-surface.json");
  const surface = loadPublicSurface(surfacePath);
  const subpaths = entrypointsInTier(surface, "stable").map((entry) => entry.subpath);
  return subpaths.map((subpath) => resolvePackageTypesPath(pkg, subpath, rootDir));
}

function exportCommitTree(rootDir, commitSha, destDir) {
  const archive = execFileSync("git", ["archive", "--format=tar", commitSha], {
    cwd: rootDir,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  execFileSync("tar", ["-xf", "-", "-C", destDir], { input: archive, stdio: ["pipe", "pipe", "pipe"] });
}

function emitBaseDeclarations(rootDir, baseDir) {
  const nodeModules = path.join(rootDir, "node_modules");
  if (fs.existsSync(nodeModules)) {
    fs.symlinkSync(nodeModules, path.join(baseDir, "node_modules"), "dir");
  }
  const configPath = path.join(baseDir, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    throw new Error(
      `Failed to read baseline tsconfig.json: ${ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n")}`,
    );
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, baseDir);
  const srcPrefix = `${path.join(baseDir, "src")}${path.sep}`;
  const srcFiles = parsed.fileNames.filter((file) => file.startsWith(srcPrefix));
  const compilerOptions = {
    ...parsed.options,
    declaration: true,
    emitDeclarationOnly: true,
    noEmit: false,
    noEmitOnError: false,
    outDir: path.join(baseDir, "dist"),
    rootDir: baseDir,
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(compilerOptions);
  host.getCurrentDirectory = () => baseDir;
  const program = ts.createProgram(srcFiles, compilerOptions, host);
  program.emit();
}

function assertBaselineDeclarationsExist(entries) {
  const missing = entries.filter((entry) => !fs.existsSync(entry.typesPath));
  if (missing.length === 0) return;
  const labels = missing.map((entry) => `${entry.subpath} (${entry.typesLabel})`).join(", ");
  throw new Error(`Missing baseline declaration file(s) after emit: ${labels}`);
}

/**
 * Compare the built `dist/` stable surface of `rootDir` against a baseline git
 * commit by compiling the baseline commit's `.d.ts` declarations into a
 * temporary directory when public API source files changed.
 */
export function compareAgainstGitBase(rootDir, baseRef, currentSurface) {
  const baseCommit = resolveGitBaseCommit(rootDir, baseRef);
  const changedFiles = listChangedApiFiles(rootDir, baseCommit);
  if (changedFiles.length === 0) {
    return { baseCommit, changedFiles, findings: [] };
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "honua-api-semver-base-"));
  try {
    exportCommitTree(rootDir, baseCommit, tempDir);
    emitBaseDeclarations(rootDir, tempDir);
    const baseEntries = loadStableEntryFiles(tempDir);
    assertBaselineDeclarationsExist(baseEntries);
    const baseSurface = inspectDeclarationSurface(baseEntries);
    const findings = [
      ...compareStableApiSurfaces(baseSurface.report, currentSurface.report),
      ...compareDeclarationSurfaces(baseSurface.declarationsByPath, currentSurface.declarationsByPath),
    ];
    return { baseCommit, changedFiles, findings };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
