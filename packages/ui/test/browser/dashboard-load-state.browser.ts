import type { Page, Route } from "@playwright/test";
import { expect, it } from "vitest";
import { pointLayer } from "../../../sdk/test/support/point-layer.js";
import {
  MAP,
  WIDGETS,
  numberIn,
  openDashboard,
  setRank,
  snapshotOf,
  startDashboard,
  textOf,
} from "./dashboard-page.js";
import { trafficSettles } from "./open-page.js";
import { openPageForEachTest, serveLayer } from "./page-suite.js";

const SMALL = 420;
const LARGE = 12_000;
const UNTRUE = /\b0\b|no match|no records|all clear|no temporal/i;
const opened = openPageForEachTest();

const isQuery = ({ pathname }: URL) => pathname.endsWith("/query");
const isStatistic = (address: URL) => address.searchParams.has("outStatistics");
const refuse = (status: number) => (route: Route) =>
  route.fulfill({ status, json: { error: { code: status, message: "Refused" } } });

/** The browser itself reports a refused request in the console. */
const expectRefusals = (status: number) => {
  const others = opened.problems.filter((problem) => !problem.includes(`status of ${status}`));
  expect(opened.problems.length).toBeGreaterThan(0);
  opened.problems.splice(0, opened.problems.length, ...others);
};
const visibleText = () => opened.page.evaluate(() => document.body.innerText);

it.each([500, 401])("shows an error in every widget when the layer answers %i", async (status) => {
  const { page } = opened;
  const served = await serveLayer(page, pointLayer(SMALL));
  served.intercept((route, address) => (isQuery(address) ? refuse(status)(route) : undefined));
  await openDashboard(page, MAP + WIDGETS);
  const text = await visibleText();
  expect(text).not.toMatch(UNTRUE);
  for (const widget of ["#count", "#sum", "#zones", "honua-legend", "honua-time-slider", "honua-feature-table"]) {
    expect(await page.locator(`${widget} .honua-error`).count(), widget).toBe(1);
  }
  expect(await textOf(page, "honua-map .honua-map-status")).toContain("Could not load");
  expect(await textOf(page, "honua-alert-banner")).toContain("could not be checked");
  expectRefusals(status);
});

it("shows no number and no 'all clear' while the layer does not answer, and an error when it times out", async () => {
  const { page } = opened;
  const served = await serveLayer(page, pointLayer(SMALL));
  let giveUp = () => {};
  const timeout = new Promise<void>((done) => {
    giveUp = done;
  });
  served.intercept((route, address) => (isQuery(address) ? timeout.then(() => route.abort("timedout")) : undefined));
  await startDashboard(page, WIDGETS);
  await page.waitForSelector("#count [aria-busy=true]");
  expect(await visibleText()).not.toMatch(UNTRUE);
  expect(await textOf(page, "honua-alert-banner")).toContain("Checking");
  await trafficSettles(page, async () => giveUp());
  expect(await visibleText()).not.toMatch(UNTRUE);
  expect(await page.locator("#count .honua-error").count()).toBe(1);
  expect(opened.problems.splice(0).filter((problem) => !problem.includes("ERR_TIMED_OUT"))).toEqual([]);
});

it("keeps the newest filter when the replies arrive in another order", async () => {
  const { page } = opened;
  const layer = pointLayer(LARGE);
  const served = await serveLayer(page, layer);
  await openDashboard(page, WIDGETS);
  let release = () => {};
  const overtaken = new Promise<void>((done) => {
    release = done;
  });
  served.intercept((route, address) =>
    address.searchParams.get("where")?.includes("5")
      ? overtaken.then(() => route.fulfill({ json: layer.answer(address) }).catch(() => {}))
      : undefined,
  );
  await trafficSettles(page, async () => {
    await setRank(page, 5);
    await setRank(page, 3);
    await page.waitForFunction(() => !dashboard.context.getSnapshot().refreshing);
    release();
  });
  const wanted = layer.select(({ rank }) => rank === 3);
  expect(await numberIn(page, "count")).toBe(wanted.length);
  expect(new Set((await snapshotOf(page)).features.map(({ properties }) => properties?.rank))).toEqual(new Set([3]));
});

it("shows an error in place of a total that the server refuses, and the total after the next answer", async () => {
  const { page } = opened;
  const layer = pointLayer(LARGE);
  const served = await serveLayer(page, layer);
  await openDashboard(page, WIDGETS);
  served.intercept((route, address) => (isStatistic(address) ? refuse(500)(route) : undefined));
  // More rows than the page may read to compute the totals itself.
  await trafficSettles(page, () =>
    page.evaluate(() => dashboard.context.setFilter("app", honua.filter.gte("rank", 2))),
  );
  expect(await page.locator("#sum .honua-error").count()).toBe(1);
  expect(await page.locator("#zones .honua-error").count()).toBe(1);
  served.intercept(() => undefined);
  await trafficSettles(page, () => setRank(page, 4));
  const wanted = layer.select(({ rank }) => rank === 4);
  expect(await numberIn(page, "sum")).toBe(wanted.reduce((sum, { attributes }) => sum + Number(attributes.amount), 0));
  expectRefusals(500);
});

it("says 'all clear' only when the rules have seen the whole layer", async () => {
  const { page } = opened;
  await serveLayer(page, pointLayer(SMALL));
  await openDashboard(page, WIDGETS);
  expect(await textOf(page, "honua-alert-banner")).toContain("All clear");
  await page.unrouteAll({ behavior: "wait" });
  await page.evaluate(() => dashboard.remove());
  const large = pointLayer(LARGE);
  await serveLayer(page, large);
  await openDashboard(page, WIDGETS);
  const banner = await textOf(page, "honua-alert-banner");
  expect(banner).not.toContain("All clear");
  expect(banner).toContain("Partial: first 1,000 of 12,000 rows");
});

it("loads the data again when the dashboard is taken off the page and put back", async () => {
  const { page } = opened;
  const layer = pointLayer(SMALL);
  await serveLayer(page, layer);
  await openDashboard(page, MAP + WIDGETS);
  const before = layer.requests.length;
  await trafficSettles(page, () =>
    page.evaluate(async () => {
      dashboard.remove();
      await new Promise((done) => setTimeout(done, 50));
      document.body.append(dashboard);
    }),
  );
  expect(layer.requests.length).toBeGreaterThan(before);
  expect(await numberIn(page, "count")).toBe(SMALL);
  expect((await snapshotOf(page)).features).toHaveLength(SMALL);
});

const boxesOfSearch = (page: Page) =>
  page.evaluate(() => {
    const boxOf = (selector: string) => {
      const { left, right, top, bottom } = document.querySelector(selector)!.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    return { field: boxOf("honua-search input"), notice: boxOf("honua-search .honua-search-meta") };
  });

it.each([
  ["top", "div"],
  ["left", "aside"],
])("keeps the notice of a partial layer clear of the search field in the %s panel of a canvas", async (slot, tag) => {
  const { page } = opened;
  await serveLayer(page, pointLayer(LARGE));
  await openDashboard(page, `<${tag} slot="${slot}" class="honua-panel"><honua-search></honua-search></${tag}>`);
  await page.evaluate(() => dashboard.setAttribute("layout", "canvas"));
  expect(await textOf(page, "honua-search")).toContain("Partial");
  const { field, notice } = await boxesOfSearch(page);
  const areApart =
    notice.top >= field.bottom ||
    notice.bottom <= field.top ||
    notice.left >= field.right ||
    notice.right <= field.left;
  expect(areApart, JSON.stringify({ field, notice })).toBe(true);
});
