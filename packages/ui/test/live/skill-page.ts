import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HonuaClient, MountedMap } from "@honua/sdk";
import { type Browser, type Page, chromium } from "@playwright/test";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import { readSkills } from "../../../../scripts/lib/skill-snippets.mjs";
import { prepareConsumer } from "../../../../scripts/prepare-consumer.mjs";
import { openPage } from "../browser/open-page.js";

interface FencedBlock {
  readonly lang: string;
  readonly code: string;
  readonly line: number;
}
export interface Skill {
  readonly name: string;
  readonly text: string;
  readonly blocks: readonly FencedBlock[];
}

const PEERS = ["maplibre-gl", "react", "react-dom", "@types/react", "@types/react-dom"];
const STRICT = ["--strict", "--noEmit", "--target", "esnext", "--module", "esnext", "--moduleResolution", "bundler"];

const isScript = ({ lang }: FencedBlock) => lang === "ts" || lang === "tsx";

const BASEMAP_TILES = "https://tiles.openfreemap.org/";

/** The basemap of a mounted map has tiles without places, so that no test depends on another server. */
async function serveEmptyBasemap(page: Page): Promise<void> {
  await page.route(`${BASEMAP_TILES}**`, (route) =>
    route.request().url() === `${BASEMAP_TILES}planet`
      ? route.fulfill({ json: { tilejson: "3.0.0", tiles: [`${BASEMAP_TILES}{z}/{x}/{y}.pbf`] } })
      : route.fulfill({ status: 204 }),
  );
}

/** The page offers what the snippets export as `skills`, and remembers which exports a test used. */
const skillScript = (modules: readonly string[]) => `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createHonua, filter } from "@honua/sdk";
import * as ui from "@honua/ui";
import "maplibre-gl/dist/maplibre-gl.css";
${modules.map((module, index) => `import * as m${index} from "./${module}";`).join("\n")}
const exported = {};
for (const module of [${modules.map((_, index) => `m${index}`)}]) {
  for (const [name, value] of Object.entries(module)) {
    if (name in exported) throw new Error("Two snippets export " + name);
    exported[name] = value;
  }
}
const used = new Set();
const skills = new Proxy(exported, { get(all, name) {
  if (!(name in all)) throw new Error("No snippet exports " + String(name));
  used.add(name);
  return all[name];
} });
Object.assign(globalThis, {
  honua: { createHonua, filter, ...ui },
  skills,
  skillExports: { all: Object.keys(exported), used },
  render: (element, component, props) => createRoot(element).render(createElement(component, props)),
});
`;

declare global {
  var skills: Record<string, (...input: any[]) => any>;
  var skillExports: { readonly all: readonly string[]; readonly used: ReadonlySet<string> };
  var render: (element: Element, component: unknown, props: object) => void;
  var honua: { readonly filter: typeof import("@honua/sdk").filter };
  var client: HonuaClient;
  var mounted: MountedMap;
  var seen: unknown[];
  var stop: AbortController;
}

export interface SnippetPages {
  /** The texts whose code the page holds. */
  readonly skills: readonly Skill[];
  open(): Promise<{ page: Page; problems: string[] }>;
  close(): Promise<void>;
}

/** Write each snippet to its own file and compile them all. Returns the files. */
function compileSnippets(directory: string, skills: readonly Skill[]): string[] {
  mkdirSync(join(directory, "snippets"));
  const files = skills.flatMap(({ name, blocks }) =>
    blocks.filter(isScript).map(({ lang, code, line }) => {
      const file = `snippets/${name}-line-${line}.${lang}`;
      writeFileSync(join(directory, file), code);
      return file;
    }),
  );
  const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));
  const compiled = spawnSync(process.execPath, [tsc, ...STRICT, "--jsx", "react-jsx", ...files], {
    cwd: directory,
    encoding: "utf8",
  });
  if (compiled.status !== 0) throw new Error(`The snippets do not compile:\n${compiled.stdout}${compiled.stderr}`);
  return files;
}

interface SnippetSource {
  /** Read the texts, given the place of the packed SDK. */
  readonly read: (sdk: string) => readonly Skill[];
  /** The script of the page, given the files of its snippets. */
  readonly script: (files: readonly string[]) => string;
}

/** Compile the code of texts against the packed packages and bundle it for a browser. */
export async function prepareSnippetPages(origin: string, { read, script }: SnippetSource): Promise<SnippetPages> {
  const directory = mkdtempSync(join(tmpdir(), "honua-snippets-"));
  let browser: Browser | undefined;
  const close = async () => {
    await browser?.close();
    rmSync(directory, { recursive: true, force: true });
  };
  try {
    prepareConsumer(directory, ["sdk", "ui"], PEERS);
    execFileSync("npm", ["ci", "--ignore-scripts", "--offline"], { cwd: directory, stdio: "pipe" });
    const skills = read(join(directory, "node_modules/@honua/sdk"));
    const files = compileSnippets(directory, skills);
    const entry = join(directory, "page.js");
    writeFileSync(entry, script(files));
    const outDir = join(directory, "page");
    await bundlePage({ entry, root: directory, outDir });
    browser = await chromium.launch();
    const opened = browser;
    const open = async () => {
      const result = await openPage(opened, origin, outDir);
      await serveEmptyBasemap(result.page);
      return result;
    };
    return { skills, open, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** The skills of the packed SDK. */
export const prepareSkillPages = (origin: string): Promise<SnippetPages> =>
  prepareSnippetPages(origin, { read: (sdk) => readSkills(join(sdk, "skills")), script: skillScript });
