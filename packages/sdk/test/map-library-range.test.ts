import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const readText = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const readJson = (path: string) => JSON.parse(readText(path));

/** The first releases of each major version that clean attribution text with an allow-list. */
const FIRST_RELEASES = ["5.24.1", "6.11.1"];
const range = FIRST_RELEASES.map((version) => `^${version}`).join(" || ");
const numbersOf = (version: string) => version.split(".").map(Number);

function isInRange(version: string): boolean {
  const [major, ...rest] = numbersOf(version);
  return FIRST_RELEASES.map(numbersOf).some(([firstMajor, ...first]) => {
    const [minor, patch] = rest.map((part, index) => part - first[index]);
    return major === firstMajor && (minor > 0 || (minor === 0 && patch >= 0));
  });
}

it.each(["sdk", "ui"])("%s supports map libraries that clean attribution text with an allow-list", (name) => {
  expect(readJson(`packages/${name}/package.json`).peerDependencies["maplibre-gl"]).toBe(range);
});

it("the README and the starter templates name such a map library", () => {
  const [, documented, recommended] =
    /`maplibre-gl` \| `(.+?)` \(recommended `\^(.+?)`\)/.exec(readText("README.md")) ?? [];
  expect(documented?.replaceAll("\\", "")).toBe(range);
  expect(isInRange(recommended)).toBe(true);
  for (const template of ["vanilla-ts", "react-ts"]) {
    const { dependencies } = readJson(`packages/create-honua-app/templates/${template}/package.json`);
    expect(isInRange(dependencies["maplibre-gl"])).toBe(true);
  }
});
