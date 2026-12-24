import fs from "node:fs";
import path from "node:path";
import { templateRoot } from "./templates.mjs";

/** npm leaves a `.gitignore` out of a published package, so templates carry it under another name. */
const RENAMED_FILES = new Map([["_gitignore", ".gitignore"]]);

/** Settings of the browser editors, which a scaffolded app does not need. */
const PLAYGROUND_FILES = new Set([".stackblitzrc"]);

const PROJECT_NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;

/** Entries that leave a folder empty enough to scaffold into. */
const IGNORED_ENTRIES = new Set([".git", ".DS_Store"]);

/** The npm package name that a target folder implies. */
export function projectNameFromDirectory(directory) {
  const base = path.basename(path.resolve(directory));
  const name = base.toLowerCase();
  if (!PROJECT_NAME.test(name)) {
    throw new Error(
      `"${base}" is not a valid npm package name. Use up to 214 lowercase letters, digits, "-", "_" or "." and start with a letter or digit.`,
    );
  }
  return name;
}

function requireWritableTarget(targetRoot, force) {
  if (!fs.existsSync(targetRoot)) return;
  if (!fs.statSync(targetRoot).isDirectory()) throw new Error(`${targetRoot} exists and is not a directory.`);
  const isEmpty = fs.readdirSync(targetRoot).every((entry) => IGNORED_ENTRIES.has(entry));
  if (!isEmpty && !force) throw new Error(`${targetRoot} is not empty. Choose another directory or pass --force.`);
}

function nameProject(manifestFile, name) {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  fs.writeFileSync(manifestFile, `${JSON.stringify({ ...manifest, name }, null, 2)}\n`);
}

/** Copy a template into `directory` and name the project after it. */
export function scaffoldProject({ templateId, directory, force = false, cwd = process.cwd() }) {
  const sourceRoot = templateRoot(templateId);
  const targetRoot = path.resolve(cwd, directory);
  const projectName = projectNameFromDirectory(targetRoot);
  requireWritableTarget(targetRoot, force);

  for (const entry of fs.readdirSync(sourceRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || PLAYGROUND_FILES.has(entry.name)) continue;
    const folder = path.join(targetRoot, path.relative(sourceRoot, entry.parentPath));
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(
      path.join(entry.parentPath, entry.name),
      path.join(folder, RENAMED_FILES.get(entry.name) ?? entry.name),
    );
  }
  nameProject(path.join(targetRoot, "package.json"), projectName);
  return { projectName, targetRoot };
}
