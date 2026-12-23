import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const FENCE = /^```([\w-]*)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm;

/** Every fenced block of a Markdown text with its language and the line on which its code starts. */
export function extractFencedBlocks(markdown) {
  return [...markdown.matchAll(FENCE)].map(({ 1: lang, 2: code, index }) => ({
    lang: lang.toLowerCase(),
    code,
    line: markdown.slice(0, index).split("\n").length + 1,
  }));
}

/** Every skill in a directory, with its text and its code. */
export function readSkills(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort()
    .map((name) => {
      const text = readFileSync(join(directory, name, "SKILL.md"), "utf8");
      return { name, text, blocks: extractFencedBlocks(text) };
    });
}
