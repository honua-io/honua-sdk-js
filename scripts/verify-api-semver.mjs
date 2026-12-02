#!/usr/bin/env node
// Blocking API-surface SemVer compatibility gate for the STABLE tier.
//
// Modes:
//   1. Git base-ref mode (`--base-ref <ref>`, default `origin/trunk` when present):
//      Compares built `dist/**/*.d.ts` exports and TypeScript AST signatures
//      against the baseline git commit whenever `src/`, `config/public-surface.json`,
//      or `package.json` changed.
//   2. Snapshot mode (`--baseline-report <path>` + optional `--baseline-dts-dir <dir>`):
//      Compares built `dist/**/*.d.ts` directly against a `stable-api.json` report
//      and optional baseline `.d.ts` tree.
//
// Additive changes pass cleanly. Breaking changes fail with exit code 1 unless
// explicitly opted in via `--allow-breaking`, `HONUA_ALLOW_BREAKING_API=1`, or
// Conventional Commits `!:` / `BREAKING CHANGE:` PR metadata.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareAgainstGitBase, loadStableEntryFiles } from "./lib/api-semver-base.mjs";
import {
  compareDeclarationSurfaces,
  compareStableApiSurfaces,
  inspectDeclarationSurface,
  resolveBreakingOptIn,
} from "./lib/api-semver.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseCliArgs(argv) {
  let baseRef;
  let baselineReport;
  let baselineDtsDir;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--base-ref" && argv[index + 1]) {
      baseRef = argv[index + 1];
      index += 1;
    } else if (arg === "--baseline-report" && argv[index + 1]) {
      baselineReport = path.resolve(argv[index + 1]);
      index += 1;
    } else if (arg === "--baseline-dts-dir" && argv[index + 1]) {
      baselineDtsDir = path.resolve(argv[index + 1]);
      index += 1;
    }
  }
  return { baseRef, baselineReport, baselineDtsDir };
}

function defaultBaseRef(rootDir) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "origin/trunk^{commit}"], {
      cwd: rootDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return "origin/trunk";
  } catch {
    return undefined;
  }
}

function loadBaselineSnapshotEntries(baselineDir, baselineReport) {
  const hasPkg = fs.existsSync(path.join(baselineDir, "package.json"));
  const hasSurface = fs.existsSync(path.join(baselineDir, "config", "public-surface.json"));
  if (hasPkg && hasSurface) return loadStableEntryFiles(baselineDir);
  return (baselineReport.stableEntrypoints ?? []).map((entry) => ({
    subpath: entry.subpath,
    typesPath: path.resolve(baselineDir, entry.types),
    typesLabel: entry.types,
  }));
}

function assertDeclarationsPresent(entryFiles) {
  const missing = entryFiles.filter((entry) => !fs.existsSync(entry.typesPath));
  if (missing.length === 0) return;
  for (const entry of missing) process.stderr.write(`Missing built declaration file: ${entry.typesLabel}\n`);
  process.stderr.write('Run "npm run build" before running verify:api-semver.\n');
  process.exit(1);
}

function evaluateSnapshotMode(cli, currentSurface) {
  if (!fs.existsSync(cli.baselineReport)) {
    process.stderr.write(`Missing baseline API report: ${cli.baselineReport}\n`);
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(cli.baselineReport, "utf8"));
  const findings = [...compareStableApiSurfaces(baseline, currentSurface.report)];
  if (cli.baselineDtsDir) {
    const baseEntries = loadBaselineSnapshotEntries(cli.baselineDtsDir, baseline);
    assertDeclarationsPresent(baseEntries);
    const baseSurface = inspectDeclarationSurface(baseEntries);
    findings.push(...compareDeclarationSurfaces(baseSurface.declarationsByPath, currentSurface.declarationsByPath));
  }
  return { mode: "snapshot", detail: path.basename(cli.baselineReport), findings };
}

function reportVerdict(evaluation, summary, optIn) {
  const header = `mode=${evaluation.mode} baseline=${evaluation.detail} entrypoints=${summary.entrypoints} symbols=${summary.symbols}`;
  if (evaluation.findings.length === 0) {
    process.stdout.write(`apiSemver=ok ${header} breaking=0\n`);
    return;
  }
  const formatted = evaluation.findings.map((item) => `  - [${item.code}] ${item.message}`).join("\n");
  if (optIn.allowed) {
    process.stdout.write(
      `apiSemver=breaking-allowed ${header} reason="${optIn.reason}" breaking=${evaluation.findings.length}\n${formatted}\n`,
    );
    return;
  }
  process.stderr.write(
    `API-surface SemVer verification FAILED (${evaluation.findings.length} breaking change(s) without breaking opt-in):\n${formatted}\n` +
      'Declare "!:" or "BREAKING CHANGE:" in PR metadata for an intentional breaking release, or restore compatibility.\n',
  );
  process.exitCode = 1;
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const currentEntries = loadStableEntryFiles(ROOT);
  assertDeclarationsPresent(currentEntries);
  const currentSurface = inspectDeclarationSurface(currentEntries);

  const effectiveBaseRef = cli.baseRef ?? (cli.baselineReport ? undefined : defaultBaseRef(ROOT));
  let evaluation;
  if (effectiveBaseRef) {
    const result = compareAgainstGitBase(ROOT, effectiveBaseRef, currentSurface);
    evaluation = {
      mode: "base-ref",
      detail: `${result.baseCommit.slice(0, 9)}(changed=${result.changedFiles.length})`,
      findings: result.findings,
    };
  } else {
    const reportPath = cli.baselineReport ?? path.join(ROOT, "api-report", "stable-api.json");
    evaluation = evaluateSnapshotMode({ ...cli, baselineReport: reportPath }, currentSurface);
  }

  const symbols = currentSurface.report.stableEntrypoints.reduce((sum, entry) => sum + entry.exportCount, 0);
  const optIn = resolveBreakingOptIn({ argv: process.argv.slice(2), env: process.env });
  reportVerdict(evaluation, { entrypoints: currentSurface.report.stableEntrypoints.length, symbols }, optIn);
}

main();
