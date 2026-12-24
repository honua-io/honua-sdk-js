import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { run } from "../lib/cli.mjs";
import { TEMPLATES } from "../lib/templates.mjs";

const TEMPLATE_ROOT = join(import.meta.dirname, "../templates");
const newFolder = () => mkdtempSync(join(tmpdir(), "create-honua-app-"));

function scaffold(argv: string[], cwd = newFolder()) {
  const output = { stdout: "", stderr: "" };
  const into = (name: "stdout" | "stderr") => ({
    write: (text: string) => {
      output[name] += text;
      return true;
    },
  });
  const code = run(argv, { cwd, stdout: into("stdout"), stderr: into("stderr") } as never);
  return { code, cwd, ...output };
}

it.each(TEMPLATES.map(({ id }) => id))("makes a named application from %s with the versions of the template", (id) => {
  const { code, cwd, stdout } = scaffold(["My-Map", "--template", id]);
  expect(code).toBe(0);
  expect(stdout).toContain("cd My-Map\n  npm install\n  npm run dev");
  const manifest = JSON.parse(readFileSync(join(cwd, "My-Map/package.json"), "utf8"));
  const template = JSON.parse(readFileSync(join(TEMPLATE_ROOT, id, "package.json"), "utf8"));
  expect(manifest).toEqual({ ...template, name: "my-map" });
  expect(existsSync(join(cwd, "My-Map/public/operations-areas.geojson"))).toBe(true);
  expect(existsSync(join(cwd, "My-Map/.gitignore"))).toBe(true);
  expect(existsSync(join(cwd, "My-Map/.stackblitzrc"))).toBe(false);
});

it("does not write into a folder with files unless told to", () => {
  const cwd = newFolder();
  mkdirSync(join(cwd, "app"));
  writeFileSync(join(cwd, "app/notes.txt"), "mine");
  expect(scaffold(["app"], cwd)).toMatchObject({ code: 1, stderr: expect.stringContaining("is not empty") });
  expect(existsSync(join(cwd, "app/package.json"))).toBe(false);
  expect(scaffold(["app", "--force"], cwd).code).toBe(0);
  expect(readFileSync(join(cwd, "app/notes.txt"), "utf8")).toBe("mine");
});

it.each([
  [["app", "--template", "none"], 'Unknown template "none"'],
  [["app", "other"], "Unexpected extra argument: other"],
  [["app", "--sdk-version", "1.0.0"], "--sdk-version"],
  [["-bad name"], "Unknown option"],
  [["bad name"], "not a valid npm package name"],
])("refuses %j and makes nothing", (argv, message) => {
  const { code, cwd, stderr } = scaffold(argv);
  expect({ code, stderr }).toMatchObject({ code: 1, stderr: expect.stringContaining(message) });
  expect(existsSync(join(cwd, "app"))).toBe(false);
});
