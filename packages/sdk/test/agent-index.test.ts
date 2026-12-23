import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { findDeadLinks, findUnknownNames, importsIn } from "../../../scripts/lib/agent-index.mjs";

const FILES = "https://github.com/honua-io/honua-sdk-js/blob/trunk/";

it("finds links to files that the repository does not have and links to other places", () => {
  const root = mkdtempSync(join(tmpdir(), "honua-index-"));
  try {
    writeFileSync(join(root, "README.md"), "");
    const text = `[a](${FILES}README.md) [b](${FILES}docs/gone.md) [c](docs/relative.md)`;
    expect(findDeadLinks(text, root)).toEqual([`${FILES}docs/gone.md`, "docs/relative.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("turns every import of the index into code that a compiler checks", () => {
  const code = importsIn('- `import { a, b } from "one"`: First.\n- `import { a } from "two"`: Second.');
  expect(code).toBe(
    'import { a as i0_a, b as i0_b } from "one";\nvoid [i0_a,i0_b];\nimport { a as i1_a } from "two";\nvoid [i1_a];',
  );
  expect(() => importsIn("no import here")).toThrow("names no import");
});

it("finds calls and errors in hand-written text that the packages do not have", () => {
  const text = "Use `client.layer(service)` or `client.gone()`. It throws a `HonuaGoneError`, not `HonuaError`.";
  expect(findUnknownNames(text, new Set(["layer", "HonuaError"]))).toEqual(["gone", "HonuaGoneError"]);
});
