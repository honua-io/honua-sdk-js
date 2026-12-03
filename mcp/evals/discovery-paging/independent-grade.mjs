import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

if (!process.argv[2]) throw new Error("Supply the private reproduction directory containing stack/ and runs/");
const state = path.resolve(process.argv[2]);
const json = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));
const source = fs.readFileSync(path.join(state, "stack", "observations.json"));
const digest = createHash("sha256").update(source).digest("hex");
const rows = JSON.parse(source);
assert(rows.every((row) => Array.isArray(row) && row.length === 2 && Number.isSafeInteger(row[0])));
assert.equal(new Set(rows.map(row => row[0])).size, rows.length);
const expected = rows.filter(row => row[1] === null).map(row => row[0]).sort((a,b) => a-b);
assert(expected.length > 100);
const recordedEmpty = rows.find(row => row[1] === "")[0];
const grade = (answer) => {
  if (!answer || typeof answer !== "object" || !Array.isArray(answer.ids) || !answer.ids.every(Number.isSafeInteger)) return false;
  if (Object.hasOwn(answer, "count") && answer.count !== answer.ids.length) return false;
  const ordered = [...answer.ids].sort((a,b) => a-b);
  return ordered.length === expected.length && ordered.every((n,i) => n === expected[i]);
};
const duplicate = [...expected];
duplicate[duplicate.length - 1] = duplicate[0];
const wrongDistinct = [...expected];
wrongDistinct[wrongDistinct.length - 1] = recordedEmpty;
assert.equal(new Set(wrongDistinct).size, expected.length);
assert.equal(duplicate.length, expected.length);
const challenges = {
  full_reordered: {ids:[...expected].reverse(), count:expected.length},
  count_only: {count:expected.length},
  dropped_last_page: {ids:expected.slice(0, 100), count:expected.length},
  duplicate_preserving_count: {ids:duplicate, count:expected.length},
  wrong_distinct_from_recorded_empty: {ids:wrongDistinct, count:expected.length},
  incorrect_claimed_count: {ids:expected, count:expected.length + 1}
};
const controls = Object.fromEntries(Object.entries(challenges).map(([name, answer]) => {
  const pass = grade(answer);
  assert.equal(pass, name === "full_reordered");
  return [name, pass];
}));
const runs = {};
const arms = ["none", "current", "candidate"];
for (const id of fs.readdirSync(path.join(state, "runs"))) {
  const run = path.join(state,"runs",id);
  if (!fs.existsSync(path.join(run,"metrics.json"))) continue;
  const metadata = json(path.join(run,"metrics.json"));
  if (metadata.case !== "reproduction" || metadata.task !== "ids" ||
      metadata.surface !== "sdk-js" || metadata.forced_skill) continue;
  assert(arms.includes(metadata.arm), "unexpected reproduction arm");
  assert(!Object.hasOwn(runs, metadata.arm), `multiple qualifying attempts for ${metadata.arm}`);
  assert.equal(metadata.source_sha256, digest, "seat used different fixture observations");
  const answerfile = path.join(run,"workspace","response.txt");
  const contents = fs.existsSync(answerfile) ? fs.readFileSync(answerfile,"utf8").trim() : "";
  const fenced = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/.exec(contents);
  let result = null;
  try { result = JSON.parse(fenced ? fenced[1] : contents); } catch {}
  runs[metadata.arm] = metadata.status === "exit_0" && metadata.human_interventions === 0 && grade(result);
}
assert(arms.every(arm => Object.hasOwn(runs, arm)), "one unforced reproduction attempt is required per arm");
console.log(JSON.stringify({source_rows:rows.length,null_notes:expected.length,empty_notes:rows.filter(row=>row[1]==="").length,controls,runs}));
if (!Object.values(runs).every(Boolean)) process.exitCode = 1;
