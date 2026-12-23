import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";

// npm packs only files below the package. Lend it the shared ones while it does.
const root = join(import.meta.dirname, "..");
const [action, ...paths] = process.argv.slice(2);
if (action !== "add" && action !== "remove") throw new Error("Usage: shared-package-files.mjs add|remove <path>...");
if (process.cwd() === root) throw new Error("Run this from a package, not from the repository root");
for (const path of paths) {
  rmSync(path, { recursive: true, force: true });
  if (action === "add") cpSync(join(root, path), path, { recursive: true });
}
