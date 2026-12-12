#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_RESULTS_DIR = resolve(__dirname, "results");
const DEFAULT_OUT_PATH = resolve(__dirname, "REPORT.md");

export function loadResults(resultsDir = DEFAULT_RESULTS_DIR) {
  if (!existsSync(resultsDir)) return [];
  const files = readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const out = [];
  for (const file of files) {
    const full = join(resultsDir, file);
    const parsed = JSON.parse(readFileSync(full, "utf8"));
    if (parsed && parsed.scenario?.id && parsed.score) {
      out.push({ file, ...parsed });
    }
  }
  return out;
}

function avg(nums) {
  const valid = nums.filter((n) => typeof n === "number" && Number.isFinite(n));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function fmtNum(val, digits = 1) {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return Number.isInteger(val) && digits === 0 ? String(val) : val.toFixed(digits);
}

function fmtSec(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${Math.round(val)}s`;
}

function fmtSigned(val, suffix = "", digits = 1) {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

function totalRuntimeErrors(r) {
  const rt = r.evidence?.runtime ?? {};
  return (rt.pageErrorCount ?? 0) + (rt.consoleErrorCount ?? 0) + (rt.httpErrorCount ?? 0);
}

function totalCombinedErrors(r) {
  const tscErr = r.evidence?.hygiene?.tscErrorCount ?? 0;
  return tscErr + totalRuntimeErrors(r);
}

function slaBadge(r) {
  return r.score?.passSla ? "PASS" : "FAIL";
}

function fmtMapRatioPair(r) {
  const c = r.evidence?.cartographic;
  if (!c) return "—";
  const d = typeof c.desktopMapRatio === "number" && Number.isFinite(c.desktopMapRatio)
    ? `${Math.round(c.desktopMapRatio * 100)}%`
    : null;
  const m = typeof c.mobileMapRatio === "number" && Number.isFinite(c.mobileMapRatio)
    ? `${Math.round(c.mobileMapRatio * 100)}%`
    : null;
  if (d && m) return `${d} / ${m}`;
  if (d) return `${d} / —`;
  if (m) return `— / ${m}`;
  return "—";
}

function dimsSummary(r) {
  const d = r.score?.dimensions;
  if (!d) return "—";
  return `${d.d1Functional.score}/${d.d2Cartographic.score}/${d.d3Reactivity.score}/${d.d4Runtime.score}/${d.d5Hygiene.score}`;
}

export function computeAbSummary(results) {
  const byScenario = new Map();
  for (const r of results) {
    const sid = r.scenario.id;
    if (!byScenario.has(sid)) byScenario.set(sid, {});
    byScenario.get(sid)[r.arm] = r;
  }

  const pairs = [];
  for (const [scenarioId, arms] of byScenario.entries()) {
    if (arms["no-skills"] && arms.skills) {
      pairs.push({
        scenarioId,
        title: arms.skills.scenario.title,
        control: arms["no-skills"],
        treatment: arms.skills,
      });
    }
  }

  const controlScores = pairs.map((p) => p.control.score.total);
  const skillScores = pairs.map((p) => p.treatment.score.total);
  const controlTtfb = pairs.map((p) => p.control.evidence?.telemetry?.ttfb_sec ?? null);
  const skillTtfb = pairs.map((p) => p.treatment.evidence?.telemetry?.ttfb_sec ?? null);
  const controlElapsed = pairs.map((p) => p.control.evidence?.telemetry?.elapsed_sec ?? null);
  const skillElapsed = pairs.map((p) => p.treatment.evidence?.telemetry?.elapsed_sec ?? null);
  const controlGlue = pairs.map((p) => p.control.evidence?.hygiene?.appGlueLoc ?? null);
  const skillGlue = pairs.map((p) => p.treatment.evidence?.hygiene?.appGlueLoc ?? null);
  const controlErrs = pairs.map((p) => totalCombinedErrors(p.control));
  const skillErrs = pairs.map((p) => totalCombinedErrors(p.treatment));

  const avgControlScore = avg(controlScores);
  const avgSkillScore = avg(skillScores);
  const avgControlTtfb = avg(controlTtfb);
  const avgSkillTtfb = avg(skillTtfb);
  const avgControlElapsed = avg(controlElapsed);
  const avgSkillElapsed = avg(skillElapsed);
  const avgControlGlue = avg(controlGlue);
  const avgSkillGlue = avg(skillGlue);
  const avgControlErrs = avg(controlErrs);
  const avgSkillErrs = avg(skillErrs);

  const fidelityLift =
    avgSkillScore !== null && avgControlScore !== null ? avgSkillScore - avgControlScore : null;
  const ttfbSpeedup =
    avgControlTtfb !== null && avgSkillTtfb !== null && avgSkillTtfb > 0
      ? avgControlTtfb / avgSkillTtfb
      : null;
  const elapsedSpeedup =
    avgControlElapsed !== null && avgSkillElapsed !== null && avgSkillElapsed > 0
      ? avgControlElapsed / avgSkillElapsed
      : null;
  const glueLocReductionPct =
    avgControlGlue !== null && avgSkillGlue !== null && avgControlGlue > 0
      ? ((avgControlGlue - avgSkillGlue) / avgControlGlue) * 100
      : null;
  const errorRateDropPct =
    avgControlErrs !== null && avgSkillErrs !== null && avgControlErrs > 0
      ? ((avgControlErrs - avgSkillErrs) / avgControlErrs) * 100
      : avgControlErrs === 0 && avgSkillErrs === 0
        ? 0
        : null;

  return {
    pairCount: pairs.length,
    pairs,
    avgControlScore,
    avgSkillScore,
    fidelityLift,
    avgControlTtfb,
    avgSkillTtfb,
    ttfbSpeedup,
    avgControlElapsed,
    avgSkillElapsed,
    elapsedSpeedup,
    avgControlGlue,
    avgSkillGlue,
    glueLocReductionPct,
    avgControlErrs,
    avgSkillErrs,
    errorRateDropPct,
    controlPassCount: pairs.filter((p) => p.control.score.passSla).length,
    skillPassCount: pairs.filter((p) => p.treatment.score.passSla).length,
  };
}

export function generateReport(results) {
  const sorted = [...results].sort((a, b) => {
    const sc = a.scenario.id.localeCompare(b.scenario.id);
    if (sc !== 0) return sc;
    return a.arm.localeCompare(b.arm);
  });

  const ab = computeAbSummary(sorted);
  const lines = [];

  lines.push("# Spatial Application Fidelity & Velocity Scorecard");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()} | Graded runs: **${sorted.length}** | Paired A/B scenarios: **${ab.pairCount}**`);
  lines.push("");

  if (ab.pairCount > 0) {
    lines.push("## Executive A/B Skill-Lift Summary (`no-skills` vs `skills`)");
    lines.push("");
    lines.push("| Metric | `no-skills` (Control) | `skills` (Treatment) | Lift / Delta |");
    lines.push("|---|---:|---:|---:|");
    lines.push(
      `| **Avg Fidelity Score (\`/100\`)** | ${fmtNum(ab.avgControlScore)} | **${fmtNum(ab.avgSkillScore)}** | **${fmtSigned(ab.fidelityLift, " pts")}** |`,
    );
    lines.push(
      `| **Avg Time-to-First-Build (TTFB)** | ${fmtSec(ab.avgControlTtfb)} | **${fmtSec(ab.avgSkillTtfb)}** | **${ab.ttfbSpeedup ? `${ab.ttfbSpeedup.toFixed(2)}x faster` : "—"}** |`,
    );
    lines.push(
      `| **Avg Elapsed Time** | ${fmtSec(ab.avgControlElapsed)} | **${fmtSec(ab.avgSkillElapsed)}** | **${ab.elapsedSpeedup ? `${ab.elapsedSpeedup.toFixed(2)}x faster` : "—"}** |`,
    );
    lines.push(
      `| **Avg App Glue LOC** | ${fmtNum(ab.avgControlGlue, 0)} LOC | **${fmtNum(ab.avgSkillGlue, 0)} LOC** | **${ab.glueLocReductionPct !== null ? `-${ab.glueLocReductionPct.toFixed(1)}%` : "—"}** |`,
    );
    lines.push(
      `| **Avg Combined Errors (TSC + Runtime)** | ${fmtNum(ab.avgControlErrs, 2)} | **${fmtNum(ab.avgSkillErrs, 2)}** | **${ab.errorRateDropPct !== null ? `-${ab.errorRateDropPct.toFixed(1)}%` : "—"}** |`,
    );
    lines.push(
      `| **SLA Pass Rate (\`>= 90/100\` & \`<= 120s\` TTFB)** | ${ab.controlPassCount}/${ab.pairCount} | **${ab.skillPassCount}/${ab.pairCount}** | **${ab.skillPassCount - ab.controlPassCount >= 0 ? "+" : ""}${ab.skillPassCount - ab.controlPassCount} passed** |`,
    );
    lines.push("");

    lines.push("## Paired Scenario A/B Breakdown");
    lines.push("");
    lines.push(
      "| Scenario | Arm | Score `/100` | D1/D2/D3/D4/D5 | TTFB | Elapsed | Glue LOC | Total LOC | TSC Err | Runtime Err | SLA (`>=90`) |",
    );
    lines.push("|---|---|---:|:---:|---:|---:|---:|---:|---:|---:|:---:|");
    for (const pair of ab.pairs) {
      for (const r of [pair.control, pair.treatment]) {
        const tel = r.evidence?.telemetry ?? {};
        const hyg = r.evidence?.hygiene ?? {};
        lines.push(
          `| \`${pair.scenarioId}\` | \`${r.arm}\` | **${r.score.total}** | ${dimsSummary(r)} | ${fmtSec(tel.ttfb_sec)} | ${fmtSec(tel.elapsed_sec)} | ${hyg.appGlueLoc ?? "—"} | ${hyg.totalLoc ?? "—"} | ${hyg.tscErrorCount ?? 0} | ${totalRuntimeErrors(r)} | **${slaBadge(r)}** |`,
        );
      }
    }
    lines.push("");
  }

  lines.push("## Full Graded Runs Scorecard");
  lines.push("");
  if (sorted.length === 0) {
    lines.push("_No graded result JSON files found._");
  } else {
    lines.push(
      "| Scenario | Tier | Arm | Score `/100` | Anti-Mockup | Map Ratio (D/M) | D1 (`/30`) | D2 (`/25`) | D3 (`/20`) | D4 (`/15`) | D5 (`/10`) | Glue LOC | Build ms | TTFB | SLA |",
    );
    lines.push("|---|:---:|---|---:|:---:|:---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|");
    for (const r of sorted) {
      const d = r.score.dimensions;
      const hyg = r.evidence?.hygiene ?? {};
      const rt = r.evidence?.runtime ?? {};
      const tel = r.evidence?.telemetry ?? {};
      const gate = r.score.antiMockup?.passed ? "PASS" : "FAIL";
      lines.push(
        `| \`${r.scenario.id}\` | T${r.scenario.tier} | \`${r.arm}\` | **${r.score.total}** | ${gate} | ${fmtMapRatioPair(r)} | ${d.d1Functional.score} | ${d.d2Cartographic.score} | ${d.d3Reactivity.score} | ${d.d4Runtime.score} | ${d.d5Hygiene.score} | ${hyg.appGlueLoc ?? "—"} | ${rt.viteBuildMs ?? "—"} | ${fmtSec(tel.ttfb_sec)} | **${slaBadge(r)}** |`,
      );
    }
  }
  lines.push("");

  const failedGates = sorted.filter((r) => !r.score.antiMockup?.passed);
  const codecLeaks = sorted.filter((r) => r.evidence?.runtime?.leakedCodecViolation);
  const wireViolations = sorted.filter((r) => (r.evidence?.hygiene?.retiredWireTermCount ?? 0) > 0);

  if (failedGates.length > 0 || codecLeaks.length > 0 || wireViolations.length > 0) {
    lines.push("## Gate & Hygiene Findings");
    lines.push("");
    for (const r of failedGates) {
      lines.push(
        `- **Anti-Mockup Gate FAIL** (\`${r.scenario.id}\` / \`${r.arm}\`): ${(r.score.antiMockup?.failures ?? []).join("; ")}`,
      );
    }
    for (const r of codecLeaks) {
      lines.push(
        `- **Leaked Codec Chunks** (\`${r.scenario.id}\` / \`${r.arm}\`): ${(r.evidence?.runtime?.leakedCodecChunks ?? []).join(", ")}`,
      );
    }
    for (const r of wireViolations) {
      lines.push(
        `- **Retired Wire Terms** (\`${r.scenario.id}\` / \`${r.arm}\`): ${(r.evidence?.hygiene?.retiredWireTerms ?? []).join(", ")}`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const resultsDir = args.results ? resolve(String(args.results)) : DEFAULT_RESULTS_DIR;
  const outPath = args.out ? resolve(String(args.out)) : DEFAULT_OUT_PATH;
  const results = loadResults(resultsDir);
  const markdown = generateReport(results);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, markdown, "utf8");
  console.log(`[PASS] Wrote fidelity scorecard (${results.length} graded runs) to ${outPath}`);
}
