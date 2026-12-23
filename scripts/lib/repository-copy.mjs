import { cpSync, mkdirSync, readdirSync, readlinkSync, symlinkSync } from "node:fs";
import { join, relative, sep } from "node:path";

const NOT_COPIED = new Set([".git", "node_modules"]);

/** Installed packages stay where they are, and links between the workspaces lead to the copied ones. */
function linkInstalled(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
    else if (entry.isDirectory() && entry.name.startsWith("@")) linkInstalled(source, target);
    else if (entry.name === ".bin" || !entry.name.startsWith(".")) symlinkSync(source, target);
  }
}

/** Copy the repository to another directory, so that its files can be changed while others read the original. */
export function copyRepository(root, directory) {
  const isCopied = (path) =>
    !relative(root, path)
      .split(sep)
      .some((name) => NOT_COPIED.has(name));
  cpSync(root, directory, { recursive: true, filter: isCopied });
  linkInstalled(join(root, "node_modules"), join(directory, "node_modules"));
}
