import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Smoke test for the leaderboard generator: it renders Markdown + HTML from a
 * synthetic run corpus without throwing. Rendered into a temp dir so the test
 * never mutates repository files.
 */

const scriptUrl = new URL("../scripts/render-leaderboard.mjs", import.meta.url);
const outDir = mkdtempSync(`${tmpdir()}/mcp-leaderboard-`);
const fixtureDir = mkdtempSync(`${tmpdir()}/mcp-leaderboard-fixture-`);
const seedRunsDir = `${fixtureDir}/seed-runs`;

beforeAll(() => {
  mkdirSync(`${seedRunsDir}/2026-07-05`, { recursive: true });
  writeFileSync(
    `${seedRunsDir}/2026-07-05/eval-operator.json`,
    JSON.stringify({
      schemaVersion: 4,
      provenance: { generatedAt: "2026-07-05T12:00:00Z", suiteGitSha: "abc1234567" },
      surface: { remoteUrl: "https://demo.honua.io/mcp" },
      corpus: { ids: ["operator-1", "operator-2"] },
      models: [
        { id: "deterministic", vendor: "deterministic", pass: 8, scenarios: 8, successRate: 1 },
        { id: "us.anthropic.claude-opus-4-6-v1", vendor: "anthropic", pass: 8, scenarios: 8, successRate: 1 },
        { id: "us.amazon.nova-2-lite-v1:0", vendor: "amazon", pass: 5, scenarios: 8, successRate: 0.625 },
      ],
      results: [
        { scenarioId: "operator-1", modelId: "deterministic", outcome: "pass" },
        { scenarioId: "operator-1", modelId: "us.anthropic.claude-opus-4-6-v1", outcome: "pass" },
        { scenarioId: "operator-1", modelId: "us.amazon.nova-2-lite-v1:0", outcome: "fail" },
      ],
    }),
  );
  writeFileSync(
    `${seedRunsDir}/2026-07-05/cert-candidate.json`,
    JSON.stringify(certReport("2026-07-05T12:05:00Z", true, "api-key", "live honua /mcp (http://localhost:8080/mcp)")),
  );
});

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(fixtureDir, { recursive: true, force: true });
});

function render(runs: string, out: string): string {
  execFileSync(process.execPath, [fileURLToPath(scriptUrl)], {
    env: { ...process.env, HONUA_LEADERBOARD_OUT_DIR: out, HONUA_LEADERBOARD_RUNS_DIR: runs },
    stdio: "pipe",
  });
  return readFileSync(`${out}/LEADERBOARD.md`, "utf8");
}

function certReport(generatedAt: string, pass: boolean, authMode: string, surface: string) {
  return {
    schemaVersion: 2,
    generatedAt,
    protocol: { surface, targetMode: "remote" },
    provenance: { authMode, suiteGitSha: "abc1234567" },
    summary: { pass, failures: pass ? 0 : 3, contractsBlocked: pass ? 0 : 1 },
    tools: [],
    contracts: [],
  };
}

describe("leaderboard generator", () => {
  it("renders Markdown + HTML from a run corpus", () => {
    execFileSync(process.execPath, [fileURLToPath(scriptUrl)], {
      env: { ...process.env, HONUA_LEADERBOARD_OUT_DIR: outDir, HONUA_LEADERBOARD_RUNS_DIR: seedRunsDir },
      stdio: "pipe",
    });

    const md = readFileSync(`${outDir}/LEADERBOARD.md`, "utf8");
    expect(md).toContain("# Honua MCP Evals — Leaderboard");
    expect(md).toContain("Cross-model leaderboard");
    // Real seed data: Opus 4.6 8/8 and Nova 2 Lite 5/8 on the operator corpus.
    expect(md).toContain("us.anthropic.claude-opus-4-6-v1");
    expect(md).toContain("us.amazon.nova-2-lite-v1:0");
    expect(md).toContain("8/8");
    expect(md).toContain("5/8");
    expect(md).toMatch(/deterministic.*control/);
    // The certification run is summarized too.
    expect(md).toContain("Certification runs");

    const html = readFileSync(`${outDir}/leaderboard.html`, "utf8");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Honua MCP Evals");
    expect(html).toContain("us.amazon.nova-2-lite-v1:0");
    expect(html).toContain("Latest scheduled certification");
  });

  it("headlines the latest scheduled-cert verdict above the leaderboard tables", () => {
    // The committed corpus changes every time the scheduled lane publishes a
    // report, so only state-independent structure is asserted against it: a
    // verdict headline sits above the tables and the cross-model rows are
    // marked as history. Which verdict it shows is covered by fixture corpora
    // below (honua-sdk-js#2249: asserting "never certified the candidate" here
    // made the lane's own first candidate report fail its publication PR).
    const md = readFileSync(`${outDir}/LEADERBOARD.md`, "utf8");
    const verdictAt = md.indexOf("## Latest scheduled certification");
    expect(verdictAt).toBeGreaterThan(0);
    expect(verdictAt).toBeLessThan(md.indexOf("## Cross-model leaderboard"));
    expect(md).toMatch(/\*\*Verdict: (✅ PASS|❌ FAIL|➖ NONE)\*\*/);
    expect(md).toMatch(/cross-model rows below are history/);
  });

  it("says no run has certified the candidate when only demo reports exist", () => {
    const demoOnly = `${fixtureDir}/demo-only`;
    mkdirSync(`${demoOnly}/runs/2026-10-05`, { recursive: true });
    writeFileSync(
      `${demoOnly}/runs/2026-10-05/cert-demo.json`,
      JSON.stringify(certReport("2026-10-05T07:00:00Z", false, "anonymous", "demo")),
    );
    const md = render(`${demoOnly}/runs`, demoOnly);
    expect(md).toMatch(/\*\*Verdict: ❌ FAIL\*\* \(\d{4}-\d{2}-\d{2}, demo target/);
    expect(md).toContain("No scheduled run has certified the pinned candidate image yet");
  });

  it("headlines a failing candidate verdict with its blocked contracts", () => {
    const failing = `${fixtureDir}/candidate-fail`;
    mkdirSync(`${failing}/runs/2026-10-26`, { recursive: true });
    writeFileSync(
      `${failing}/runs/2026-10-26/cert-candidate.json`,
      JSON.stringify(
        certReport("2026-10-26T14:00:00Z", false, "api-key", "live honua /mcp (http://localhost:8080/mcp)"),
      ),
    );
    const md = render(`${failing}/runs`, failing);
    expect(md).toContain(
      "**Verdict: ❌ FAIL** (2026-10-26, pinned candidate live honua /mcp (http://localhost:8080/mcp)",
    );
    expect(md).toContain("1 blocked contract(s)");
    expect(md).not.toContain("No scheduled run has certified the pinned candidate image yet");
  });

  it("prefers the candidate verdict when a run certified both candidate and demo", () => {
    const day = `${fixtureDir}/runs/2026-10-12`;
    mkdirSync(day, { recursive: true });
    const older = `${fixtureDir}/runs/2026-10-05`;
    mkdirSync(older, { recursive: true });
    writeFileSync(
      `${older}/cert-demo.json`,
      JSON.stringify(certReport("2026-10-05T07:00:00Z", false, "anonymous", "demo")),
    );
    writeFileSync(
      `${day}/cert-demo.json`,
      JSON.stringify(certReport("2026-10-12T07:05:00Z", false, "anonymous", "demo")),
    );
    writeFileSync(
      `${day}/cert-candidate.json`,
      JSON.stringify(
        certReport("2026-10-12T07:00:00Z", true, "api-key", "live honua /mcp (http://localhost:8080/mcp)"),
      ),
    );
    const out = `${fixtureDir}/out`;
    mkdirSync(out, { recursive: true });
    const md = render(`${fixtureDir}/runs`, out);
    expect(md).toContain(
      "**Verdict: ✅ PASS** (2026-10-12, pinned candidate live honua /mcp (http://localhost:8080/mcp)",
    );
    expect(md).toContain("auth `api-key`");
    expect(md).not.toContain("No scheduled run has certified the pinned candidate image yet");
  });

  it("reports no verdict rather than a pass when no scheduled certification exists", () => {
    const empty = `${fixtureDir}/empty`;
    mkdirSync(`${empty}/runs`, { recursive: true });
    const md = render(`${empty}/runs`, empty);
    expect(md).toContain("**Verdict: ➖ NONE**");
  });
});
