import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { copyRepository } from "./repository-copy.mjs";

const run = promisify(execFile);
const RESULTS = "planted-bugs-results.json";
const BROWSER_CONFIG = "packages/sdk/test/browser/vitest.config.ts";
const isBrowserTest = (file) => file.endsWith(".browser.ts");
const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Resolves to what the command printed, whether or not it succeeded. */
const output = (command, args, cwd) =>
  run(command, args, { cwd, maxBuffer: 64 * 1024 * 1024 }).then(
    ({ stdout }) => ({ succeeded: true, text: stdout }),
    ({ stdout, stderr }) => ({ succeeded: false, text: `${stdout}\n${stderr}` }),
  );

/** The browser tests bundle the built packages, so these must hold the bug too. */
async function build(directory) {
  const { succeeded, text } = await output("npm", ["run", "build"], directory);
  if (!succeeded) throw new Error(`The packages do not build:\n${text}`);
}

/** Run test files, or one test of them, and list each test that ran with its status. */
async function runTests(directory, files, name) {
  const isBrowser = isBrowserTest(files[0]);
  if (isBrowser) await build(directory);
  const results = join(directory, RESULTS);
  writeFileSync(results, '{"testResults":[]}');
  const options = [
    ...(isBrowser ? ["--config", BROWSER_CONFIG] : []),
    ...(name ? ["--testNamePattern", escapePattern(name)] : []),
  ];
  const vitest = join(directory, "node_modules/vitest/vitest.mjs");
  const args = [vitest, "run", ...files, ...options, "--reporter=json", `--outputFile=${results}`];
  const { text } = await output(process.execPath, args, directory);
  const { testResults } = JSON.parse(readFileSync(results, "utf8"));
  const tests = testResults.flatMap(({ name: path, assertionResults }) =>
    assertionResults.map(({ fullName, status, failureMessages = [] }) => ({
      path,
      fullName,
      status,
      failure: failureMessages.join("\n"),
    })),
  );
  return { tests, text };
}

const resultsOf = (tests, { file, name }) =>
  tests.filter(({ path, fullName }) => path.endsWith(`/${file}`) && fullName === name);

/**
 * A replacement with a spelling mistake, or a busy machine, fails a test that would not notice the bug.
 * Vitest reports a test that ran out of time as `STACK_TRACE_ERROR`, and Playwright names the call that did.
 */
const PROVES_NOTHING = [
  /^(?:Reference|Syntax)Error\b/,
  /^Error: (?:STACK_TRACE_ERROR|(?:Test|Hook) timed out)/,
  /^(?:\w+: )?[\w.]+: Timeout \d+ms exceeded/,
];

/** Why this bug cannot be planted, or undefined. */
function misplaced(root, { file, search, replacement }) {
  const matches = readFileSync(join(root, file), "utf8").split(search).length - 1;
  if (matches !== 1) return `its search text occurs ${matches} times in ${file}`;
  return search === replacement ? "its replacement changes nothing" : undefined;
}

/** A test that fails or does not run without the bug would seem to notice it. */
async function findUnusableTests(directory, bugs) {
  const byKind = Object.groupBy(bugs, ({ test }) => (isBrowserTest(test.file) ? "browser" : "node"));
  const problems = [];
  for (const group of Object.values(byKind)) {
    const { tests, text } = await runTests(directory, [...new Set(group.map(({ test }) => test.file))]);
    for (const { name, test } of group) {
      const statuses = resultsOf(tests, test).map(({ status }) => status);
      if (statuses.length === 1 && statuses[0] === "passed") continue;
      problems.push(`${name}: without the bug, "${test.name}" is ${statuses.join(", ") || "missing"}`);
      if (!tests.length) problems.push(text);
    }
  }
  return problems;
}

/** Plant one bug. Resolves to how its test failed, or to the problem when it did not notice the bug. */
async function replay(directory, { file, search, replacement, test }) {
  const path = join(directory, file);
  const original = readFileSync(path, "utf8");
  writeFileSync(
    path,
    original.replace(search, () => replacement),
  );
  try {
    const { tests, text } = await runTests(directory, [test.file], test.name);
    const [result] = resultsOf(tests, test);
    if (result?.status === "passed") return { problem: `not noticed by "${test.name}"` };
    if (result?.status !== "failed") return { problem: `"${test.name}" did not run:\n${text}` };
    const [failure] = result.failure.split("\n");
    return PROVES_NOTHING.some((pattern) => pattern.test(failure))
      ? { problem: `"${test.name}" failed on ${failure}` }
      : { failure };
  } catch (error) {
    return { problem: error.message };
  } finally {
    writeFileSync(path, original);
  }
}

/**
 * Plant each bug in a copy of the repository and require its test to fail. `report` hears about every bug.
 * Resolves to the problems found.
 */
export async function replayPlantedBugs({ root, bugs, workers, report }) {
  const misplacedBugs = bugs.flatMap((bug) => {
    const reason = misplaced(root, bug);
    return reason ? [`${bug.name}: ${reason}`] : [];
  });
  if (misplacedBugs.length) return misplacedBugs;

  const temporary = mkdtempSync(join(tmpdir(), "honua-planted-bugs-"));
  try {
    const copies = Array.from({ length: Math.min(workers, bugs.length) }, (_, index) => join(temporary, `${index}`));
    for (const directory of copies) copyRepository(root, directory);
    const unusable = await findUnusableTests(copies[0], bugs);
    if (unusable.length) return unusable;
    const problems = [];
    // Browser tests come last, because each leaves a build that holds its bug.
    const waiting = [...bugs].sort((left, right) => isBrowserTest(left.test.file) - isBrowserTest(right.test.file));
    const work = async (directory) => {
      for (let bug = waiting.shift(); bug; bug = waiting.shift()) {
        const outcome = await replay(directory, bug);
        if (outcome.problem) problems.push(`${bug.name}: ${outcome.problem}`);
        report(bug, outcome);
      }
    };
    await Promise.all(copies.map(work));
    return problems;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
