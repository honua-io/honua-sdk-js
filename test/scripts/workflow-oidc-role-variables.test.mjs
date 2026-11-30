import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKFLOWS_DIR = path.join(REPO_ROOT, ".github", "workflows");
const HARDCODED_IAM_ROLE_ARN = /arn:aws:iam::[0-9]{12}:role\//;

test("no workflow hardcodes a live AWS IAM role ARN", () => {
  const offenders = readdirSync(WORKFLOWS_DIR)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort()
    .filter((name) => HARDCODED_IAM_ROLE_ARN.test(readFileSync(path.join(WORKFLOWS_DIR, name), "utf8")));

  assert.deepEqual(offenders, [], `Hardcoded AWS IAM role ARN found in: ${offenders.join(", ")}`);
});
