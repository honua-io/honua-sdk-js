import { expect, it } from "vitest";
import { type PointLayer, pointLayer, rowRequests } from "../../../sdk/test/support/point-layer.js";
import { MAP, WIDGETS, numberIn, openDashboard, setRank, snapshotOf, textOf, zoneCounts } from "./dashboard-page.js";
import { trafficSettles } from "./open-page.js";
import { openPageForEachTest, serveLayer } from "./page-suite.js";

const LARGE = 50_250;
const BARS = "#zones [data-category]";
const LEGEND_ENTRIES = "honua-legend .honua-legend-entry";
const opened = openPageForEachTest();

const totalsOf = (rows: PointLayer["rows"]) => ({
  count: rows.length,
  sum: rows.reduce((total, { attributes }) => total + Number(attributes.amount), 0),
  zones: ["zone-1", "zone-2", "zone-3", "zone-4"].map((zone): [string, number] => [
    zone,
    rows.filter(({ attributes }) => attributes.zone === zone).length,
  ]),
});

async function expectTotals({ count, sum, zones }: ReturnType<typeof totalsOf>) {
  const { page } = opened;
  expect(await numberIn(page, "count")).toBe(count);
  expect(await numberIn(page, "sum")).toBe(sum);
  expect(await zoneCounts(page, BARS)).toEqual(zones);
  expect(await zoneCounts(page, LEGEND_ENTRIES)).toEqual(zones);
}

it("shows the totals of the whole layer before a filter, with it, and after it", async () => {
  const layer = pointLayer(LARGE);
  await serveLayer(opened.page, layer);
  await openDashboard(opened.page, WIDGETS);
  await expectTotals(totalsOf(layer.rows));
  await trafficSettles(opened.page, () => setRank(opened.page, 3));
  await expectTotals(totalsOf(layer.select(({ rank }) => rank === 3)));
  await trafficSettles(opened.page, () => setRank(opened.page, null));
  await expectTotals(totalsOf(layer.rows));
});

it("offers every value of the layer in the time slider and counts the rows of the whole layer", async () => {
  await serveLayer(opened.page, pointLayer(LARGE));
  await openDashboard(opened.page, WIDGETS);
  const range = await opened.page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("honua-time-slider input[type=range]");
    return [input?.min, input?.max];
  });
  expect(range).toEqual(["0", "6"]);
  expect(await textOf(opened.page, "honua-time-slider")).toContain("50,250 active");
});

it("says how much of the layer is loaded wherever rows are listed or leave the page", async () => {
  const { page } = opened;
  await serveLayer(page, pointLayer(LARGE));
  await openDashboard(page, WIDGETS);
  const part = "Partial: first 1,000 of 50,250 rows";
  expect((await snapshotOf(page)).loadedRows).toEqual({
    rowsLoaded: 1_000,
    rowsTotal: LARGE,
    partialReason: "page",
  });
  expect(await textOf(page, "honua-search")).toContain(part);
  expect(await textOf(page, "honua-export")).toContain(part);
  expect(await textOf(page, "honua-layer-list")).toContain("50250");
  const exported = await page.evaluate(
    () =>
      new Promise<{ filename: string; loadedRows: unknown }>((done) => {
        dashboard.addEventListener("honua:export", (event) => done((event as CustomEvent).detail));
        document.querySelector<HTMLElement>("honua-export button")!.click();
      }),
  );
  expect(exported.filename).toMatch(/-partial\.csv$/);
  expect(exported.loadedRows).toMatchObject({ rowsLoaded: 1_000, rowsTotal: LARGE });
});

/** How many rows the table says there are, and the place of each row that it holds beside the row itself. */
const tableRows = () =>
  opened.page.evaluate(() => {
    const table = document.querySelector("honua-feature-table")!;
    const [, total] = table.querySelector(".honua-panel-meta")!.textContent!.split(" of ");
    const rows = [...table.querySelectorAll<HTMLElement>("tr[data-row-id]")];
    return { total, rows: rows.map(({ dataset }) => [Number(dataset.rowIndex), Number(dataset.rowId)]) };
  });
const scrollToLastRow = () =>
  trafficSettles(opened.page, () =>
    opened.page.evaluate(() => {
      const host = document.querySelector("honua-feature-table .honua-table-wrap")!;
      host.scrollTop = host.scrollHeight;
    }),
  );

it("pages the table through the whole layer", async () => {
  const layer = pointLayer(LARGE);
  await serveLayer(opened.page, layer);
  await openDashboard(opened.page, WIDGETS);
  const first = await tableRows();
  expect(first.total).toBe("50,250");
  expect(first.rows[0]).toEqual([0, 1]);
  await scrollToLastRow();
  const last = await tableRows();
  expect(last.rows.at(-1)).toEqual([LARGE - 1, LARGE]);
  expect(last.rows.every(([index, id]) => id === index + 1)).toBe(true);
  await trafficSettles(opened.page, () => setRank(opened.page, 3));
  expect((await tableRows()).total).toBe(layer.select(({ rank }) => rank === 3).length.toLocaleString("en-US"));
});

it("loads every row of a layer within the limit, and calls nothing partial", async () => {
  const { page } = opened;
  const layer = pointLayer(3_500);
  await serveLayer(page, layer);
  await openDashboard(page, WIDGETS);
  await expectTotals(totalsOf(layer.rows));
  const { loadedRows, features } = await snapshotOf(page);
  expect(loadedRows).toEqual({ rowsLoaded: 3_500, rowsTotal: 3_500, partialReason: null });
  expect(features).toHaveLength(3_500);
  expect(await textOf(page, "body")).not.toContain("Partial");
  await trafficSettles(page, () => setRank(page, 3));
  await expectTotals(totalsOf(layer.select(({ rank }) => rank === 3)));
});

it("loads the visible area of a large layer for a map, and every row when that is asked for", async () => {
  const { page } = opened;
  const layer = pointLayer(LARGE);
  await serveLayer(page, layer);
  await openDashboard(page, MAP + WIDGETS);
  expect(await textOf(page, "honua-map .honua-map-status")).toContain("Partial: first 5,000 of 50,250 rows");
  await trafficSettles(page, () =>
    page.evaluate(() => void dashboardMap.map.fitBounds([-100, -30, -90, -25], { duration: 0 })),
  );
  const { loadedRows, extent } = await snapshotOf(page);
  const [west, south, east, north] = extent!;
  const inView = layer.rows.filter(
    ({ geometry: { x, y } }) => x >= west && x <= east && y >= south && y <= north,
  ).length;
  expect(loadedRows).toEqual({ rowsLoaded: inView, rowsTotal: LARGE, partialReason: "viewport" });
  expect(await numberIn(page, "count")).toBe(LARGE);
  expect(rowRequests(layer).at(-1)?.searchParams.get("geometry")).toBeTruthy();

  await openDashboard(page, MAP + WIDGETS, "all");
  expect((await snapshotOf(page)).features).toHaveLength(LARGE);
  expect(await textOf(page, "body")).not.toContain("Partial");
});

it("does not ask for the totals again when only the map moves", async () => {
  const { page } = opened;
  const layer = pointLayer(LARGE);
  await serveLayer(page, layer);
  await openDashboard(page, MAP + WIDGETS);
  const statistics = () => layer.requests.filter(({ searchParams }) => searchParams.has("outStatistics")).length;
  const before = statistics();
  await trafficSettles(page, () =>
    page.evaluate(() => void dashboardMap.map.fitBounds([-100, -30, -90, -25], { duration: 0 })),
  );
  expect(statistics()).toBe(before);
});

it("asks a large layer for no rows until the map says which area it shows", async () => {
  const layer = pointLayer(LARGE);
  await serveLayer(opened.page, layer);
  await openDashboard(opened.page, MAP);
  expect(rowRequests(layer).length).toBeGreaterThan(0);
  for (const request of rowRequests(layer)) expect(request.searchParams.get("geometry")).toBeTruthy();
});
