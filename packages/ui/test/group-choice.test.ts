// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import {
  ExplorationContext,
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  registerHonuaSource,
} from "@honua/ui";
import { beforeAll, expect, it, vi } from "vitest";

beforeAll(() => defineHonuaElements());

const row = (id: string, status: unknown, zone = 1) => ({
  type: "Feature" as const,
  id,
  geometry: null,
  properties: { status, zone },
});

function show(widget: string) {
  document.body.innerHTML = `<honua-exploration>${widget}</honua-exploration>`;
  return document.querySelector<HonuaExplorationElement>("honua-exploration")!.context;
}
const pressed = (attribute: string) =>
  [...document.querySelectorAll('[aria-pressed="true"]')].map((button) => button.getAttribute(attribute));
async function click(selector: string) {
  await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
  document.querySelector<HTMLElement>(selector)!.click();
}

it.each([
  ["open", "closed"],
  [1, 2],
  [true, false],
])("chooses a configured category before it has rows, next to rows with %s", async (present, absent) => {
  const context = show("<honua-legend interactive></honua-legend>");
  const categories = { [`${present}`]: "#111", [`${absent}`]: "#222", burst: "#333" };
  context.setVisualization({ kind: "categorical", field: "status", categories });
  context.setFeatures([row("a", present)]);
  await click(`[data-legend-key="cat:${absent}"]`);
  await vi.waitFor(() => expect(pressed("data-legend-key")).toEqual([`cat:${absent}`]));
  context.upsertFeature(row("b", absent));
  await vi.waitFor(() => expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["b"]));
  await vi.waitFor(() => expect(pressed("data-legend-key")).toEqual([`cat:${absent}`]));
});

it("shows that Unknown is chosen while another filter hides a part of its rows", async () => {
  const context = show('<honua-chart group-by="status"></honua-chart>');
  context.setFeatures([row("a", null, 1), row("b", "", 2), row("c", "open", 1)]);
  await click('[data-category="Unknown"]');
  context.setFilter("zone", filter.eq("zone", 2));
  await vi.waitFor(() => expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["b"]));
  await vi.waitFor(() => expect(pressed("data-category")).toEqual(["Unknown"]));
  expect(document.querySelector("[data-chart-reset]")).not.toBeNull();
});

it.each([
  ["before", '<honua-map for="places" ATTRIBUTES></honua-map><honua-exploration id="places"></honua-exploration>'],
  ["after", '<honua-exploration id="places"></honua-exploration><honua-map for="places" ATTRIBUTES></honua-map>'],
])("applies the attributes of a map that stands %s its exploration", async (_name, page) => {
  const attributes =
    'preset="choropleth" field="zone" breaks="10,100" basemap="dark" color-field="status" on-select="filter:zone=$event.properties.zone"';
  document.body.innerHTML = page.replace("ATTRIBUTES", attributes);
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  await vi.waitFor(() =>
    expect(context.getSnapshot()).toMatchObject({
      visualization: { kind: "choropleth", field: "zone", breaks: [10, 100] },
      basemap: "dark",
      colorField: "status",
    }),
  );
  context.setFeatures([row("a", "open", 1), row("b", "open", 50)]);
  const { actorId: from } = document.querySelector("honua-map") as unknown as { readonly actorId: string };
  context.dispatchInteraction({ type: "feature.selected", from, feature: context.getSnapshot().allFeatures[1] });
  await vi.waitFor(() => expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["b"]));
  context.setVisualization({ kind: "heatmap" });
  context.upsertFeature(row("c", "closed", 500));
  await vi.waitFor(() => expect(context.getSnapshot().visualization).toEqual({ kind: "heatmap" }));
});

it.each([
  ["with a source of its own", '<honua-map source="zoned" preset="categorical"></honua-map>'],
  [
    "with a style of its own",
    '<honua-exploration><honua-map isolated preset="categorical"></honua-map></honua-exploration>',
  ],
  ["that shares its style", '<honua-exploration><honua-map preset="categorical"></honua-map></honua-exploration>'],
])("colors a map %s by the field that comes with the rows", async (_name, page) => {
  const features = ["north", "south"].map((zone, index) => ({
    ...row(zone, "open"),
    geometry: { type: "Point" as const, coordinates: [index, index] },
    properties: { zone },
  }));
  registerHonuaSource("zoned", { id: "zoned", features, colorField: "zone" });
  document.body.innerHTML = page;
  await vi.waitFor(() => expect(document.querySelector("honua-map svg")).not.toBeNull());
  document
    .querySelector<HonuaExplorationElement>("honua-exploration")
    ?.context.setFeatures(features, { colorField: "zone" });
  const fills = () => [...document.querySelectorAll("honua-map circle[fill]")].map((dot) => dot.getAttribute("fill"));
  await vi.waitFor(() => expect(fills()).toEqual(expect.arrayContaining(["#0072b2", "#e69f00"])));
});

it("follows the rule of a map once when the map comes back to an earlier context", async () => {
  document.body.innerHTML = '<honua-map on-select="notify:info:Chosen"></honua-map>';
  const map = document.querySelector<HonuaMapElement>("honua-map")!;
  const [first, second] = [new ExplorationContext(), new ExplorationContext()];
  for (const context of [first, second, first]) map.context = context;
  const { actorId: from } = map as unknown as { readonly actorId: string };
  for (const context of [first, second]) context.dispatchInteraction({ type: "feature.selected", from });
  expect(first.getSnapshot().alerts.map(({ title }) => title)).toEqual(["Chosen"]);
  expect(second.getSnapshot().alerts).toEqual([]);
});

it("adds a typed filter once and clears its text", async () => {
  const context = show('<honua-filter-builder fields="status"></honua-filter-builder>');
  context.setFeatures([row("a", "open"), row("b", "closed")]);
  await vi.waitFor(() => expect(document.querySelector("[data-fb-value]")).not.toBeNull());
  const input = document.querySelector<HTMLInputElement>("[data-fb-value]")!;
  input.focus();
  input.value = "open";
  for (let press = 0; press < 2; press += 1)
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.waitFor(() => expect(context.getSnapshot().features.map(({ id }) => id)).toEqual(["a"]));
  expect(Object.keys(context.getSnapshot().filterClauses)).toHaveLength(1);
  expect(input.value).toBe("");
});
