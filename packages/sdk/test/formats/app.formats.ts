import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "@playwright/test";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import { prepareConsumer } from "../../../../scripts/prepare-consumer.mjs";
import { type FileServer, startFileServer } from "./file-server.js";
import { FIXTURES, PLACES } from "./places.js";

const pageHtml = (script: string) => `<!doctype html>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="page.css">
<script type="module" src="${script}"></script>
<body><div id="map" style="width: 600px; height: 400px"></div></body>`;

/** The map library runs this file in a worker. Esbuild does not find it by itself, so an application names it. */
const MAP_WORKER = "maplibre-gl/dist/maplibre-gl-worker";

const BUNDLERS = {
  vite: (root: string, outDir: string) => bundlePage({ entry: join(root, "page.ts"), root, outDir }),
  esbuild: (root: string, outdir: string) =>
    build({
      entryPoints: [
        { in: "page.ts", out: "page" },
        { in: `${MAP_WORKER}.mjs`, out: MAP_WORKER },
      ],
      outExtension: { ".js": ".mjs" },
      absWorkingDir: root,
      outdir,
      bundle: true,
      splitting: true,
      format: "esm",
      logLevel: "error",
    }),
};
const bundlers = Object.keys(BUNDLERS) as (keyof typeof BUNDLERS)[];
const LIBRARIES = ["flatgeobuf", "geotiff", "hyparquet", "pmtiles"];

const directory = mkdtempSync(join(tmpdir(), "honua-app-"));
const pages = join(directory, "pages");
let server: FileServer;
let browser: Browser;

/** Install the packed SDK with the map library and the given libraries, and bundle one application with each bundler. */
async function buildApplication(name: string, libraries: readonly string[]) {
  const root = join(directory, name);
  mkdirSync(root);
  prepareConsumer(root, ["sdk"], ["maplibre-gl", ...libraries]);
  execFileSync("npm", ["ci", "--ignore-scripts", "--offline"], { cwd: root });
  copyFileSync(join(import.meta.dirname, "app/main.ts"), join(root, "page.ts"));
  for (const bundler of bundlers) {
    const output = join(pages, bundler, name);
    await BUNDLERS[bundler](root, output);
    writeFileSync(join(output, "index.html"), pageHtml(bundler === "vite" ? "page.js" : "page.mjs"));
  }
}

beforeAll(async () => {
  await buildApplication("with", LIBRARIES);
  await buildApplication("without", []);
  server = await startFileServer({ pages, files: FIXTURES });
  browser = await chromium.launch();
}, 180_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  rmSync(directory, { recursive: true, force: true });
});

async function readFile(application: string, name: string) {
  const page = await browser.newPage();
  try {
    await page.goto(`${server.origin}/pages/${application}/index.html`);
    await page.waitForFunction(() => "readFile" in globalThis);
    return await page.evaluate(([folder, file]) => readFile(folder, file), [`${server.origin}/files`, name] as const);
  } finally {
    await page.close();
  }
}

describe.each(bundlers)("an application bundled with %s", (bundler) => {
  it.each([
    ["places-wkb.parquet", PLACES.length],
    ["places.fgb", 3],
    ["places.pmtiles", 3],
    ["quarters.tif", [255, 255, 255, 255]],
  ])("shows %s with the installed libraries", async (name, content) => {
    expect(await readFile(`${bundler}/with`, name)).toEqual(content);
  });

  it.each([
    ["places-wkb.parquet", "hyparquet"],
    ["places.fgb", "flatgeobuf"],
    ["places.pmtiles", "pmtiles"],
    ["quarters.tif", "geotiff"],
  ])("names the library to install for %s", async (name, library) => {
    expect(await readFile(`${bundler}/without`, name)).toContain(`npm install ${library}`);
  });
});
