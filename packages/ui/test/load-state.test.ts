// @vitest-environment jsdom
import { HonuaNetworkError, type HonuaSource, HonuaValidationError, filter } from "@honua/sdk";
import { RowLoader } from "@honua/sdk/query";
import { ExplorationContext, defineHonuaElements } from "@honua/ui";
import type { BBox } from "geojson";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openPointLayer } from "../../sdk/test/support/point-layer.js";
import { LARGE, NUMBERS, settle, show, textOf } from "./support/dashboard.js";

beforeAll(() => defineHonuaElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("asks a layer for its description once, also when it has none to give", async () => {
  const { source } = openPointLayer(LARGE);
  const inspect = vi.spyOn(source, "inspect").mockRejectedValue(new Error("not public"));
  const context = new ExplorationContext();
  await context.attachSource(source);
  context.setExtent([-150, -40, -140, -30]);
  context.setExtent([-150, -40, -130, -30]);
  await settle();
  expect(context.getSnapshot().features.length).toBeGreaterThan(0);
  expect(inspect).toHaveBeenCalledTimes(1);
});

/** Answer about the layer with a failure, or without fields as when only that list could not be read. */
const TEMPORARY_FAILURES: [string, (source: HonuaSource) => void][] = [
  ["the description", (source) => vi.spyOn(source, "inspect").mockRejectedValueOnce(new HonuaNetworkError("offline"))],
  [
    "only the list of fields",
    (source) => {
      const inspect = source.inspect.bind(source);
      const unlisted = async () => ({ ...(await inspect()), fields: [] });
      vi.spyOn(source, "inspect").mockImplementationOnce(unlisted);
    },
  ],
];
it.each(TEMPORARY_FAILURES)("searches the text fields after a temporary failure to read %s", async (_name, fail) => {
  const { source } = openPointLayer(LARGE);
  fail(source);
  const context = new ExplorationContext();
  await context.attachSource(source);
  context.setSearch("Mill 77");
  await settle();
  const { error, features } = context.getSnapshot();
  expect(error).toBeNull();
  expect(features.map(({ properties }) => properties?.name)).toContain("Mill 77");
  expect(source.inspect).toHaveBeenCalledTimes(2);
});

it("offers to read a page of the table again after a failure", async () => {
  let isOffline = true;
  show("<honua-feature-table></honua-feature-table>", {
    queryPage: async ({ offset, limit }) => {
      if (isOffline) throw new Error("offline");
      return {
        features: [{ type: "Feature", id: 1, geometry: null, properties: { name: "Mill" } }],
        totalCount: 1,
        offset,
        limit,
      };
    },
  });
  await vi.waitFor(() => expect(textOf("honua-feature-table")).toContain("could not be read"));
  isOffline = false;
  document.querySelector<HTMLElement>("[data-retry]")!.click();
  await vi.waitFor(() => expect(textOf("honua-feature-table")).toContain("Mill"));
});

it("shows in the layer list that a refresh failed, and what is missing when nothing can count the rows", async () => {
  const { source } = openPointLayer(LARGE);
  const dashboard = show("<honua-layer-list></honua-layer-list>");
  vi.spyOn(source, "count").mockResolvedValue(null as unknown as number);
  await dashboard.context.attachSource(source, { load: "page" });
  await settle();
  expect(textOf("honua-layer-list")).toContain("Partial: first 1,000 rows");
  failQueries(source);
  dashboard.context.setSearch("Mill");
  await settle();
  expect(textOf("honua-layer-list")).toContain("connection lost");
});

function failQueries(source: HonuaSource<any>): void {
  vi.spyOn(source, "query").mockRejectedValue(new HonuaNetworkError("connection lost"));
}

it("shows no number while the source of an attribute opens, and an error when it does not open", async () => {
  let refuse = () => {};
  const reply = new Promise<never>((_, reject) => {
    refuse = () => reject(new TypeError("unreachable"));
  });
  vi.stubGlobal("fetch", () => reply);
  document.body.innerHTML = `<honua-exploration source="https://layers.test/rest/services/a/FeatureServer/0">${NUMBERS}</honua-exploration>`;
  await settle();
  expect(document.querySelector("honua-indicator [aria-busy=true]")).not.toBeNull();
  refuse();
  await vi.waitFor(() => expect(document.querySelectorAll("honua-indicator .honua-error")).toHaveLength(1), 9_000);
}, 10_000);

it("reads the layer again for the next filter after a first load that failed", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  vi.spyOn(source, "count").mockRejectedValueOnce(new HonuaNetworkError("connection lost"));
  await context.attachSource(source);
  expect(context.getSnapshot().error).toBe("connection lost");
  context.setSearch("Mill");
  await vi.waitFor(() => expect(context.getSnapshot().features.length).toBeGreaterThan(0));
  expect(context.getSnapshot().error).toBeNull();
});

it("keeps the error of a filter that cannot be asked for, whatever arrives later", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  };
  const query = source.query.bind(source);
  let answer = () => {};
  const isAnswered = new Promise<void>((done) => {
    answer = done;
  });
  vi.spyOn(source, "query").mockImplementation(async (request) => {
    const page = await query(request);
    await isAnswered;
    return page;
  });
  context.setFilter("rank", filter.eq("rank", 3));
  await settle();
  context.setSpatialFilter("first", area);
  context.setSpatialFilter("second", area);
  await settle();
  answer();
  await settle();
  expect(context.getSnapshot().error).toContain("two areas at once");
});

it("offers the dates of the whole layer as dates in the time slider", async () => {
  const dashboard = show('<honua-time-slider field="observed"></honua-time-slider>');
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("2026-01-01 → 2026-01-30"));
});

it("offers whole days for a field with days only, and filters by them", async () => {
  const { layer, source } = openPointLayer(LARGE);
  const dashboard = show('<honua-time-slider field="opened"></honua-time-slider>');
  await dashboard.context.attachSource(source);
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("2026-02-01 → 2026-02-28"));
  const slider = document.querySelector<HTMLInputElement>("honua-time-slider [data-time-range]")!;
  slider.value = "2";
  slider.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  const last = "2026-02-07";
  expect(textOf("honua-time-slider")).toContain(`2026-02-01 → ${last}`);
  const { error, loadedRows } = dashboard.context.getSnapshot();
  expect(error).toBeNull();
  expect(loadedRows?.rowsTotal).toBe(layer.select(({ opened }) => String(opened) <= last).length);
});

it.each([
  ["observed", "page"],
  ["observed", "viewport"],
  ["observed", "all"],
  ["amount", "page"],
] as const)("shows in the time slider that an empty layer has no %s, loaded as %s", async (field, load) => {
  const dashboard = show(`<honua-time-slider field="${field}"></honua-time-slider>`);
  await dashboard.context.attachSource(openPointLayer(0).source, { load });
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("No temporal data"));
  expect(textOf("honua-time-slider")).not.toContain("1970");
  expect(document.querySelectorAll("honua-time-slider :is(input,[data-time-toggle]):not(:disabled)")).toHaveLength(0);
});

it("opens a source again when the dashboard is put back before it was open", async () => {
  const { source } = openPointLayer(420);
  const open = vi
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValue(source);
  const dashboard = show(NUMBERS);
  void dashboard.context.openSource(open);
  await settle();
  dashboard.remove();
  document.body.append(dashboard);
  await vi.waitFor(() => expect(textOf("honua-indicator .honua-kpi-value")).toBe("420"));
});

it("stops the requests of a source that another one replaces", async () => {
  const { source } = openPointLayer(LARGE);
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(source, "inspect").mockImplementation((options) => {
    signals.push(options?.signal);
    return new Promise(() => {});
  });
  const context = new ExplorationContext();
  void context.attachSource(source);
  await settle();
  context.setFeatures([]);
  expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
});

it("does not let the failure of an overtaken load replace the rows of the newer one", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  let failFirst = () => {};
  vi.spyOn(source, "count")
    .mockRejectedValueOnce(new HonuaNetworkError("connection lost"))
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failFirst = () => reject(new HonuaNetworkError("late failure"));
        }),
    );
  await context.attachSource(source);
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  context.setFilter("rank", filter.eq("rank", 2));
  await vi.waitFor(() => expect(context.getSnapshot().features.length).toBeGreaterThan(0));
  failFirst();
  await settle();
  expect(context.getSnapshot().error).toBeNull();
});

it("never shows the numbers of the source before as those of the next one", async () => {
  let isAnswering = true;
  const { context } = show("<honua-indicator></honua-indicator>", {
    aggregate: () => (isAnswering ? { value: 4321 } : new Promise<never>(() => {})),
  });
  await context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-indicator")).toContain("4,321"));
  isAnswering = false;
  await context.attachSource(openPointLayer(LARGE + 500).source);
  await settle();
  expect(textOf("honua-indicator")).not.toContain("4,321");
  expect(document.querySelector("honua-indicator [aria-busy=true]")).not.toBeNull();
});

it("drops the rows of the filter before when they arrive while the newer load is getting ready", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const query = source.query.bind(source);
  const page = Promise.withResolvers<void>();
  const readiness = Promise.withResolvers<"viewport">();
  vi.spyOn(source, "query").mockImplementationOnce(async (request) => {
    const rows = await query(request);
    await page.promise;
    return rows;
  });
  const ranks = () => new Set(context.getSnapshot().features.map(({ properties }) => properties.rank));
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  vi.spyOn(RowLoader.prototype, "settleMode").mockReturnValueOnce(readiness.promise);
  context.setFilter("rank", filter.eq("rank", 2));
  page.resolve();
  await settle();
  expect(context.getSnapshot().refreshing).toBe(true);
  readiness.resolve("viewport");
  await vi.waitFor(() => expect(ranks()).toEqual(new Set([2])));
});

it("shows the layer list as loading while the next source loads", async () => {
  const { context } = show("<honua-layer-list></honua-layer-list>");
  await context.attachSource(openPointLayer(420).source);
  expect(document.querySelector("honua-layer-list .honua-skeleton")).toBeNull();
  const { source } = openPointLayer(LARGE);
  vi.spyOn(source, "inspect").mockReturnValue(new Promise(() => {}));
  void context.attachSource(source);
  await settle();
  expect(document.querySelector("honua-layer-list .honua-skeleton")).not.toBeNull();
});

it("takes the layer of the source before out of the list when another source is attached", async () => {
  const context = new ExplorationContext();
  context.setFeatures([], { sourceId: "before" });
  expect(context.getSnapshot().layers.map(({ id }) => id)).toEqual(["before"]);
  const { source } = openPointLayer(420);
  await context.attachSource(source);
  expect(context.getSnapshot().layers.map(({ id }) => id)).toEqual([source.id]);
});

it("does not load rows inside a drawn area again when the map moves", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [-60, -60],
        [60, -60],
        [60, 60],
        [-60, -60],
      ],
    ],
  };
  context.setSpatialFilter("drawn", area);
  await vi.waitFor(() => expect(context.getSnapshot().refreshing).toBe(false));
  const query = vi.spyOn(source, "query");
  context.setExtent([-150, -40, -140, -30]);
  await settle();
  expect(query).not.toHaveBeenCalled();
  context.setSpatialFilter("drawn", null);
  await vi.waitFor(() => expect(query).toHaveBeenCalled());
});

it("stops asking for the totals of a source that was left", async () => {
  const { source } = openPointLayer(LARGE);
  const { context } = show("<honua-indicator></honua-indicator>");
  await context.attachSource(source);
  await settle();
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(source, "count").mockImplementation((_query, options) => {
    signals.push(options?.signal);
    return new Promise(() => {});
  });
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  context.setFeatures([]);
  expect(signals.length).toBeGreaterThan(1);
  expect(signals.map((signal) => signal?.aborted)).not.toContain(false);
  expect(signals).not.toContain(undefined);
});

it("stops asking for the total of an area or a filter that a newer one replaces", async () => {
  const { source } = openPointLayer(LARGE);
  const { context } = show("<honua-indicator follow-extent></honua-indicator>");
  await context.attachSource(source);
  await settle();
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(source, "count").mockImplementation((query, options) => {
    if (query?.bbox) signals.push(options?.signal);
    return new Promise(() => {});
  });
  const areas = [-140, -130, -120].map((east): BBox => [-150, -40, east, -30]);
  for (const area of areas) {
    context.setExtent(area);
    await settle();
  }
  expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, false]);
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, true, false]);
});

it.each([
  ["before it is on the page", ["context", "page"]],
  ["after it is on the page", ["page", "context"]],
  ["instead of another one", ["other context", "page", "context"]],
])("loads the rows of a large layer for a map that gets its context %s", async (_name, steps) => {
  const context = new ExplorationContext();
  const map = document.createElement("honua-map") as HTMLElement & { context: ExplorationContext };
  for (const step of steps) {
    if (step === "page") document.body.append(map);
    else map.context = step === "context" ? context : new ExplorationContext();
    await settle();
  }
  await context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(context.getSnapshot().features.length).toBeGreaterThan(0));
  expect(context.getSnapshot().refreshing).toBe(false);
});

async function openInMeters(crs: string | null) {
  const { source } = openPointLayer(LARGE);
  const geometry = { type: "Point", coordinates: [909_000, 2_183_000] };
  const features = [{ type: "Feature", id: 1, geometry, properties: { name: "Mill" } }];
  const page = { ...(await source.query({ limit: 1 })), truncated: false, crs, features };
  vi.spyOn(source, "query").mockResolvedValue(page as never);
  vi.spyOn(source, "inspect").mockRejectedValue(new Error("not public"));
  return source;
}

describe.each(["EPSG:32604", null])("rows with coordinates in meters, in the system %s", (crs) => {
  it("are refused when a map would draw them", async () => {
    const { context } = show("<honua-layer-list></honua-layer-list>");
    context.expectVisibleArea();
    await context.attachSource(await openInMeters(crs), { load: "page" });
    await settle();
    expect(textOf("honua-layer-list")).toContain(`drawing ${crs ?? "undefined"} coordinates`);
    expect(context.getSnapshot().features).toEqual([]);
  });

  it("are shown without their shapes when there is no map", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { context } = show("<honua-layer-list></honua-layer-list>");
    await context.attachSource(await openInMeters(crs), { load: "page" });
    await settle();
    expect(context.getSnapshot().features).toMatchObject([{ id: 1, geometry: null, properties: { name: "Mill" } }]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

it("reads the rows again for the next filter when the check of their coordinates lost the connection", async () => {
  const source = await openInMeters(null);
  const page = await source.query();
  const lost = new HonuaNetworkError("connection lost");
  vi.spyOn(source, "query")
    .mockResolvedValueOnce({ ...page, features: [] })
    .mockRejectedValueOnce(lost);
  const context = new ExplorationContext();
  context.expectVisibleArea();
  await context.attachSource(source, { load: "all" });
  expect(context.getSnapshot().error).toContain("connection lost");
  context.setFilter("name", filter.eq("name", "Mill"));
  await settle();
  expect(context.getSnapshot().error).toContain("drawing");
});

async function showInMeters(crs: string | null, load: "all" | "page") {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const context = new ExplorationContext();
  const source = await openInMeters(crs);
  await context.attachSource(source, { load });
  return { context, source, query: vi.spyOn(source, "query").mockClear() };
}
const SHAPELESS = [{ id: 1, geometry: null, properties: { name: "Mill" } }];

describe.each(["EPSG:32604", null])("rows in meters that are shown before there is a map, in the system %s", (crs) => {
  it.each(["all", "page"] as const)("are refused when a map comes later, without a request: %s", async (load) => {
    const { context, query } = await showInMeters(crs, load);
    expect(context.getSnapshot()).toMatchObject({ error: null, features: SHAPELESS });
    context.expectVisibleArea();
    context.setExtent([-157, 20, -155, 22]);
    context.setExtent([-157, 20, -155, 23]);
    await settle();
    expect(context.getSnapshot().error).toContain("drawing");
    expect(query).not.toHaveBeenCalled();
  });

  it.each(["all", "page"] as const)("are shown again when the last map leaves: %s", async (load) => {
    const { context, query } = await showInMeters(crs, load);
    const leave = [context.expectVisibleArea(), context.expectVisibleArea()];
    context.setExtent([-157, 20, -155, 22]);
    leave[0]();
    await settle();
    expect(context.getSnapshot().error).toContain("drawing");
    leave[1]();
    await settle();
    expect(context.getSnapshot()).toMatchObject({ error: null, refreshing: false, features: SHAPELESS });
    expect(query).toHaveBeenCalledTimes(1);
    context.setFilter("name", filter.eq("name", "Mill"));
    await settle();
    expect(context.getSnapshot()).toMatchObject({ error: null, features: SHAPELESS });
  });
});

it("refuses rows in meters for a map that comes while they are being read, and shows them when it leaves meanwhile", async () => {
  const { context, source } = await showInMeters("EPSG:32604", "all");
  const attached = context.attachSource(source, { load: "all" });
  const leave = context.expectVisibleArea();
  await attached;
  expect(context.getSnapshot().error).toContain("drawing");
  const again = context.attachSource(source, { load: "all" });
  leave();
  await again;
  await settle();
  expect(context.getSnapshot()).toMatchObject({ error: null, features: SHAPELESS });
});

it.each([
  ["all", 5],
  ["page", 5],
  ["page", LARGE],
  ["viewport", LARGE],
] as const)("shows no date in the time slider when no row has one, loaded as %s of %i rows", async (load, rowCount) => {
  const dashboard = show('<honua-time-slider field="observed"></honua-time-slider>');
  await dashboard.context.attachSource(openPointLayer(rowCount, { observed: null }).source, { load });
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("No temporal data"));
  await settle();
  expect(textOf("honua-time-slider")).not.toContain("1970");
});

it("shows no date in the time slider when no row has one and the server computes no statistics", async () => {
  const { layer, source } = openPointLayer(5, { observed: null });
  const { answer } = layer;
  const refuse = (address: string | URL) =>
    new URL(address).searchParams.has("outStatistics") ? { error: { code: 400 } } : answer(address);
  Object.assign(layer, { answer: refuse });
  const dashboard = show('<honua-time-slider field="observed"></honua-time-slider>');
  await dashboard.context.attachSource(source, { load: "page" });
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("No temporal data"));
});

it.each([300, LARGE])("finds the same first places in upper or lower case in a layer of %i rows", async (rowCount) => {
  const { layer, source } = openPointLayer(rowCount);
  const context = new ExplorationContext();
  await context.attachSource(source);
  for (const text of ["mill 77", "MILL 77", "Mill 77"]) {
    context.setSearch(text);
    await vi.waitFor(() => expect(context.getSnapshot().refreshing).toBe(false));
    const expected = layer.select(({ name }) => String(name).toLowerCase().includes("mill 77"));
    const { error, features } = context.getSnapshot();
    expect(error).toBeNull();
    expect(expected.length).toBeGreaterThan(0);
    expect(features.map(({ id }) => id).sort()).toEqual(expected.map(({ attributes }) => attributes.OBJECTID).sort());
  }
});

/** A large layer that never lists its fields, such as one of a WFS. */
function openUndescribedLayer() {
  const { layer, source } = openPointLayer(LARGE);
  const inspect = source.inspect.bind(source);
  vi.spyOn(source, "inspect").mockImplementation(async () => ({ ...(await inspect()), fields: [] }));
  const countNamed = (text: string) => layer.select(({ name }) => String(name).includes(text)).length;
  return { source, countNamed };
}

it("searches a layer that never lists its fields, also when the search is there before its rows", async () => {
  const { source, countNamed } = openUndescribedLayer();
  const context = new ExplorationContext();
  context.setSearch("mill 77");
  await context.attachSource(source);
  expect(context.getSnapshot().error).toBeNull();
  expect(context.getSnapshot().features).toHaveLength(countNamed("Mill 77"));
});

it.each(["search", "table"])(
  "leaves a number that the database computes out of a %s on the server",
  async (control) => {
    const { layer, source } = openPointLayer(LARGE);
    const described = await source.inspect();
    const fields = [...described.fields, { name: "Shape.STArea()", type: "number" as const }];
    vi.spyOn(source, "inspect").mockResolvedValue({ ...described, fields });
    const { context } = show(
      '<honua-feature-table filterable fields="name,rank,Shape.STArea()"></honua-feature-table>',
    );
    await context.attachSource(source);
    if (control === "search") context.setSearch("7");
    else {
      const box = document.querySelector<HTMLInputElement>("honua-feature-table input")!;
      box.value = "7";
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await settle();
    const total = layer.select(
      ({ name, rank, amount, OBJECTID }) =>
        String(name).includes("7") || rank === 7 || (control === "search" && (amount === 7 || OBJECTID === 7)),
    ).length;
    await vi.waitFor(() => expect(context.getSnapshot().loadedRows?.rowsTotal).toBe(total));
    expect(context.getSnapshot().error).toBeNull();
  },
);

it("searches a field that has no value in the first rows of a layer that never lists its fields", async () => {
  const { source } = openUndescribedLayer();
  const context = new ExplorationContext();
  await context.attachSource(source);
  context.setSearch("repaired");
  await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(1));
});

it("finds with a new search what a lost request had hidden from the one before", async () => {
  const { source } = openUndescribedLayer();
  const query = source.query.bind(source);
  let isDown = true;
  const lookups: unknown[] = [];
  vi.spyOn(source, "query").mockImplementation(async (asked, options) => {
    if (asked?.limit !== 64) return query(asked, options);
    lookups.push(asked);
    if (asked.filter && isDown) throw new HonuaNetworkError("connection lost");
    return query(asked, options);
  });
  const context = new ExplorationContext();
  await context.attachSource(source);
  context.setSearch("repaire");
  await settle();
  expect(context.getSnapshot().features).toHaveLength(0);
  const { length } = lookups;
  context.setExtent([-180, -90, 180, 90]);
  await settle();
  expect(lookups).toHaveLength(length);
  isDown = false;
  context.setSearch("repaired");
  await settle();
  await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(1));
});

it.each([300, LARGE])(
  "finds the rows of a day in %i rows whose server writes moments in milliseconds",
  async (count) => {
    const { layer, source } = openPointLayer(count);
    const context = new ExplorationContext();
    await context.attachSource(source);
    context.setSearch("2026-01-05");
    const isThatDay = ({ observed }: { observed?: unknown }) => observed === Date.UTC(2026, 0, 5);
    await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(count / 30));
    expect(layer.select(isThatDay)).toHaveLength(count / 30);
    expect(context.getSnapshot().features.every(({ properties }) => isThatDay(properties))).toBe(true);
  },
);

it("searches the other fields when the server refuses to filter by one that looks empty", async () => {
  const { source, countNamed } = openUndescribedLayer();
  const query = source.query.bind(source);
  vi.spyOn(source, "query").mockImplementation(async (asked, options) => {
    if (asked?.filter?.op === "isNotNull") throw new HonuaValidationError("not a field to filter by");
    return query(asked, options);
  });
  const context = new ExplorationContext();
  context.setSearch("mill 77");
  await context.attachSource(source);
  expect(context.getSnapshot().features).toHaveLength(countNamed("Mill 77"));
});

it("shows the rows of a search that is typed while the fields of the layer are read", async () => {
  const { source, countNamed } = openUndescribedLayer();
  const query = source.query.bind(source);
  let answerFirst = () => {};
  const first = new Promise<void>((resolve) => {
    answerFirst = resolve;
  });
  const asked = vi.spyOn(source, "query").mockImplementation(async (wanted, options) => {
    if (asked.mock.calls.length === 1) await first;
    else if (wanted?.limit !== 64) await new Promise((done) => setTimeout(done, 200));
    options?.signal?.throwIfAborted();
    return query(wanted, options);
  });
  const context = new ExplorationContext();
  void context.attachSource(source);
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
  context.setSearch("mill 77");
  await settle();
  answerFirst();
  await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(countNamed("Mill 77")));
});

it("counts the rows of a search that is there before the map says what it shows", async () => {
  const { source, countNamed } = openUndescribedLayer();
  const { context } = show(NUMBERS);
  context.setSearch("mill 77");
  const giveNoArea = context.expectVisibleArea();
  await context.attachSource(source);
  await settle();
  context.setExtent([-180, -90, 180, 90]);
  giveNoArea();
  await vi.waitFor(() => expect(textOf("honua-indicator .honua-kpi-value")).toBe(String(countNamed("Mill 77"))));
});

it("filters a table by the type that its rows show for a column that the layer does not list", async () => {
  const { layer, source } = openPointLayer(LARGE);
  const described = await source.inspect();
  const fields = described.fields.filter(({ name }) => name !== "rank");
  vi.spyOn(source, "inspect").mockResolvedValue({ ...described, fields });
  const { context } = show('<honua-feature-table filterable fields="name,rank"></honua-feature-table>');
  await context.attachSource(source);
  const box = document.querySelector<HTMLInputElement>("[data-table-filter-input]")!;
  box.value = "7777";
  box.dispatchEvent(new Event("input", { bubbles: true }));
  const expected = layer.select(({ name }) => String(name).includes("7777")).length;
  await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(expected));
  expect(context.getSnapshot().error).toBeNull();
});

it("tells why the rows cannot be read when a search is there before them", async () => {
  const { source } = openUndescribedLayer();
  vi.spyOn(source, "query").mockRejectedValue(new HonuaNetworkError("connection lost"));
  const context = new ExplorationContext();
  context.setSearch("mill");
  await context.attachSource(source);
  expect(context.getSnapshot().error).toBe("connection lost");
});

it("finds a value that only a later row has, or that is of another kind there", () => {
  const point = { type: "Point" as const, coordinates: [0, 0] };
  const row = (id: string, properties: object) => ({ type: "Feature" as const, id, geometry: point, properties });
  const context = new ExplorationContext();
  context.setFeatures([row("a", { unit: 12, note: null })]);
  context.upsertFeature(row("b", { unit: "12A", note: "urgent" }));
  const idsWith = (text: string) => {
    context.setSearch(text);
    return context.getSnapshot().features.map(({ id }) => id);
  };
  expect(idsWith("urgent")).toEqual(["b"]);
  expect(idsWith("12a")).toEqual(["b"]);
  expect(idsWith("12")).toEqual(["a", "b"]);
});

/** Show a control beside three rows whose codes a number cannot tell apart. */
async function showLongCodes(html: string) {
  const { context } = show(html);
  const row = (id: string) => ({ type: "Feature" as const, id, geometry: null, properties: { code: id } });
  const rows = ["9007199254740992", "9007199254740993", "9007199254740994"].map(row);
  context.setFeatures(rows, { fields: [{ name: "code", type: "number" }] });
  await settle();
  return context;
}

it.each([
  ["=9007199254740993", ["9007199254740993"]],
  ["9007199254740993", ["9007199254740993"]],
  [">9007199254740993", ["9007199254740994"]],
  ["<=9007199254740993", ["9007199254740992", "9007199254740993"]],
])(
  "compares a table column with a whole number that is too long for a number, digit by digit: %s",
  async (typed, ids) => {
    const context = await showLongCodes("<honua-feature-table filterable></honua-feature-table>");
    document.querySelector<HTMLSelectElement>("honua-feature-table select")!.value = "code";
    const box = document.querySelector<HTMLInputElement>("honua-feature-table input")!;
    box.value = typed;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(ids);
  },
);

it("filters by a whole number that is too long for a number, digit by digit", async () => {
  const context = await showLongCodes('<honua-filter-builder fields="code"></honua-filter-builder>');
  const part = (name: string) => document.querySelector<HTMLInputElement>(`[data-fb-${name}]`)!;
  part("field").value = "code";
  part("op").value = "eq";
  part("value").value = "9007199254740993";
  part("apply").click();
  expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["9007199254740993"]);
});

it("keeps the fields of a layer that never lists them when a table filter leaves no rows", async () => {
  const { source, countNamed } = openUndescribedLayer();
  const { context } = show("<honua-feature-table filterable></honua-feature-table>");
  await context.attachSource(source);
  const box = document.querySelector<HTMLInputElement>("[data-table-filter-input]")!;
  for (const [text, count] of [
    ["zzz", 0],
    ["mill 77", countNamed("Mill 77")],
  ] as const) {
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(context.getSnapshot().features).toHaveLength(count));
    expect(context.getSnapshot().error).toBeNull();
  }
});

it("offers to clear a refused filter in the place of the control that the error replaces", async () => {
  const { source } = openPointLayer(LARGE);
  const { context } = show('<honua-chart type="bar" group-by="zone"></honua-chart>');
  await context.attachSource(source);
  expect(document.querySelector("[data-undo]")).toBeNull();
  context.setFilter("honua-chart", filter.like("rank", "%5%"));
  await vi.waitFor(() => expect(textOf("honua-chart .honua-error")).not.toBe(""));
  document.querySelector<HTMLButtonElement>("honua-chart [data-undo]")!.click();
  await vi.waitFor(() => expect(context.getSnapshot().error).toBeNull());
  await vi.waitFor(() => expect(document.querySelector("honua-chart .honua-error")).toBeNull());
  expect(context.getSnapshot().filterClauses).toEqual({});
});

it("tells the view of a map that was turned within the same area", () => {
  const context = new ExplorationContext();
  const view = { center: [0, 0], zoom: 3, pitch: 0 } as const;
  context.setExtent([-1, -1, 1, 1], "map", { ...view, bearing: 0 });
  context.setExtent([-1, -1, 1, 1], "map", { ...view, bearing: 180 });
  expect(context.getSnapshot().viewport?.bearing).toBe(180);
});

it("counts the rows in view and in a drawn area on both sides of 180 degrees", () => {
  const context = new ExplorationContext();
  const placeAt = (id: string, longitude: number) => ({
    type: "Feature" as const,
    id,
    geometry: { type: "Point" as const, coordinates: [longitude, -17] },
    properties: { id },
  });
  context.setFeatures([placeAt("east", 178), placeAt("west", -178), placeAt("far", -120)]);
  context.setExtent([170, -20, 190, -10]);
  expect(context.computeMetric("count", undefined, { followExtent: true })).toMatchObject({ value: 2 });
  const [west, south, east, north] = [170, -20, 190, -10];
  const ring = [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
  context.setSpatialFilter("draw", { type: "Polygon", coordinates: [ring] });
  expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["east", "west"]);
});
