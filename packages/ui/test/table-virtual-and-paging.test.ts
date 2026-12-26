// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import type { Feature } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type ExplorationContext,
  type TablePageRequest,
  type TablePageResult,
  type WidgetAggregationProvider,
  createExplorationContext,
} from "../src/context.js";
import { defineHonuaElements } from "../src/elements/register.js";
import { HonuaFeatureTableElement } from "../src/elements/table.js";
import type { HonuaIntrinsicElements } from "../src/react/index.js";

function makeFeatures(count: number, startIndex = 0): Feature[] {
  const out: Feature[] = [];
  for (let i = 0; i < count; i++) {
    const idx = startIndex + i;
    out.push({
      type: "Feature",
      id: `feat-${idx}`,
      geometry: { type: "Point", coordinates: [-156.5 + (idx % 10) * 0.01, 20.8 + (idx % 5) * 0.01] },
      properties: {
        name: `Parcel ${String(idx).padStart(5, "0")}`,
        value: (idx + 1) * 100,
        status: idx % 2 === 0 ? "Active" : "Alert",
      },
    });
  }
  return out;
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
}

async function mountTable(
  ctx: ExplorationContext,
  attrs: Readonly<Record<string, string>>,
): Promise<HonuaFeatureTableElement> {
  const table = document.createElement("honua-feature-table") as HonuaFeatureTableElement;
  for (const [k, v] of Object.entries(attrs)) table.setAttribute(k, v);
  table.context = ctx;
  document.body.appendChild(table);
  await vi.waitFor(() => {
    expect(table.querySelector("tbody tr[data-row-id]")).not.toBeNull();
  });
  return table;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  defineHonuaElements();
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
});

it("selects a paged table row even when the query returned no geometry", async () => {
  const page: TablePageResult = {
    features: [{ type: "Feature", id: "pending", geometry: null, properties: { name: "Unmapped parcel" } }],
    totalCount: 1,
    offset: 0,
    limit: 25,
  };
  const ctx = createExplorationContext({ aggregationProvider: { queryPage: () => page } });
  const table = await mountTable(ctx, { fields: "name", "page-size": "25" });
  const row = table.querySelector<HTMLTableRowElement>("tr[data-row-id='pending']")!;
  expect(row.textContent).toContain("Unmapped parcel");
  row.click();
  expect(ctx.getSnapshot().selectedFeature).toMatchObject(page.features[0]);
  ctx.dispose();
});

it("auto-virtualizes 10,000 local rows into a bounded DOM window and updates on scroll", async () => {
  const ctx = createExplorationContext({ features: makeFeatures(10_000) });
  const table = await mountTable(ctx, { fields: "name,value,status" });

  const initialRows = table.querySelectorAll("tbody tr[data-row-id]");
  expect(initialRows.length).toBeGreaterThan(5);
  expect(initialRows.length).toBeLessThan(40);
  expect(table.querySelectorAll("tbody tr[aria-hidden='true']").length).toBe(2);
  expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("10,000");

  const wrap = table.querySelector<HTMLDivElement>(".honua-table-wrap")!;
  wrap.scrollTop = 34 * 120;
  wrap.dispatchEvent(new Event("scroll"));

  const scrolledRows = [...table.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-id]")];
  expect(scrolledRows.length).toBeLessThan(40);
  const firstIndex = Number(scrolledRows[0]?.dataset.rowIndex);
  expect(firstIndex).toBeGreaterThanOrEqual(110);
  expect(firstIndex).toBeLessThanOrEqual(120);
  const topSpacer = table.querySelector<HTMLTableRowElement>("tr[data-virtual-spacer='top']")!;
  expect(Number.parseInt(topSpacer.style.height, 10)).toBe(firstIndex * 34);
  ctx.dispose();
});

it("supports explicit virtual + row-height, header sorting, and clean disconnect cleanup", async () => {
  const ctx = createExplorationContext({ features: makeFeatures(12) });
  const table = await mountTable(ctx, { fields: "name,value", virtual: "", "row-height": "40" });

  const firstRow = table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id]")!;
  expect(firstRow.style.height).toBe("40px");
  expect(firstRow.dataset.rowId).toBe("feat-0");

  const valueSortBtn = table.querySelector<HTMLButtonElement>("th button[data-sort='value']")!;
  valueSortBtn.click();
  expect(table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id]")?.dataset.rowId).toBe("feat-0");

  table.querySelector<HTMLButtonElement>("th button[data-sort='value']")!.click();
  expect(table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id]")?.dataset.rowId).toBe("feat-11");

  const wrap = table.querySelector<HTMLDivElement>(".honua-table-wrap")!;
  const removeSpy = vi.spyOn(wrap, "removeEventListener");
  table.remove();
  expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), undefined);
  ctx.dispose();
});

it("pushes query parameters to provider queryPage and renders authoritative totalCount", async () => {
  const requests: TablePageRequest[] = [];
  const provider: WidgetAggregationProvider = {
    queryPage(req) {
      requests.push(req);
      return {
        features: makeFeatures(req.limit, req.offset),
        totalCount: 1_250_000,
        offset: req.offset,
        limit: req.limit,
      };
    },
  };
  const ctx = createExplorationContext({ features: makeFeatures(2), aggregationProvider: provider });
  ctx.setFilter("status-chip", filter.eq("status", "Active"));
  ctx.setExtent([-157, 20, -155, 22]);
  ctx.setSearch("Parcel");
  ctx.setSpatialFilter("aoi", { type: "Point", coordinates: [-156.5, 20.8] });

  const table = await mountTable(ctx, {
    fields: "name,value",
    "follow-extent": "",
    "page-size": "25",
    "sort-by": "value",
    "sort-dir": "desc",
  });
  const lastReq = requests.at(-1)!;
  expect([lastReq.offset, lastReq.limit, lastReq.sortBy, lastReq.sortDir]).toEqual([0, 25, "value", "desc"]);
  expect([lastReq.fields, lastReq.extent, lastReq.searchText]).toEqual([
    ["name", "value"],
    [-157, 20, -155, 22],
    "Parcel",
  ]);
  expect(lastReq.filters).not.toBeNull();
  expect(lastReq.spatialFilters?.length).toBe(1);
  expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("1–25 of 1,250,000");
  ctx.dispose();
});

it("updates cleanly when async queryPage resolves and aborts superseded requests", async () => {
  const [first, second] = [createDeferred<TablePageResult>(), createDeferred<TablePageResult>()];
  const signals: AbortSignal[] = [];
  let call = 0;
  const ctx = createExplorationContext({
    features: makeFeatures(1),
    aggregationProvider: {
      queryPage(req) {
        if (req.signal) signals.push(req.signal);
        return ++call === 1 ? first.promise : second.promise;
      },
    },
  });
  const table = document.createElement("honua-feature-table") as HonuaFeatureTableElement;
  table.setAttribute("fields", "name,value");
  table.setAttribute("page-size", "25");
  table.context = ctx;
  document.body.appendChild(table);

  await vi.waitFor(() => {
    expect(call).toBe(1);
    expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("Loading");
  });
  const versionBeforeResolve = ctx.getSnapshot().version;
  table.querySelector<HTMLButtonElement>("th button[data-sort='value']")!.click();
  expect(call).toBe(2);
  expect([signals[0]?.aborted, signals[1]?.aborted]).toEqual([true, false]);

  first.resolve({ features: makeFeatures(25, 0), totalCount: 999, offset: 0, limit: 25 });
  await flush();
  expect(table.querySelector("tbody tr[data-row-id]")).toBeNull();

  second.resolve({ features: makeFeatures(25, 500), totalCount: 1_250_000, offset: 500, limit: 25 });
  await vi.waitFor(() => {
    expect(ctx.getSnapshot().version).toBeGreaterThan(versionBeforeResolve);
    expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("501–525 of 1,250,000");
  });
  expect(table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id]")?.dataset.rowId).toBe("feat-500");
  ctx.dispose();
});

it("selects clicked provider-paged rows in ExplorationContext and flies camera when zoom-on-select is set", async () => {
  const pageFeatures = makeFeatures(10, 100);
  const ctx = createExplorationContext({
    features: [],
    aggregationProvider: {
      queryPage: (req) => ({ features: pageFeatures, totalCount: 5000, offset: req.offset, limit: req.limit }),
    },
  });

  const table = await mountTable(ctx, { fields: "name,value", "zoom-on-select": "", "page-size": "10" });
  const targetRow = table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id='feat-103']")!;
  targetRow.click();

  expect(ctx.getSnapshot().selectedFeatureId).toBe("feat-103");
  expect(ctx.getSnapshot().drawerOpen).toBe(true);
  expect(ctx.getSnapshot().camera?.center).toEqual(
    (pageFeatures[3].geometry as { coordinates: [number, number] }).coordinates,
  );

  const nextRow = table.querySelector<HTMLTableRowElement>("tbody tr[data-row-id='feat-104']")!;
  nextRow.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(ctx.getSnapshot().selectedFeatureId).toBe("feat-104");
  ctx.dispose();
});

it("supports Prev/Next paging, sort toggling, and inline filterable search against provider queryPage", async () => {
  const requests: TablePageRequest[] = [];
  const ctx = createExplorationContext({
    features: makeFeatures(2),
    aggregationProvider: {
      queryPage(req) {
        requests.push(req);
        return { features: makeFeatures(req.limit, req.offset), totalCount: 100, offset: req.offset, limit: req.limit };
      },
    },
  });

  const table = await mountTable(ctx, { fields: "name,value", filterable: "", "page-size": "25" });
  table.querySelector<HTMLButtonElement>("button[data-vpage='1']")!.click();
  expect(requests.at(-1)?.offset).toBe(25);
  expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("26–50 of 100");

  table.querySelector<HTMLButtonElement>("th button[data-sort='value']")!.click();
  expect(requests.at(-1)?.sortBy).toBe("value");
  expect(requests.at(-1)?.sortDir).toBe("asc");
  expect(requests.at(-1)?.offset).toBe(0);

  const input = table.querySelector<HTMLInputElement>("[data-table-filter-input]")!;
  input.value = "Parcel";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();
  expect(requests.at(-1)?.filters).not.toBeNull();
  expect(requests.at(-1)?.offset).toBe(0);
  ctx.dispose();
});

it("surfaces provider queryPage errors as warning alerts without retry storms", async () => {
  let calls = 0;
  const ctx = createExplorationContext({
    features: [],
    aggregationProvider: {
      queryPage() {
        calls += 1;
        return Promise.reject(new Error("table backend offline"));
      },
    },
  });

  const table = document.createElement("honua-feature-table") as HonuaFeatureTableElement;
  table.setAttribute("fields", "name");
  table.context = ctx;
  document.body.appendChild(table);

  await vi.waitFor(() => {
    const alert = ctx.getSnapshot().alerts.find((a) => a.id === "agg");
    expect(alert?.severity).toBe("warning");
    expect(alert?.detail).toContain("table backend offline");
  });
  await flush();
  expect(calls).toBe(1);
  ctx.dispose();
});

it("fetches enough provider rows to fill the viewport of a table that scrolls when page-size is smaller", async () => {
  const requests: TablePageRequest[] = [];
  const ctx = createExplorationContext({
    features: [],
    aggregationProvider: {
      queryPage(req) {
        requests.push(req);
        return {
          features: makeFeatures(req.limit, req.offset),
          totalCount: 5_000,
          offset: req.offset,
          limit: req.limit,
        };
      },
    },
  });

  const table = await mountTable(ctx, { fields: "name,value", "page-size": "10", "row-height": "34", virtual: "" });
  const wrap = table.querySelector<HTMLDivElement>(".honua-table-wrap")!;
  wrap.scrollTop = 34 * 100;
  wrap.dispatchEvent(new Event("scroll"));

  const req = requests.at(-1)!;
  const visibleRows = Math.ceil(320 / 34);
  expect(req.limit).toBeGreaterThanOrEqual(visibleRows + 10);
  expect(req.offset).toBeLessThanOrEqual(100);
  expect(req.offset + req.limit).toBeGreaterThanOrEqual(100 + visibleRows);

  const rendered = [...table.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-id]")];
  const firstIdx = Number(rendered[0]?.dataset.rowIndex);
  const lastIdx = Number(rendered.at(-1)?.dataset.rowIndex);
  expect(firstIdx).toBeLessThanOrEqual(100);
  expect(lastIdx).toBeGreaterThanOrEqual(100 + visibleRows - 1);
  expect(rendered.length).toBeGreaterThanOrEqual(visibleRows);
  ctx.dispose();
});

const namesIn = (table: HonuaFeatureTableElement) =>
  [...table.querySelectorAll("tbody tr td:first-child")].map((cell) => cell.textContent);
const namesOf = (rows: readonly Feature[]) => rows.map(({ properties }) => properties?.name);
const choosePage = (table: HonuaFeatureTableElement, label: "Prev" | "Next") =>
  [...table.querySelectorAll("button")].find(({ textContent }) => textContent === label)!.click();

const PAGED_ROWS = 300;

it.each([
  ["loaded rows", undefined],
  [
    "a provider",
    {
      queryPage: ({ offset, limit }: TablePageRequest) => {
        const features = makeFeatures(PAGED_ROWS).slice(offset, offset + limit);
        return { features, totalCount: PAGED_ROWS, offset, limit };
      },
    },
  ],
])("shows exactly page-size rows of %s on each page", async (_from, aggregationProvider) => {
  const ctx = createExplorationContext({ features: makeFeatures(PAGED_ROWS), aggregationProvider });
  const table = await mountTable(ctx, { fields: "name,value", "page-size": "8" });
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(8)));
  const wrap = table.querySelector<HTMLDivElement>(".honua-table-wrap")!;
  wrap.scrollTop = 100;
  wrap.dispatchEvent(new Event("scroll"));
  await flush();
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(8)));
  choosePage(table, "Next");
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(8, 8)));
  choosePage(table, "Prev");
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(8)));
  for (let page = 1; page < Math.ceil(PAGED_ROWS / 8); page += 1) choosePage(table, "Next");
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(PAGED_ROWS % 8, PAGED_ROWS - (PAGED_ROWS % 8))));
  ctx.dispose();
});

it("starts at the page boundary before its rows when page-size changes on a later page of a provider", async () => {
  const queryPage = async ({ offset, limit }: { offset: number; limit: number }) => ({
    features: makeFeatures(40).slice(offset, offset + limit),
    totalCount: 40,
    offset,
    limit,
  });
  const ctx = createExplorationContext({ features: [], aggregationProvider: { queryPage } as never });
  const table = await mountTable(ctx, { fields: "name,value", "page-size": "8" });
  await flush();
  for (let page = 1; page <= 2; page += 1) {
    choosePage(table, "Next");
    await flush();
  }
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(8, 16)));
  table.setAttribute("page-size", "10");
  await flush();
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(10, 10)));
  choosePage(table, "Prev");
  await flush();
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(10)));
  ctx.dispose();
});

it("goes to the last page that is left when rows of a provider disappear", async () => {
  let total = 40;
  const ctx = createExplorationContext({
    features: [],
    aggregationProvider: {
      queryPage: async ({ offset, limit }) => ({
        features: makeFeatures(total).slice(offset, offset + limit),
        totalCount: total,
        offset,
        limit,
      }),
    },
  });
  const table = await mountTable(ctx, { fields: "name", "page-size": "8" });
  for (let page = 1; page < 5; page += 1) {
    choosePage(table, "Next");
    await flush();
  }
  total = 12;
  ctx.setFeatures(makeFeatures(1));
  await flush();
  expect(namesIn(table)).toEqual(namesOf(makeFeatures(4, 8)));
  ctx.dispose();
});

it("registers virtual and row-height attributes and React JSX props for honua-feature-table", () => {
  expect(HonuaFeatureTableElement.observedAttributes).toContain("virtual");
  expect(HonuaFeatureTableElement.observedAttributes).toContain("row-height");
  const jsxProps: HonuaIntrinsicElements["honua-feature-table"] = { virtual: true, "row-height": 40 };
  expect(jsxProps.virtual).toBe(true);
  expect(jsxProps["row-height"]).toBe(40);
});

it("reports only the displayed slice when a provider returns more rows than page-size", async () => {
  const ctx = createExplorationContext({
    features: [],
    aggregationProvider: {
      queryPage: async ({ offset, limit }) => ({
        features: makeFeatures(offset === 0 ? limit : 25, offset),
        totalCount: 45,
        offset,
        limit,
      }),
    },
  });
  const table = await mountTable(ctx, { fields: "name", "page-size": "20" });
  choosePage(table, "Next");
  await flush();
  expect(table.querySelectorAll("tbody tr[data-row-id]")).toHaveLength(20);
  expect(table.querySelector(".honua-panel-meta")?.textContent).toContain("21–40 of 45");
  const next = [...table.querySelectorAll<HTMLButtonElement>("button[data-vpage]")].find(
    (btn) => btn.textContent === "Next",
  );
  expect(next?.disabled).toBe(false);
  ctx.dispose();
});

it("keeps the table filter input visible and usable when a filter query fails", async () => {
  let fail = false;
  const ctx = createExplorationContext({
    features: makeFeatures(5),
    aggregationProvider: {
      queryPage: async ({ offset, limit, filters }) => {
        if (fail && filters) throw new Error("Query execution failed");
        return { features: makeFeatures(5), totalCount: 5, offset, limit };
      },
    },
  });
  const table = await mountTable(ctx, { fields: "name,value", filterable: "" });
  const input = table.querySelector<HTMLInputElement>("[data-table-filter-input]")!;
  expect(input).not.toBeNull();
  fail = true;
  input.value = "2210";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();
  expect(table.querySelector("[data-table-filter-input]")).toBe(input);
  expect(table.textContent).toContain("These rows could not be read.");
  fail = false;
  input.value = "";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();
  expect(table.querySelectorAll("tbody tr[data-row-id]")).toHaveLength(5);
  ctx.dispose();
});
