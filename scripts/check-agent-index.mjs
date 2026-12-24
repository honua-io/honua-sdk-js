// The committed agent index must lead only to files of this repository.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AGENT_INDEX, findDeadLinks } from "./lib/agent-index.mjs";

const root = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));
const committed = join(root, AGENT_INDEX);
const deadLinks = existsSync(committed) ? findDeadLinks(readFileSync(committed, "utf8"), root) : [];
if (deadLinks.length) {
  console.error(`[FAIL] ${deadLinks.length} dead links in ${AGENT_INDEX}:\n${deadLinks.join("\n")}`);
  process.exit(1);
}
