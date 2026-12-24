import type { HonuaClient, HonuaSource, SourceLocator } from "@honua/sdk";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { HonuaEditorElement } from "@honua/ui/editor";
import { type Page, type Request, type Response, chromium } from "@playwright/test";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { openPage, trafficSettles } from "../../../../ui/test/browser/open-page.js";
import type {} from "../../../../ui/test/browser/page.js";
import { LOST_REPLY, rowNamed } from "../edit-cases.js";
import {
  type LayerName,
  environment,
  expected,
  storedCount,
  storedIds,
  storedRows,
  storedSum,
} from "../environment.js";
import {
  EDIT_REQUESTS,
  type Fault,
  armFault,
  clearFaults,
  clearLogs,
  editRequests,
  finishedProxyLog,
} from "../fault-proxy.js";
import { idsHash, objectIdOf, sourceAddress } from "../sources.js";
import type { Scenario, ScenarioRun } from "./scenario-run.js";

type MapElement = Omit<HonuaMapElement, "map"> & { readonly map: MapLibreMap };
type BoundingBox = readonly [number, number, number, number];
type LoadedRow = { readonly id: number; readonly properties: Readonly<Record<string, unknown>> };
type SentRow = { readonly attributes: Readonly<Record<string, unknown>> };

/** The names that the scenarios use inside the page. */
declare global {
  var app: { client: HonuaClient; source: HonuaSource; failures: string[] };
  var staleTotals: number;
}

const QUERY = /\/query$/;
const PARTIAL = /\b(?:partial|incomplete|not all)\b/i;
const FAILED_QUERY: Fault = {
  kind: "respond",
  times: "until-cleared",
  status: 503,
  body: { error: { code: 503, message: "Unavailable" } },
  match: { path: QUERY.source },
};

/** Run a scenario in a page of the same origin as the server, and report what the page could not handle. */
const inPage =
  (scenario: (run: ScenarioRun, page: Page) => Promise<void>): Scenario =>
  async (run) => {
    const directory = process.env.SDK_CONFORMANCE_PAGE;
    if (!directory) throw new Error("Set SDK_CONFORMANCE_PAGE to the directory of the bundled page");
    const browser = await chromium.launch();
    try {
      const { page, problems } = await openPage(browser, new URL(environment.proxyUrl).origin, directory);
      page.setDefaultTimeout(15_000);
      await scenario(run, page);
      const uncaught = problems.filter((problem) => problem.startsWith("uncaught"));
      run.problems.push(...uncaught);
    } finally {
      await browser.close();
    }
  };

/** Put the elements on the page around one source. The page keeps every load failure that it is told about. */
async function showSource(page: Page, address: SourceLocator, html: string): Promise<void> {
  await page.evaluate(
    async ([baseUrl, apiKey, locator, content]) => {
      document.body.innerHTML = `<honua-exploration>${content}</honua-exploration>`;
      const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
      const client = honua.createHonua({ baseUrl, apiKey });
      const failures: string[] = [];
      globalThis.app = { client, source: await client.open(locator), failures };
      let shown: string | null = null;
      context.subscribe(({ error }) => {
        if (error && error !== shown) failures.push(error);
        shown = error;
      });
    },
    [environment.proxyUrl, environment.apiKey, address, html] as const,
  );
  await loadLayer(page);
}

const showLayer = (page: Page, layer: LayerName, html: string) =>
  showSource(page, sourceAddress("geoservices-rest", layer, environment.proxyUrl), html);

const loadLayer = (page: Page) =>
  page
    .locator("honua-exploration")
    .evaluate((element) => (element as HonuaExplorationElement).context.attachSource(app.source));

const addressOf = (message: Request | Response) => {
  const request = "request" in message ? message.request() : message;
  return decodeURIComponent(`${request.url()} ${request.postData() ?? ""}`.replaceAll("+", " "));
};
const isQuery = (response: Response) => QUERY.test(new URL(response.url()).pathname);

async function responsesDuring(page: Page, action: () => Promise<void>): Promise<Response[]> {
  const responses: Response[] = [];
  const record = (response: Response) => void responses.push(response);
  page.on("response", record);
  try {
    await action();
  } finally {
    page.off("response", record);
  }
  return responses;
}

interface QueryReply {
  readonly count?: number;
  readonly features?: readonly (LoadedRow & { readonly attributes?: Readonly<Record<string, unknown>> })[];
}

/** Every query and its reply that arrives until the action has ended. */
async function queriesDuring(page: Page, action: () => Promise<void>) {
  const responses = (await responsesDuring(page, () => trafficSettles(page, action))).filter(isQuery);
  return Promise.all(
    responses.map(async (response) => ({
      parameters: new URL(response.url()).searchParams,
      reply: (await response.json()) as QueryReply,
    })),
  );
}
type AnsweredQuery = Awaited<ReturnType<typeof queriesDuring>>[number];

/** The distinct rows in the replies. A total has attributes but no properties. */
function rowsIn(queries: readonly AnsweredQuery[]): LoadedRow[] {
  const rows = queries.flatMap(({ reply }) => reply.features ?? []).filter(({ properties }) => properties);
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/** The rows and the amount that the replies account for: those of a total over the layer, or else of the rows. */
function accountedFor(queries: readonly AnsweredQuery[]) {
  const rows = rowsIn(queries);
  const count = queries.find(({ reply }) => reply.count !== undefined)?.reply.count;
  const total = queries.find(({ parameters }) => {
    const isGrouped = parameters.has("groupByFieldsForStatistics");
    return !isGrouped && parameters.get("outStatistics")?.includes('"sum"');
  });
  const sum = total && Object.values(total.reply.features?.[0]?.attributes ?? {})[0];
  return {
    loadedRowCount: total && count !== undefined ? count : rows.length,
    loadedAmountSum: Number(sum ?? rows.reduce((amount, { properties }) => amount + Number(properties.amount), 0)),
  };
}

const saysPartial = async (page: Page) => PARTIAL.test(await page.locator("body").innerText());

const readTotal = async (page: Page, stat: string): Promise<number> =>
  Number((await page.locator(`honua-indicator[stat="${stat}"] .honua-kpi-value`).innerText()).replaceAll(",", ""));
const readTotals = async (page: Page) => ({ count: await readTotal(page, "count"), sum: await readTotal(page, "sum") });

async function countAfterChoosing(page: Page, field: string, label: RegExp): Promise<number> {
  const entry = page.locator(`honua-chart[group-by="${field}"] button[data-category]`).filter({
    has: page.locator(".honua-chart-cat").getByText(label),
  });
  await trafficSettles(page, () => entry.click());
  const count = await readTotal(page, "count");
  await trafficSettles(page, () => entry.click());
  return count;
}

async function withFault(fault: Fault, action: () => Promise<void>): Promise<void> {
  await armFault(fault);
  try {
    await action();
  } finally {
    await clearFaults();
  }
}

/** A filter by this rank in the address of a query. The field name may be in quotes. */
const filterByRank = (rank: number) => new RegExp(`rank"? ?= ?${rank}`);

const HOLD_EARLIER_FILTER: Fault = {
  kind: "hold",
  times: "until-cleared",
  match: { query: filterByRank(5).source },
  releaseAfter: { query: filterByRank(7).source },
};

/** Count how often a total on the page becomes one of `stale`, from every change and not only from the last one. */
const countStaleTotals = (page: Page, stale: Readonly<Record<string, number>>) =>
  page.evaluate((staleValues) => {
    globalThis.staleTotals = 0;
    const shown = new Map<string, number>();
    const compare = () => {
      for (const [stat, staleValue] of Object.entries(staleValues)) {
        const text = document.querySelector(`honua-indicator[stat="${stat}"] .honua-kpi-value`)?.textContent ?? "";
        const value = Number(text.replaceAll(",", "") || Number.NaN);
        if (value === staleValue && shown.get(stat) !== value) globalThis.staleTotals += 1;
        shown.set(stat, value);
      }
    };
    compare();
    const observed = { childList: true, subtree: true, characterData: true };
    new MutationObserver(compare).observe(document.querySelector("honua-exploration")!, observed);
  }, stale);

const chooseRank = (page: Page, rank: number) =>
  page.locator("honua-exploration").evaluate((element, value) => {
    const { context } = element as HonuaExplorationElement;
    context.setFilter("rank", honua.filter.eq("rank", value));
  }, rank);

/** Responses for rank 5 that arrived after the first one for rank 7. */
function countLate(responses: readonly Response[]): number {
  const answered = responses.map(addressOf);
  const later = answered.findIndex((address) => filterByRank(7).test(address));
  return later < 0 ? 0 : answered.slice(later + 1).filter((address) => filterByRank(5).test(address)).length;
}

async function overtakeFilter(page: Page) {
  const earlier = "rank = 5";
  const stale = {
    count: await storedCount("points_50k", earlier),
    sum: await storedSum("points_50k", "amount", earlier),
  };
  await clearLogs();
  const chooseRanks = async () => {
    const sent = page.waitForRequest((request) => filterByRank(5).test(addressOf(request)));
    await chooseRank(page, 5);
    await sent;
    await countStaleTotals(page, stale);
    await chooseRank(page, 7);
  };
  const responses = await responsesDuring(page, () =>
    withFault(HOLD_EARLIER_FILTER, () => trafficSettles(page, chooseRanks)),
  );
  const log = await finishedProxyLog();
  const { count, sum } = await readTotals(page);
  return {
    lateResponseCount: countLate(responses),
    cancelledRequestCount: log.filter(({ fault, outcome }) => fault?.kind === "hold" && outcome === "client-gone")
      .length,
    staleDisplayCount: await page.evaluate(() => globalThis.staleTotals),
    settledCount: count,
    settledAmountSum: sum,
  };
}

const failNextLoad = (page: Page) => withFault(FAILED_QUERY, () => loadLayer(page));

const TOTALS = `<honua-indicator stat="count"></honua-indicator>
  <honua-indicator stat="sum" field="amount"></honua-indicator>`;

/** The collection may hold a window of the layer, so its rows are compared with what the server stores. */
export const readDashboard = inPage(async (run, page) => {
  const address = sourceAddress(run.transport, "points_50k", environment.proxyUrl);
  await trafficSettles(page, () => showSource(page, address, TOTALS));
  const { held, isPartial, error } = await page.locator("honua-exploration").evaluate((element) => {
    const { allFeatures, loadedRows, error } = (element as HonuaExplorationElement).context.getSnapshot();
    return {
      held: allFeatures.map(({ id, properties }) => ({ id, properties })),
      isPartial: Boolean(loadedRows?.partialReason),
      error,
    };
  });
  if (error) throw new Error(`The dashboard shows an error: ${error}`);
  const heldIds = new Set(held.map(objectIdOf));
  const layerIds = new Set((await storedIds("points_50k")).map(String));
  run.observe({
    rowCount: held.length,
    distinctIdCount: heldIds.size,
    strayIdCount: heldIds.difference(layerIds).size,
    saysPartial: isPartial,
  });
  await run.step("count", async () => ({ shownCount: await readTotal(page, "count") }));
  await run.step("sum", async () => ({ shownAmountSum: await readTotal(page, "sum") }));
});

export const buildDashboard = inPage(async (run, page) => {
  const charts = ["rank", "enabled", "condition"].map((field) => `<honua-chart group-by="${field}"></honua-chart>`);
  const html = `${TOTALS}${charts.join("")}`;
  await run.step("load", async () => {
    const queries = await queriesDuring(page, () => showLayer(page, "points_50k", html));
    const { count, sum } = await readTotals(page);
    return {
      shownCount: count,
      shownAmountSum: sum,
      saysPartial: await saysPartial(page),
      ...accountedFor(queries),
    };
  });
  await run.step("rank 3", async () => ({ rank3Count: await countAfterChoosing(page, "rank", /^3$/) }));
  await run.step("enabled", async () => ({
    enabledCount: await countAfterChoosing(page, "enabled", /^(?:true|yes)$/i),
  }));
  await run.step("unknown", async () => ({ unknownCount: await countAfterChoosing(page, "condition", /^unknown$/i) }));
  await run.step("late response", () => overtakeFilter(page));
  await run.step("failed load", async () => {
    await failNextLoad(page);
    if (await page.locator("honua-indicator .honua-error").count()) return { failedLoadState: "error" };
    return { failedLoadState: (await readTotal(page, "count")) ? "value" : "empty" };
  });
});

async function mapIsStill(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const map = document.querySelector<MapElement>("honua-map")?.map;
    return map?.getSource("honua-primary") && map.loaded() && !map.isMoving();
  });
}

const heldRows = (page: Page, bounds?: BoundingBox) =>
  page.locator("honua-map").evaluate(async (element, box) => {
    const data = await (element as MapElement).map.getSource<GeoJSONSource>("honua-primary")!.getData();
    const features = data.type === "FeatureCollection" ? data.features : [];
    const held = features.filter(({ geometry }) => {
      if (!box || geometry.type !== "Point") return !box;
      const [x, y] = geometry.coordinates;
      return x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3];
    });
    return [...new Set(held.map(({ properties }) => properties?.objectid as number))].map((id) => ({ id }));
  }, bounds);

const readView = (page: Page) =>
  page.locator("honua-map").evaluate((element) => {
    const { map } = element as MapElement;
    return JSON.stringify([map.getCenter().toArray(), map.getZoom()]);
  });

async function filterPanAndChangeBasemap(page: Page) {
  const { group3InView } = expected.queries;
  await trafficSettles(page, () =>
    page.locator("honua-map").evaluate((element, [west, south, east, north]) => {
      const { context } = element.closest<HonuaExplorationElement>("honua-exploration")!;
      context.setFilter("category", honua.filter.eq("category", "group-3"));
      (element as MapElement).map.fitBounds([west, south, east, north], { duration: 0 });
    }, group3InView.bbox as BoundingBox),
  );
  await mapIsStill(page);
  const before = await readView(page);
  await page.locator("honua-map").evaluate((element) => {
    const { map } = element as MapElement;
    const isReplaced = new Promise<void>((resolve) => void map.once("style.load", () => resolve()));
    element.setAttribute("basemap", "dark");
    return isReplaced;
  });
  await mapIsStill(page);
  return {
    filteredViewIdsSha256: idsHash(await heldRows(page, group3InView.bbox)),
    viewKept: (await readView(page)) === before,
  };
}

/** Drag the thumb with the mouse from the last value to the one before it. */
async function dragSliderOneStep(page: Page): Promise<number> {
  const slider = page.locator("honua-time-slider [data-time-range]");
  const readSlider = () => slider.evaluate((input: HTMLInputElement) => [Number(input.value), Number(input.max)]);
  const [start, max] = await readSlider();
  const { x, y, width, height } = (await slider.boundingBox())!;
  const thumb = 16;
  const positionOf = (value: number) => x + thumb / 2 + ((width - thumb) * value) / max;
  await page.mouse.move(positionOf(start), y + height / 2);
  await page.mouse.down();
  await page.mouse.move(positionOf(start - 1), y + height / 2, { steps: 8 });
  await page.mouse.up();
  return Math.abs((await readSlider())[0] - start);
}

export const driveMap = inPage(async (run, page) => {
  const map = '<honua-map style="display: block; width: 800px; height: 500px"></honua-map>';
  await run.step("default options", async () => {
    await showLayer(page, "points_filtered", map);
    await mapIsStill(page);
    return { defaultDrawnCount: (await heldRows(page)).length };
  });
  await run.step("large layer", async () => {
    const slider = '<honua-time-slider field="rank"></honua-time-slider>';
    const queries = await queriesDuring(page, async () => {
      await showLayer(page, "points_50k", `${map}${slider}`);
      await mapIsStill(page);
    });
    return {
      largeDrawnCount: (await heldRows(page)).length,
      loadedRowCount: rowsIn(queries).length,
      saysPartial: await saysPartial(page),
    };
  });
  await run.step("filter, pan and basemap", () => filterPanAndChangeBasemap(page));
  await run.step("slider", async () => ({ sliderSteps: await dragSliderOneStep(page) }));
  await run.step("failed query", async () => {
    await failNextLoad(page);
    return { errorEventCount: await page.evaluate(() => app.failures.length) };
  });
});

const FIRST_ROW = `objectid = ${expected.layers.editable.firstRow.id}`;

async function clickSave(page: Page): Promise<void> {
  await trafficSettles(page, () => page.locator("[data-editor-save]").click());
  await page.locator("honua-editor .honua-panel-meta", { hasText: "Saving…" }).waitFor({ state: "detached" });
}

/** The attribute names in an edit request, without the object id that says which row it changes. */
function sentFields(body: string | null): string[] {
  const updates: SentRow[] = JSON.parse(new URLSearchParams(body ?? "").get("updates") ?? "[]");
  return updates
    .flatMap(({ attributes }) => Object.keys(attributes))
    .filter((name) => name !== "objectid")
    .sort();
}

export const saveOnce = inPage(async (run, page) => {
  const bodies: (string | null)[] = [];
  page.on("request", (request) => {
    if (EDIT_REQUESTS.test(new URL(request.url()).pathname)) bodies.push(request.postData());
  });
  await run.step("save", async () => {
    await showLayer(page, "editable", "<honua-editor></honua-editor>");
    await page.locator("honua-editor").evaluate((element, id) => {
      Object.assign(element, { source: app.source });
      const { context } = element.closest<HonuaExplorationElement>("honua-exploration")!;
      context.selectFeature(context.getSnapshot().allFeatures.find((row) => row.properties?.objectid === id)!);
    }, expected.layers.editable.firstRow.id);
    await page.locator('[data-editor-field="status"]').fill("closed");
    await clickSave(page);
    const [stored] = await storedRows("editable", FIRST_ROW);
    return {
      saveRequestCount: (await editRequests()).length,
      sentFields: sentFields(bodies[0]),
      savedStatus: stored.attributes.status,
    };
  });
  await run.step("create", async () => {
    const { geometry, properties } = rowNamed("saved once");
    await page
      .locator("honua-editor")
      .evaluate((element, row) => (element as HonuaEditorElement).startCreate(row.geometry, row.properties), {
        geometry,
        properties,
      });
    await withFault(LOST_REPLY, () => clickSave(page));
    await clickSave(page);
    const isWaiting = await page
      .locator("honua-editor")
      .evaluate((element) => (element as HonuaEditorElement).isCreating);
    return {
      createdRowCount: await storedCount("editable", "name = 'saved once'"),
      queuedCreateCount: isWaiting ? 1 : 0,
    };
  });
});
