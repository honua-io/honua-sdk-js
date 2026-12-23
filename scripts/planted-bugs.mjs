#!/usr/bin/env node
/** Puts each bug of test/planted-bugs.json into a copy of the source and requires the named test to fail. */
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { replayPlantedBugs } from "./lib/planted-bugs.mjs";

const root = join(import.meta.dirname, "..");
const bugs = JSON.parse(readFileSync(join(root, "test/planted-bugs.json"), "utf8"));
const report = ({ name, test }, { problem, failure }) =>
  console.log(`${problem ? "MISSED " : "noticed"} ${name} (${test.file})\n        ${failure ?? ""}`);
const problems = await replayPlantedBugs({ root, bugs, workers: availableParallelism(), report });

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`The tests noticed ${bugs.length} of ${bugs.length} planted bugs.`);
