import { execFileSync } from "node:child_process";
import type { HonuaClient, MountedMap } from "@honua/sdk";
import type { ExplorationContext, HonuaExplorationElement } from "@honua/ui";
import type { HonuaEditorElement } from "@honua/ui/editor";
import type { Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, onTestFinished } from "vitest";
import {
  LAYERS,
  SERVICE,
  environment,
  expected,
  layerUrl,
  resetData,
  storedCount,
  storedRows,
} from "../../../sdk/test/live/environment.js";
import { type SkillPages, prepareSkillPages } from "./skill-page.js";

/** Every snippet of every skill runs here, from the packed packages, against the seeded server. */
declare const skills: Record<string, (...input: any[]) => any>;
declare const skillExports: { readonly all: readonly string[]; readonly used: ReadonlySet<string> };
declare const render: (element: Element, component: unknown, props: object) => void;
declare const honua: { readonly filter: typeof import("@honua/sdk").filter };
declare global {
  var client: HonuaClient;
  var mounted: MountedMap;
  var seen: unknown[];
  var stop: AbortController;
}

const { proxyUrl, apiKey } = environment;
const POINTS = LAYERS.points_50k;
const { count: ROWS, amountSum: TOTAL, groups: GROUPS } = expected.layers.points_50k;
const GROUP_3 = GROUPS.find(({ category }: { category: string }) => category === "group-3");
const HIGH_AMOUNT = 900;
const PLACEHOLDERS: Record<string, string> = {
  HONUA_URL: proxyUrl,
  "SERVICE/LAYER_ID": `${SERVICE}/${POINTS}`,
  CATEGORY_FIELD: "category",
  NUMBER_FIELD: "amount",
  NAME_FIELD: "name",
  NUMBER: String(HIGH_AMOUNT),
};
const thousands = (value: number) => value.toLocaleString("en-US");

let pages: SkillPages;
let page: Page;
let problems: string[];
let refusedAddresses: string[];
const usedExports = new Set<string>();
const shownHtml = new Set<string>();

const blocksIn = (lang: string) =>
  pages.skills.flatMap(({ name, blocks }) =>
    blocks.filter((block) => block.lang === lang).map((b) => ({ name, ...b })),
  );

/** The HTML of a skill with the names of the seeded server in place of the words in capitals. */
function htmlOf(skill: string): string {
  const [block, ...others] = blocksIn("html").filter(({ name }) => name === skill);
  if (!block || others.length) throw new Error(`Expected one HTML block in ${skill}`);
  shownHtml.add(skill);
  const names = Object.keys(PLACEHOLDERS).join("|");
  const html = block.code.replace(new RegExp(`\\b(?:${names})\\b`, "g"), (name) => PLACEHOLDERS[name]);
  expect(html).not.toMatch(/\b[A-Z]+_[A-Z_]+\b/);
  return html;
}
const show = (html: string) =>
  page.evaluate((body) => {
    document.body.innerHTML = body;
  }, html);
const textOf = (selector: string) => page.locator(selector).first();
const indicator = (label: string) => page.locator(`honua-indicator[label="${label}"] .honua-kpi-value`).first();
const elementsReport = () =>
  page.locator("honua-exploration .honua-error, honua-exploration [role=alert]").allInnerTexts();

/** The console reports every refused request. Accept these reports only for the addresses that a test expects. */
function expectOnlyRefusals(address: RegExp): void {
  const reports = problems.filter((problem) => problem.includes("Failed to load resource"));
  expect(refusedAddresses.filter((refused) => !address.test(refused))).toEqual([]);
  expect(refusedAddresses).toHaveLength(reports.length);
  expect(reports.length).toBeGreaterThan(0);
  problems.splice(0, problems.length, ...problems.filter((problem) => !reports.includes(problem)));
}

beforeAll(async () => {
  resetData();
  pages = await prepareSkillPages(new URL(proxyUrl).origin);
}, 300_000);
afterAll(async () => {
  await pages?.close();
  resetData();
});
beforeEach(async () => {
  ({ page, problems } = await pages.open());
  refusedAddresses = [];
  page.on("response", (response) => {
    if (response.status() >= 400) refusedAddresses.push(response.url());
  });
  await page.evaluate(
    ([url, key]) => {
      globalThis.client = skills.signIn(url, key);
      globalThis.seen = [];
    },
    [proxyUrl, apiKey],
  );
});
afterEach(async () => {
  for (const name of await page.evaluate(() => [...skillExports.used])) usedExports.add(name);
  await page.close();
  expect(problems).toEqual([]);
});

it("connect-data: the commands list the service and its Layers", () => {
  const env = { ...process.env, HONUA_URL: proxyUrl, HONUA_API_KEY: apiKey, SERVICE };
  const commands = blocksIn("bash").flatMap(({ code }) => code.trim().split("\n"));
  const installs = commands.filter((command) => command.startsWith("npm install "));
  expect(installs).toHaveLength(pages.skills.length);
  for (const install of installs) {
    expect(["@honua/sdk", "@honua/ui", "maplibre-gl"]).toEqual(expect.arrayContaining(install.split(" ").slice(2)));
  }
  const [services, layers, ...unknown] = commands
    .filter((command) => !installs.includes(command))
    .map((command) => JSON.parse(execFileSync("bash", ["-c", command], { env, encoding: "utf8" })));
  expect(unknown).toEqual([]);
  expect(services.services.map(({ name }: { name: string }) => name)).toContain(SERVICE);
  expect(layers.layers).toContainEqual(expect.objectContaining({ id: POINTS, name: "points_50k" }));
});

it("connect-data: inspects, reads every row and totals the whole Layer", async () => {
  const read = await page.evaluate(
    async ([service, id]) => {
      const { layer, metadata } = await skills.inspectLayer(client, service, id);
      const rows = await skills.readEveryRow(layer);
      const some = await skills.readEveryRow(layer, skills.inCategoryFrom("category", "group-3", "amount", 900));
      return {
        fields: metadata.fields.map(({ name }: { name: string }) => name),
        canEdit: metadata.capabilities.edit,
        ids: new Set(rows.map(({ id }: { id: number }) => id)).size,
        total: rows.reduce((sum: number, { properties }: any) => sum + properties.amount, 0),
        some: some.length,
        groups: await skills.sumByCategory(layer, "category", "amount"),
      };
    },
    [SERVICE, POINTS] as const,
  );
  expect(read).toMatchObject({ canEdit: false, ids: ROWS, total: TOTAL });
  expect(read.fields).toEqual(expect.arrayContaining(["name", "category", "amount"]));
  expect(read.some).toBe(await storedCount("points_50k", "category = 'group-3' AND amount >= 900"));
  const byCategory = (a: { category: string }, b: { category: string }) => a.category.localeCompare(b.category);
  expect(read.groups.sort(byCategory)).toEqual(
    GROUPS.map(({ category, count, amountSum }: any) => ({ category, count, value: amountSum })),
  );
});

it("connect-data: saves edits, reports a refused one and sends kept ones", async () => {
  onTestFinished(resetData);
  const id = expected.layers.editable.firstRow.id;
  const result = await page.evaluate(
    async ([service, layerId, id]) => {
      const layer = client.layer(service, layerId);
      const change = (row: number, status: string) => ({
        updates: [{ type: "Feature", id: row, properties: { status } }],
      });
      const { committed } = await skills.saveEdits(layer, change(id, "closed"));
      const refused = await skills.saveEdits(layer, change(1, "closed")).catch((error: Error) => error.message);
      await skills.keepForLater(layer, change(id + 1, "kept"));
      const kept = JSON.stringify(localStorage);
      return { committed, refused, kept, waiting: await skills.sendKeptEdits(layer) };
    },
    [SERVICE, LAYERS.editable, id] as const,
  );
  expect(result).toMatchObject({
    committed: true,
    refused: expect.stringMatching(/^Nothing was saved: \w/),
    waiting: 0,
  });
  expect(result.kept).toMatch(/my-app:edits.*kept/);
  const rows = await storedRows("editable", `objectid IN (${id}, ${id + 1})`);
  expect(rows.map(({ attributes }) => attributes.status)).toEqual(["closed", "kept"]);
});

it("connect-data: says that this server has no places and no road network", async () => {
  const answers = await page.evaluate(async () => ({
    places: await skills.findPlaces(client, "Main Street").catch((error: Error) => error.message),
    areas: await skills.areasWithinReach(client, [-157.8, 21.3], [5, 10]),
  }));
  expect(answers).toEqual({ places: expect.stringMatching(/geocod|suggest service/i), areas: null });
  expectOnlyRefusals(/geocod|route|routing|suggest/i);
});

it("build-a-map-app: mounts a Layer, keeps the click handler, says what is missing and restyles", async () => {
  await show('<div id="map" style="width: 800px; height: 500px"></div>');
  const shown = await page.evaluate(
    async ([service, layerId]) => {
      const options = { service, layerId, nameField: "name", numberField: "amount" };
      const element = document.querySelector("#map");
      const missing = await skills
        .showLayer(client, element, { ...options, nameField: "title" })
        .catch((error: Error) => error.message);
      globalThis.mounted = await skills.showLayer(client, element, {
        ...options,
        onSelect: (feature: { id: number } | null) => seen.push(feature?.id ?? null),
      });
      return { missing, notice: skills.partialNotice(mounted), rows: mounted.loadedRows() };
    },
    [SERVICE, POINTS] as const,
  );
  expect(shown.missing).toMatch(/^No field title\. The Layer has .*\bname\b/);
  expect(shown.rows?.rowsTotal).toBe(ROWS);
  expect(shown.notice).toBe(`Showing ${shown.rows?.rowsLoaded} of ${ROWS} rows`);

  const spot = await page.evaluate(async () => {
    const map = mounted.map as import("maplibre-gl").Map;
    map.jumpTo({ center: [-157.8, 21.3], zoom: 15 });
    const canvas = map.getCanvas().getBoundingClientRect();
    const circles = map.getStyle().layers.filter(({ type }) => type === "circle");
    const drawn = () => map.queryRenderedFeatures({ layers: circles.map(({ id }) => id) });
    while (map.isMoving() || !drawn().length)
      await new Promise((resolve) => map.once("render", resolve).triggerRepaint());
    const [feature] = drawn();
    const { x, y } = map.project((feature.geometry as import("geojson").Point).coordinates as [number, number]);
    return { x: canvas.left + x, y: canvas.top + y };
  });
  await page.mouse.click(spot.x, spot.y);
  await page.waitForFunction(() => document.querySelector(".honua-popup"), null, { timeout: 10_000 });
  expect(await page.locator(".honua-popup").innerText()).toMatch(/point \d+/);
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(() => page.evaluate(() => seen)).toEqual([expect.any(Number), expect.any(Number)]);

  const filtered = await page.evaluate(async () => {
    const map = mounted.map as import("maplibre-gl").Map;
    const styles = skills.presetsFor("category", "amount").map((preset: import("@honua/sdk").VisualizationPreset) => {
      mounted.setVisualization(preset);
      const layers = map.getStyle().layers.filter((layer) => "source" in layer && layer.source === mounted.sourceId);
      return JSON.stringify(layers);
    });
    const total = new Promise((resolve) =>
      mounted.on("layer.loaded", ({ data }) => resolve(data.loadedRows.rowsTotal)),
    );
    skills.showCategory(mounted, "category", "group-3");
    return { styles: new Set(styles).size, total: await total };
  });
  expect(filtered).toEqual({ styles: 4, total: GROUP_3.count });
  await page.evaluate(() => mounted.dispose());
});

it("build-a-map-app: the elements show the Layer", async () => {
  await show(htmlOf("build-a-map-app"));
  await expect.poll(() => indicator("Rows").innerText()).toBe(thousands(ROWS));
  await expect.poll(() => textOf("honua-legend").innerText()).toMatch(/amount/i);
  expect(await elementsReport()).toEqual([]);
});

it("build-a-dashboard: the elements show whole-Layer totals", async () => {
  await show(htmlOf("build-a-dashboard"));
  await expect.poll(() => indicator("Rows").innerText()).toBe(thousands(ROWS));
  await expect.poll(() => indicator("Total").innerText()).toBe(thousands(TOTAL));
  await expect.poll(() => textOf("honua-chart").innerText()).toContain("group-3");
  await expect.poll(() => textOf("honua-feature-table").innerText()).toMatch(/point \d+[\s\S]*999/);
  const controls = page.locator("honua-exploration > div", { has: page.locator("honua-export") });
  expect(await controls.evaluate((panel) => getComputedStyle(panel).overflowY)).toBe("auto");
  expect(await elementsReport()).toEqual([]);
});

it("build-a-dashboard: a signed-in client gives the same totals to code and to React", async () => {
  const withoutAddress = htmlOf("build-a-dashboard").replace(/ (?:endpoint|source)="[^"]*"/g, "");
  await show(`${withoutAddress}<div id="react"></div>`);
  const totals = await page.evaluate(
    async ([service, layerId]) => {
      const exploration = document.querySelector("honua-exploration");
      const context: ExplorationContext = await skills.openDashboard(exploration, client, service, layerId);
      render(document.querySelector("#react")!, skills.DashboardTotal, { context, field: "amount" });
      const all = await skills.readTotal(context, "sum", "amount");
      skills.setDashboardFilter(context, "my-filter", honua.filter.eq("category", "group-3"));
      const some = await skills.readTotal(context, "sum", "amount");
      const count = await skills.readTotal(context, "count");
      return { all: all.value, some: some.value, count: count.value };
    },
    [SERVICE, POINTS] as const,
  );
  expect(totals).toEqual({ all: TOTAL, some: GROUP_3.amountSum, count: GROUP_3.count });
  const button = page.locator("#react button");
  await expect.poll(() => button.innerText()).toBe(thousands(GROUP_3.amountSum));
  await button.click();
  await expect.poll(() => button.innerText()).toBe(thousands(TOTAL));
});

it("build-a-dashboard: a Layer that does not exist is an error and not a total", async () => {
  await show("<honua-exploration></honua-exploration>");
  const message = await page.evaluate(
    (service) =>
      skills.openDashboard(document.querySelector("honua-exploration"), client, service, 1).then(
        () => "opened",
        (error: Error) => error.message,
      ),
    SERVICE,
  );
  expect(message).toMatch(/not found/i);
});

it("interactive-gis-apps: the story filters each step", async () => {
  await show(htmlOf("interactive-gis-apps"));
  await expect.poll(() => indicator("Rows in this step").innerText()).toBe(thousands(ROWS));
  await page.getByRole("button", { name: "Next" }).click();
  const high = await storedCount("points_50k", `amount >= ${HIGH_AMOUNT}`);
  await expect.poll(() => indicator("Rows in this step").innerText()).toBe(thousands(high));
  expect(await elementsReport()).toEqual([]);
});

it("interactive-gis-apps: follows live changes and reports an entry into a zone", async () => {
  onTestFinished(resetData);
  const { id, epsg4326: corners } = expected.layers.zones_utm.samples[0];
  const middle = [0, 1].map((axis) => corners.reduce((sum: number, corner: number[]) => sum + corner[axis], 0) / 4);
  await show("<honua-exploration></honua-exploration>");
  const state = () =>
    page.evaluate(() => {
      const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
      const { allFeatures, alerts } = exploration.context.getSnapshot();
      return { rows: allFeatures.length, lastAlert: alerts[0]?.title };
    });
  await page.evaluate(
    async ([service, layerId, zoneLayerId]) => {
      const zones = await skills.loadZones(client.layer(service, zoneLayerId));
      const { context } = document.querySelector("honua-exploration") as HonuaExplorationElement;
      globalThis.stop = new AbortController();
      const stream = skills.followLayer(client.layer(service, layerId), context, stop.signal);
      skills.alertOnEntry(stream, zones, context, "name");
    },
    [SERVICE, LAYERS.editable, LAYERS.zones_utm] as const,
  );
  await expect.poll(async () => (await state()).rows).toBe(expected.layers.editable.count);
  const moved = expected.layers.editable.firstRow;
  await page.evaluate(
    async ([service, layerId, row, coordinates]) => {
      const layer = client.layer(service, layerId);
      const geometry = { type: "Point", coordinates };
      await skills.saveEdits(layer, { updates: [{ type: "Feature", id: row, geometry, properties: {} }] });
      await skills.saveEdits(layer, { deletes: [row + 1] });
    },
    [SERVICE, LAYERS.editable, moved.id, middle] as const,
  );
  await expect
    .poll(state, { timeout: 30_000 })
    .toEqual({ rows: expected.layers.editable.count - 1, lastAlert: `${moved.name} entered zone ${id}` });
  await page.evaluate(() => stop.abort());
});

it("interactive-gis-apps: shows the selection in React and saves an edit", async () => {
  onTestFinished(resetData);
  await show('<honua-exploration><honua-editor></honua-editor></honua-exploration><div id="react"></div>');
  const { id, name } = expected.layers.editable.firstRow;
  const readOnly = await page.evaluate(
    async ([service, layerId, pointsId, id]) => {
      const { context } = document.querySelector("honua-exploration") as HonuaExplorationElement;
      const editor = document.querySelector("honua-editor") as HonuaEditorElement;
      const readOnly = await skills
        .connectEditor(editor, client.layer(service, pointsId))
        .catch((error: Error) => error.message);
      const layer = client.layer(service, layerId);
      await context.attachSource(layer);
      await skills.connectEditor(editor, layer);
      render(document.querySelector("#react")!, skills.SelectedName, { context, nameField: "name" });
      context.selectFeature(context.getSnapshot().allFeatures.find((feature) => feature.id === id)!);
      return readOnly;
    },
    [SERVICE, LAYERS.editable, POINTS, id] as const,
  );
  expect(readOnly).toContain("is read-only");
  const editor = page.locator("honua-editor");
  await expect
    .poll(() => editor.evaluate((element) => (element as HonuaEditorElement).draftProperties.name))
    .toBe(name);
  const outcome = await editor.evaluate(async (element) => {
    (element as HonuaEditorElement).setFieldValue("status", "reviewed");
    return (await (element as HonuaEditorElement).save()).outcome;
  });
  expect(outcome).toBe("saved");
  const [row] = await storedRows("editable", `objectid = ${id}`);
  expect(row.attributes).toMatchObject({ name, status: "reviewed" });
  await expect.poll(() => page.locator("#react button").innerText()).toBe(name);
  await page.locator("#react button").click();
  await expect.poll(() => page.locator("#react").innerText()).toBe("Select a feature.");
});

it("migrate-a-map-app: opens the old address and compares it with the new Layer", async () => {
  const compared = await page.evaluate(
    async ([url, service, layerId, otherId]) => {
      const missing = await skills.openByAddress(client, url, ["old_name"]).catch((error: Error) => error.message);
      const before = await skills.openByAddress(client, url, ["name", "amount"]);
      return {
        missing,
        same: await skills.compareLayers(before, client.layer(service, layerId), "amount"),
        other: (await skills.compareLayers(before, client.layer(service, otherId), "amount")).isSame,
      };
    },
    [layerUrl("points_50k"), SERVICE, POINTS, LAYERS.points_filtered] as const,
  );
  const totals = { count: ROWS, total: TOTAL };
  expect(compared).toEqual({
    missing: expect.stringContaining("has no field old_name"),
    same: { old: totals, current: totals, isSame: true },
    other: false,
  });
});

it("migrate-a-map-app: the elements count the rows in view", async () => {
  await show(htmlOf("migrate-a-map-app"));
  await expect.poll(() => indicator("Rows in view").innerText()).toMatch(/^[1-9][\d,]*$/);
  expect(await elementsReport()).toEqual([]);
});

it("runs every snippet of every skill", async () => {
  expect([...usedExports].sort()).toEqual((await page.evaluate(() => skillExports.all)).toSorted());
  expect([...shownHtml].sort()).toEqual(blocksIn("html").map(({ name }) => name));
  const languages = pages.skills.flatMap(({ blocks }) => blocks.map(({ lang }) => lang));
  expect(["bash", "html", "ts", "tsx"]).toEqual(expect.arrayContaining(languages));
});
