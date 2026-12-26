import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { SKILLS_COMMAND, findUnnamedSkillsCommands } from "../../../scripts/lib/skills-command.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const CLI_PATH = resolve(ROOT, "packages/sdk/bin/honua-skills.mjs");
const EXPECTED_SKILLS = [
  "build-a-dashboard",
  "build-a-map-app",
  "connect-data",
  "interactive-gis-apps",
  "migrate-a-map-app",
] as const;

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "honua-skills-cli-"));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: readonly string[], cwd = ROOT): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const execErr = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: execErr.status ?? 1,
      stdout: execErr.stdout ?? "",
      stderr: execErr.stderr ?? "",
    };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("honua-skills CLI", () => {
  it("lists all bundled skills with descriptions", () => {
    const res = runCli(["list"]);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe("");

    const lines = res.stdout.trim().split(/\r?\n/);
    expect(lines).toHaveLength(EXPECTED_SKILLS.length);
    for (const skill of EXPECTED_SKILLS) {
      const line = lines.find((l) => l.startsWith(skill));
      expect(line, `missing skill "${skill}" in list output`).toBeDefined();
      expect(line?.slice(skill.length).trim().length).toBeGreaterThan(20);
    }
  });

  it("prints exact markdown content for a known skill", () => {
    const res = runCli(["print", "build-a-map-app"]);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe("");

    const expected = readFileSync(resolve(ROOT, "skills/build-a-map-app/SKILL.md"), "utf8");
    expect(res.stdout).toBe(expected);
  });

  it("installs all skills into an explicit target directory", () => {
    const dir = createTempDir();
    const target = join(dir, "custom-skills");

    const res = runCli(["install", target]);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe("");
    expect(res.stdout).toContain(`Installed ${EXPECTED_SKILLS.length} Honua SDK skills into ${target}`);

    for (const skill of EXPECTED_SKILLS) {
      const installedPath = join(target, skill, "SKILL.md");
      expect(existsSync(installedPath), `expected ${installedPath} to exist`).toBe(true);
      const actual = readFileSync(installedPath, "utf8");
      const source = readFileSync(resolve(ROOT, "skills", skill, "SKILL.md"), "utf8");
      expect(actual).toBe(source);
    }
  });

  it("installs skills into default .agents/skills/honua-sdk-js/ when targetDir is omitted", () => {
    const dir = createTempDir();

    const res = runCli(["install"], dir);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe("");

    const defaultTarget = join(dir, ".agents/skills/honua-sdk-js");
    for (const skill of EXPECTED_SKILLS) {
      expect(existsSync(join(defaultTarget, skill, "SKILL.md"))).toBe(true);
    }
  });

  it("returns a helpful error for unknown or missing skill names and unknown commands", () => {
    const unknownSkill = runCli(["print", "nonexistent-skill"]);
    expect(unknownSkill.status).toBe(1);
    expect(unknownSkill.stderr).toContain('Unknown skill "nonexistent-skill"');
    expect(unknownSkill.stderr).toContain("build-a-map-app");

    const missingName = runCli(["print"]);
    expect(missingName.status).toBe(1);
    expect(missingName.stderr).toContain("Missing skill name");

    const unknownCmd = runCli(["frobnicate"]);
    expect(unknownCmd.status).toBe(1);
    expect(unknownCmd.stderr).toContain('Unknown command "frobnicate"');
  });

  it("prints usage when invoked with help or no arguments", () => {
    const noArgs = runCli([]);
    expect(noArgs.status).toBe(0);
    expect(noArgs.stdout).toContain("Usage: npx --package @honua/sdk honua-skills <command> [args]");

    const help = runCli(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("install [targetDir]");
  });
});

describe("honua-skills CLI flags and edge cases", () => {
  it("supports list --json and rejects unexpected arguments or unknown flags", () => {
    const jsonRes = runCli(["list", "--json"]);
    expect(jsonRes.status).toBe(0);
    expect(jsonRes.stderr).toBe("");
    const parsed = JSON.parse(jsonRes.stdout) as Array<{ name: string; description: string }>;
    expect(parsed.map((item) => item.name)).toEqual([...EXPECTED_SKILLS]);
    expect(parsed.every((item) => item.description.length > 20)).toBe(true);

    const listExtra = runCli(["list", "unexpected"]);
    expect(listExtra.status).toBe(1);
    expect(listExtra.stderr).toContain('Unexpected argument "unexpected" for list');

    const printExtra = runCli(["print", "connect-data", "extra"]);
    expect(printExtra.status).toBe(1);
    expect(printExtra.stderr).toContain('Unexpected argument "extra" for print');

    const installExtra = runCli(["install", "target", "extra"]);
    expect(installExtra.status).toBe(1);
    expect(installExtra.stderr).toContain('Unexpected argument "extra" for install');

    const installFlag = runCli(["install", "--bad-flag"]);
    expect(installFlag.status).toBe(1);
    expect(installFlag.stderr).toContain('Unknown option "--bad-flag" for install');
  });
});

describe("honua-skills CLI subcommand help and install errors", () => {
  it("prints help for subcommand --help without creating directories or reporting unknown skills", () => {
    const dir = createTempDir();

    const installHelp = runCli(["install", "--help"], dir);
    expect(installHelp.status).toBe(0);
    expect(installHelp.stdout).toContain("Usage: npx --package @honua/sdk honua-skills <command> [args]");
    expect(existsSync(join(dir, "--help"))).toBe(false);

    const printHelp = runCli(["print", "-h"], dir);
    expect(printHelp.status).toBe(0);
    expect(printHelp.stdout).toContain("print <name>");

    const listHelp = runCli(["list", "--help"], dir);
    expect(listHelp.status).toBe(0);
    expect(listHelp.stdout).toContain("list [--json]");
  });

  it("fails cleanly when install target is an existing file", () => {
    const dir = createTempDir();
    const fileTarget = join(dir, "not-a-dir");
    execFileSync(process.execPath, [
      "-e",
      `import('node:fs').then(fs => fs.writeFileSync(${JSON.stringify(fileTarget)}, 'x'))`,
    ]);

    const res = runCli(["install", fileTarget]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(`Install target is not a directory: ${fileTarget}`);
    expect(res.stderr).not.toContain("EEXIST");
  });
});

describe("skills command text", () => {
  it.each([
    "npx honua-skills list",
    "npx -y honua-skills install",
    "npm exec honua-skills",
    "pnpm dlx honua-skills print",
    "yarn exec honua-skills",
    "honua-skills list",
    "honua-skills -h",
    "npx --package @honua/other honua-skills list",
  ])("rejects %s", (command) => {
    expect(findUnnamedSkillsCommands(`Run \`${command}\` now.`)).toEqual([command]);
  });

  it("accepts the SDK package form and plain mentions of the CLI", () => {
    const text = `The \`honua-skills\` CLI ships in the SDK.\n${SKILLS_COMMAND} list   # list bundled skills\n`;
    expect(findUnnamedSkillsCommands(text)).toEqual([]);
  });
});
