import { execFileSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { AGENT_INDEX } from "./lib/agent-index.mjs";

// npm packs only files below the package. Lend it the shared ones while it does, and generate the agent index.
const root = join(import.meta.dirname, "..");
const [action, ...paths] = process.argv.slice(2);
if (action !== "add" && action !== "remove") throw new Error("Usage: shared-package-files.mjs add|remove <path>...");
if (process.cwd() === root) throw new Error("Run this from a package, not from the repository root");

function writeAgentIndex(target) {
  // The output of npm pack is JSON that its caller reads, so the report of the generator goes to stderr.
  const stdio = ["ignore", process.stderr, "inherit"];
  execFileSync(process.execPath, [join(root, "scripts/check-api.mjs"), "--index", target], { cwd: root, stdio });
}

for (const path of paths) {
  rmSync(path, { recursive: true, force: true });
  if (action === "remove") continue;
  if (path === AGENT_INDEX) writeAgentIndex(resolve(path));
  else cpSync(join(root, path), path, { recursive: true });
}
