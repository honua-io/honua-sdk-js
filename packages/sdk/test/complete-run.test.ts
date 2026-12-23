import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");
/** Each test starts the test runner once more. */
vi.setConfig({ testTimeout: 60_000 });
const PASSES = 'it("runs", () => {});';

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "honua-suite-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function runSuite(tests: string, ...options: string[]) {
  writeFileSync(join(directory, "suite.test.mjs"), tests);
  const reporter = join(ROOT, "scripts/lib/complete-run.mjs");
  const args = ["run", "--root", directory, "--globals", "--passWithNoTests", "--reporter", reporter, ...options];
  const { status, stderr } = spawnSync(join(ROOT, "node_modules/.bin/vitest"), args, { encoding: "utf8" });
  return { hasPassed: status === 0, stderr };
}

it("passes when every test ran", () => {
  expect(runSuite(PASSES)).toEqual({ hasPassed: true, stderr: "" });
});

it.each([
  ["a skipped test", 'it.skip("waits", () => {});'],
  ["a planned test", 'it.todo("waits");'],
  ["a skipped group", 'describe.skip("group", () => { it("waits", () => {}); });'],
  ["a test that skips itself", 'it("waits", ({ skip }) => skip());'],
])("fails on %s and names it", (_kind, test) => {
  const { hasPassed, stderr } = runSuite(`${PASSES}\n${test}`);
  expect(hasPassed).toBe(false);
  expect(stderr).toMatch(/Skipped: .*waits/);
});

it.each([
  ["a file", ["another-file"]],
  ["a name", ["--testNamePattern", "another name"]],
])("fails when no test matches %s", (_kind, options) => {
  const { hasPassed, stderr } = runSuite(PASSES, ...options);
  expect(hasPassed).toBe(false);
  expect(stderr).toContain("No test ran");
});

it("lets a developer run a selection", () => {
  expect(runSuite(`${PASSES}\nit("other", () => {});`, "--testNamePattern", "runs").hasPassed).toBe(true);
});
