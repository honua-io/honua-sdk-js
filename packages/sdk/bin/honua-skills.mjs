#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const COMMAND = "npx --package @honua/sdk honua-skills";
const DEFAULT_INSTALL_DIR = ".agents/skills/honua-sdk-js";
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PKG_ROOT = resolve(dirname(SCRIPT_PATH), "..");

const USAGE = [
  `Usage: ${COMMAND} <command> [args]`,
  "",
  "Commands:",
  "  list [--json]        List available Honua JS SDK skills",
  "  print <name>         Print a skill's markdown content to stdout",
  `  install [targetDir]  Copy skills into targetDir (default: ${DEFAULT_INSTALL_DIR})`,
  "  help                 Show this help message",
].join("\n");

const isHelpFlag = (arg) => arg === "help" || arg === "--help" || arg === "-h";

export function resolveSkillsDir(customDir) {
  if (customDir) {
    const resolved = resolve(customDir);
    if (!existsSync(resolved)) {
      throw new Error(`Skills directory not found: ${resolved}`);
    }
    return resolved;
  }

  const candidates = [resolve(PKG_ROOT, "skills"), resolve(PKG_ROOT, "../../skills")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Could not locate Honua SDK skills directory (checked: ${candidates.join(", ")})`);
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const meta = {};
  if (match) {
    for (const line of match[1].split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const val = stripQuotes(line.slice(idx + 1));
      if (key) meta[key] = val;
    }
  }
  return meta;
}

export function discoverSkills(skillsDir = resolveSkillsDir()) {
  const entries = readdirSync(skillsDir, { withFileTypes: true });
  const skills = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const skillFile = join(skillsDir, entry.name, "SKILL.md");
      if (!existsSync(skillFile)) continue;
      const content = readFileSync(skillFile, "utf8");
      const meta = parseFrontmatter(content);
      skills.push({
        name: meta.name || entry.name,
        description: meta.description || "",
        filePath: skillFile,
        relativeTarget: join(entry.name, "SKILL.md"),
      });
    } else if (entry.isFile() && entry.name.endsWith(".md") && entry.name.toLowerCase() !== "readme.md") {
      const skillFile = join(skillsDir, entry.name);
      const content = readFileSync(skillFile, "utf8");
      const meta = parseFrontmatter(content);
      skills.push({
        name: meta.name || entry.name.replace(/\.md$/i, ""),
        description: meta.description || "",
        filePath: skillFile,
        relativeTarget: entry.name,
      });
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name));
  return skills;
}

function handleListCommand(skills, rest, io) {
  if (rest.length > 1 || (rest.length === 1 && rest[0] !== "--json")) {
    io.stderr.write(
      `Unexpected argument "${rest[0] === "--json" ? rest[1] : rest[0]}" for list.\nUsage: ${COMMAND} list [--json]\n`,
    );
    return 1;
  }
  if (rest[0] === "--json") {
    const payload = skills.map(({ name, description }) => ({ name, description }));
    io.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }
  const pad = skills.reduce((max, s) => Math.max(max, s.name.length), 0);
  for (const skill of skills) {
    const desc = skill.description ? `  ${skill.description}` : "";
    io.stdout.write(`${skill.name.padEnd(pad)}${desc}\n`);
  }
  return 0;
}

function handlePrintCommand(skills, rest, io) {
  const name = rest[0];
  if (!name) {
    io.stderr.write(`Missing skill name.\nUsage: ${COMMAND} print <name>\n`);
    return 1;
  }
  if (rest.length > 1) {
    io.stderr.write(`Unexpected argument "${rest[1]}" for print.\nUsage: ${COMMAND} print <name>\n`);
    return 1;
  }
  const skill = skills.find((s) => s.name === name);
  if (!skill) {
    const available = skills.map((s) => s.name).join(", ");
    io.stderr.write(`Unknown skill "${name}". Available skills: ${available}\n`);
    return 1;
  }
  io.stdout.write(readFileSync(skill.filePath, "utf8"));
  return 0;
}

function handleInstallCommand(skills, rest, io) {
  if (rest.length > 1) {
    io.stderr.write(`Unexpected argument "${rest[1]}" for install.\nUsage: ${COMMAND} install [targetDir]\n`);
    return 1;
  }
  if (rest[0]?.startsWith("-")) {
    io.stderr.write(`Unknown option "${rest[0]}" for install.\nUsage: ${COMMAND} install [targetDir]\n`);
    return 1;
  }
  const targetDir = resolve(io.cwd, rest[0] || DEFAULT_INSTALL_DIR);
  if (existsSync(targetDir) && !statSync(targetDir).isDirectory()) {
    io.stderr.write(`Install target is not a directory: ${targetDir}\n`);
    return 1;
  }
  mkdirSync(targetDir, { recursive: true });
  for (const skill of skills) {
    const destPath = join(targetDir, skill.relativeTarget);
    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(skill.filePath, destPath);
  }
  io.stdout.write(`Installed ${skills.length} Honua SDK skills into ${targetDir}\n`);
  for (const skill of skills) {
    io.stdout.write(`  - ${skill.name} (${skill.relativeTarget})\n`);
  }
  return 0;
}

export function runSkillsCli(args, options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const cwd = options.cwd ?? process.cwd();
  const [command, ...rest] = args;

  if (!command || isHelpFlag(command)) {
    stdout.write(`${USAGE}\n`);
    return 0;
  }
  if ((command === "list" || command === "print" || command === "install") && rest.some(isHelpFlag)) {
    stdout.write(`${USAGE}\n`);
    return 0;
  }

  const io = { cwd, stdout, stderr };
  const skills = discoverSkills(resolveSkillsDir(options.skillsDir));
  if (command === "list") return handleListCommand(skills, rest, io);
  if (command === "print") return handlePrintCommand(skills, rest, io);
  if (command === "install") return handleInstallCommand(skills, rest, io);

  stderr.write(`Unknown command "${command}".\n\n${USAGE}\n`);
  return 1;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(SCRIPT_PATH);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  try {
    process.exitCode = runSkillsCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
