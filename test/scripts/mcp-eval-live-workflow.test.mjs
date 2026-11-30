import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const WORKFLOW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.github/workflows/mcp-eval-live.yml");
const source = readFileSync(WORKFLOW, "utf8").replaceAll("\r\n", "\n");

function prepScript() {
  const match = source.match(/ {6}- id: set\n {8}env:\n {10}MODELS: .*\n {8}run: \|\n((?: {10}.*\n)+)/);
  assert.ok(match, "mcp-eval-live.yml must resolve its model matrix in the 'set' step");
  return match[1].replace(/^ {10}/gm, "");
}

function resolveLegs(models) {
  const directory = mkdtempSync(path.join(tmpdir(), "honua-eval-matrix-"));
  const output = path.join(directory, "output");
  const script = path.join(directory, "prep.sh");
  writeFileSync(script, prepScript());
  try {
    execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
      env: { PATH: process.env.PATH ?? "", MODELS: models, GITHUB_OUTPUT: output },
      stdio: ["ignore", "ignore", "ignore"],
    });
    return JSON.parse(readFileSync(output, "utf8").replace(/^matrix=/, "")).include;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the live eval evaluates only the Opus and Sol models", () => {
  assert.deepEqual(
    resolveLegs("both").map((leg) => [leg.slug, leg.driver, leg.model]),
    [
      ["opus", "anthropic", "claude-opus-5-5"],
      ["sol", "openai", "gpt-6.1-sol"],
    ],
  );
  assert.deepEqual(resolveLegs("opus").map((leg) => leg.slug), ["opus"]);
  assert.deepEqual(resolveLegs("sol").map((leg) => leg.slug), ["sol"]);
  assert.throws(() => resolveLegs("nova-2-lite"));
  assert.doesNotMatch(source, /bedrock|nova|sonnet/i);
});

test("the live eval installs model SDKs only from their exact-pinned lockfile", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../mcp/live-model-sdks/package.json", import.meta.url), "utf8"));
  for (const version of Object.values(manifest.dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(source, /npm ci --prefix live-model-sdks --ignore-scripts/);
  assert.doesNotMatch(source, /npm install/);
});

test("the live eval runs only on manual dispatch from trunk", () => {
  assert.match(source, /\non:\n {2}workflow_dispatch:\n/);
  assert.doesNotMatch(source, /\n {2}(push|pull_request|pull_request_target|schedule):/);
  assert.match(source, /\n {4}if: github\.ref == 'refs\/heads\/trunk'\n {4}runs-on: ubuntu-latest\n {4}environment: live-model-eval\n/);
  assert.match(source, /- name: Require a trunk dispatch\n {8}run: \|\n {10}\[ "\$GITHUB_REF" = "refs\/heads\/trunk" \] \|\| \{/);
});
