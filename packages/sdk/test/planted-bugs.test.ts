import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { replayPlantedBugs } from "../../../scripts/lib/planted-bugs.mjs";

/** Each replay starts the test runner more than once. */
vi.setConfig({ testTimeout: 60_000 });
const INSTALLED = join(import.meta.dirname, "../../../node_modules");
const SOURCE = "export const total = (a, b) => a + b;\n";
const TESTS = `
import { beforeEach, describe, expect, it } from "vitest";
import { total } from "../src/total.mjs";
it("adds", () => expect(total(2, 3)).toBe(5));
it("adds nothing", () => expect(total(0, 0)).toBe(0));
it("waits", () => new Promise((done) => total(2, 3) === 5 && done()), 200);
it("waits for a page", () => {
  if (total(2, 3) !== 5) throw new Error("page.waitForFunction: Timeout 200ms exceeded.\\nCall log:");
});
describe("prepared", () => {
  beforeEach(() => new Promise((done) => total(2, 3) === 5 && done()), 200);
  it("starts", () => {});
});
it("is wrong", () => expect(total(2, 3)).toBe(6));
`;
const SUBTRACTS = {
  name: "A total subtracts",
  file: "src/total.mjs",
  search: "a + b",
  replacement: "a - b",
  test: { file: "test/total.test.mjs", name: "adds" },
};
const withTest = (name: string) => ({ ...SUBTRACTS, test: { ...SUBTRACTS.test, name } });

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "honua-bugs-"));
  for (const name of ["src", "test"]) mkdirSync(join(root, name));
  writeFileSync(join(root, "src/total.mjs"), SOURCE);
  writeFileSync(join(root, "test/total.test.mjs"), TESTS);
  symlinkSync(INSTALLED, join(root, "node_modules"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function replay(...bugs: (typeof SUBTRACTS)[]) {
  const report = vi.fn();
  const problems: string[] = await replayPlantedBugs({ root, bugs, workers: 2, report });
  return { problems, report };
}

it("accepts bugs that their tests notice, and leaves the source as it was", async () => {
  const multiplies = { ...SUBTRACTS, name: "A total multiplies", replacement: "a * b" };
  const { problems, report } = await replay(SUBTRACTS, multiplies);
  expect(problems).toEqual([]);
  expect(report).toHaveBeenCalledTimes(2);
  expect(readFileSync(join(root, "src/total.mjs"), "utf8")).toBe(SOURCE);
});

it.each([
  ["a bug that its test does not notice", withTest("adds nothing"), 'not noticed by "adds nothing"'],
  ["a search text that is gone", { ...SUBTRACTS, search: "a plus b" }, "occurs 0 times in src/total.mjs"],
  ["a search text that is not unique", { ...SUBTRACTS, search: "a" }, "times in src/total.mjs"],
  ["a replacement that changes nothing", { ...SUBTRACTS, replacement: "a + b" }, "changes nothing"],
  ["a test that does not exist", withTest("multiplies"), '"multiplies" is missing'],
  ["a test that fails without the bug", withTest("is wrong"), '"is wrong" is failed'],
  ["a bug with an unknown name in it", { ...SUBTRACTS, replacement: "a + bb" }, "failed on ReferenceError"],
  ["a test that runs out of time", withTest("waits"), '"waits" failed on Error: '],
  [
    "a test whose page runs out of time",
    withTest("waits for a page"),
    "failed on Error: page.waitForFunction: Timeout",
  ],
  ["a test whose preparation runs out of time", withTest("prepared starts"), '"prepared starts" failed on Error: '],
  ["a bug that keeps the test from running", { ...SUBTRACTS, replacement: "a +" }, '"adds" did not run'],
])("rejects %s", async (_what, bug, reason) => {
  const { problems } = await replay(bug);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`${bug.name}: `);
  expect(problems[0]).toContain(reason);
});
