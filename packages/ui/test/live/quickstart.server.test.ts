import { readFileSync } from "node:fs";
import type { HonuaExplorationElement } from "@honua/ui";
import { afterAll, beforeAll, expect, it } from "vitest";
import { extractFencedBlocks } from "../../../../scripts/lib/skill-snippets.mjs";
import { LAYERS, SERVICE, environment, expected, storedCount } from "../../../sdk/test/live/environment.js";
import { trafficSettles } from "../browser/open-page.js";
import { type SnippetPages, prepareSnippetPages } from "./skill-page.js";

/** The quickstart of the README runs here as it is written, only against the seeded server and its fields. */
const README = new URL("../../../../README.md", import.meta.url);
const [, QUICKSTART] = /^## Quickstart$([\s\S]*?)^Register /m.exec(readFileSync(README, "utf8"))!;
const LAYER = LAYERS.points_50k;
const { proxyUrl } = environment;
const SEEDED: Readonly<Record<string, string>> = {
  "https://demo.honua.io": proxyUrl,
  "maui-parcels/1": `${SERVICE}/${LAYER}`,
  '"maui-parcels", 1': `"${SERVICE}", ${LAYER}`,
  '["2", "3"]': '["group-2", "group-3"]',
  "-156.34,20.80": "-158.2,21.3",
  "[-156.34, 20.8]": "[-158.2, 21.3]",
  tmk_txt: "name",
  taxacres: "amount",
  zone: "category",
};
const CATEGORIES = expected.layers.points_50k.groups.length;

declare global {
  var runQuickstart: () => Promise<unknown>;
}

let pages: SnippetPages;
let html: string;

function toSeeded(text: string): string {
  let seeded = text;
  for (const [documented, stored] of Object.entries(SEEDED)) seeded = seeded.replaceAll(documented, stored);
  return seeded;
}

beforeAll(async () => {
  for (const name of Object.keys(SEEDED)) expect(QUICKSTART).toContain(name);
  const blocks = extractFencedBlocks(toSeeded(QUICKSTART));
  expect(blocks.map(({ lang }) => lang)).toEqual(["html", "ts"]);
  html = blocks[0].code;
  pages = await prepareSnippetPages(new URL(proxyUrl).origin, {
    read: () => [{ name: "readme", text: QUICKSTART, blocks }],
    script: ([file]) => `
      import * as honua from "@honua/ui";
      import "maplibre-gl/dist/maplibre-gl.css";
      honua.defineHonuaElements();
      Object.assign(globalThis, { honua, runQuickstart: () => import("./${file}") });`,
  });
}, 300_000);
afterAll(() => pages?.close());

it("shows the dashboard of the quickstart with the rows of the layer", async () => {
  const { page, problems } = await pages.open();
  await trafficSettles(page, () =>
    page.evaluate((body) => {
      document.body.innerHTML = `<div style="height: 700px">${body}</div>`;
    }, html),
  );
  const shown = await page.locator("honua-exploration").evaluate((element) => {
    const snapshot = (element as HonuaExplorationElement).context.getSnapshot();
    return { error: snapshot.error, rows: snapshot.features.length };
  });
  expect(shown.error).toBeFalsy();
  expect(shown.rows).toBeGreaterThan(0);
  const inView = await page.locator("honua-indicator .honua-kpi-value").first().innerText();
  expect(Number(inView.replaceAll(",", ""))).toBeGreaterThan(0);
  const chart = await page.locator("honua-chart").innerText();
  expect(chart.match(/group-\d/g)).toHaveLength(CATEGORIES);
  expect(await page.locator("honua-exploration .honua-error, honua-exploration [role=alert]").count()).toBe(0);
  expect(problems).toEqual([]);
  await page.close();
});

it("queries and draws the rows that the script of the quickstart asks for", async () => {
  const { page, problems } = await pages.open();
  const lines: string[] = [];
  page.on("console", (message) => lines.push(message.text()));
  await page.evaluate(async () => {
    document.body.innerHTML = '<div id="map" style="width: 800px; height: 500px"></div>';
    await runQuickstart();
  });
  const matching = await storedCount("points_50k", "amount >= 5 AND category IN ('group-2', 'group-3')");
  expect(lines).toEqual([
    `Loaded ${SERVICE}:${LAYER}`,
    expect.stringMatching(new RegExp(`^${Math.min(200, matching)} \\d+(\\.\\d+)?$`)),
  ]);
  expect(problems).toEqual([]);
  await page.close();
});
