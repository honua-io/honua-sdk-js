// @vitest-environment jsdom
import type { SourceField } from "@honua/sdk";
import { formatCellValue, formatMetricValue, formatTick } from "@honua/sdk/cartography";
import { type HonuaExplorationElement, createExplorationContext, defineHonuaElements, getFeatureId } from "@honua/ui";
import { beforeEach, expect, it, vi } from "vitest";
import { settle } from "./support/dashboard.js";

const ROW = {
  value: 0.4326,
  price: 1234.5,
  rate: 0.07125,
  heading: 271.25,
  year: 1987,
  lat: 21.306944,
  parcel_id: 2400401100,
};
const COLUMNS = Object.keys(ROW);
const FORMATS: SourceField[] = [
  { name: "price", type: "number", format: "currency" },
  { name: "rate", type: "number", format: "percent" },
];

beforeEach(() => {
  defineHonuaElements();
});

async function show(html: string, fields?: readonly SourceField[]): Promise<HonuaExplorationElement> {
  document.body.innerHTML = `<honua-exploration>${html}</honua-exploration>`;
  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const feature = { type: "Feature" as const, id: 7, geometry: null, properties: ROW };
  exploration.context.setFeatures([feature], { fields });
  exploration.context.selectFeature(feature, { openDrawer: true });
  return exploration;
}
const textsOf = (selector: string) => [...document.querySelectorAll(selector)].map((cell) => cell.textContent);

const EXACT = ["0.4326", "1234.5", "0.07125", "271.25", "1987", "21.306944", "2400401100"];

it.each([
  ["table", "honua-feature-table", "tbody td"],
  ["virtual table", "honua-feature-table virtual", "tbody td"],
  ["inspection", "honua-feature-inspection", "dd"],
])("shows the numbers of a %s with every digit, whatever the fields are called", async (_name, tag, selector) => {
  await show(`<${tag} fields="${COLUMNS}"></${tag.split(" ")[0]}>`);
  await vi.waitFor(() => expect(textsOf(selector).filter(Boolean)).toEqual(EXACT));
});

it("shows a number in the format of its field", async () => {
  await show(`<honua-feature-table fields="price,rate,year"></honua-feature-table>`, FORMATS);
  expect(textsOf("tbody td")).toEqual(["$1,235", "0.1%", "1987"]);
});

it.each([
  ["", undefined, "1234.5"],
  ["", FORMATS, "$1,235"],
  ['format="number" decimals="2"', FORMATS, "1,234.50"],
])("prefers the format %s of an indicator over the one of its field", async (attributes, fields, expected) => {
  await show(`<honua-indicator stat="sum" field="price" ${attributes}></honua-indicator>`, fields);
  expect(textsOf(".honua-kpi-value")).toEqual([expected]);
});

it("formats a value that has no field", () => {
  expect([null, "", true, 1e9, "R-1"].map((value) => formatCellValue(value))).toEqual([
    "—",
    "—",
    "Yes",
    "1000000000",
    "R-1",
  ]);
  expect(formatMetricValue(1234.5678)).toBe("1234.5678");
});

it("keeps the digits of a small number on an axis", () => {
  expect([1987, 0.4326, 12_500, 3_400_000].map(formatTick)).toEqual(["1987", "0.4326", "12.5K", "3.4M"]);
});

it("keeps the column of the table filter when a column is added before it", async () => {
  const { context } = await show("<honua-feature-table filterable></honua-feature-table>", [
    { name: "price", type: "number" },
    { name: "rate", type: "number" },
  ]);
  const column = document.querySelector<HTMLSelectElement>(".honua-table-filterbar select")!;
  column.value = "rate";
  context.setFeatures(context.getSnapshot().allFeatures, {
    fields: ["lat", "price", "rate"].map((name) => ({ name, type: "number" as const })),
  });
  await vi.waitFor(() => expect(column.options).toHaveLength(4));
  expect(column.value).toBe("rate");
});

it("filters by an endless number, and not by the rows without a number", async () => {
  document.body.innerHTML = '<honua-exploration><honua-chart group-by="ratio"></honua-chart></honua-exploration>';
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const rows = [null, null, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map((ratio, id) => ({
    type: "Feature" as const,
    id,
    geometry: null,
    properties: { ratio },
  }));
  context.setFeatures(rows);
  await vi.waitFor(() => expect(document.querySelector('[data-category="Infinity"]')).not.toBeNull());
  document.querySelector<HTMLElement>('[data-category="Infinity"]')!.click();
  expect(context.getSnapshot().features.map(({ id }) => id)).toEqual([2]);
  await vi.waitFor(() => expect(textsOf('[data-stored][aria-pressed="true"] .honua-chart-cat')).toEqual(["Infinity"]));
});

it("tells rows without an id apart and shows nothing special for their status", async () => {
  document.body.innerHTML = "<honua-exploration><honua-feature-table></honua-feature-table></honua-exploration>";
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const row = (name: string) => ({ type: "Feature" as const, geometry: null, properties: { name, status: "Active" } });
  context.setFeatures([row("Pier"), row("Pier")]);
  await vi.waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(2));
  document.querySelectorAll<HTMLElement>("tbody tr")[1].click();
  await vi.waitFor(() => expect(document.querySelectorAll("tbody tr.is-selected")).toHaveLength(1));
  expect(context.getSnapshot().selectedFeatureId).toBe(context.getSnapshot().allFeatures[1].id);
  expect(document.querySelector("tbody td:last-child")?.innerHTML).toBe("Active");
});

it("knows a feature by its id only", () => {
  const properties = { name: "Harbor", code: "H1" };
  expect(getFeatureId({ type: "Feature", geometry: null, properties }, 3)).toBe("feature-3");
  expect(getFeatureId({ type: "Feature", geometry: null, properties: { ...properties, id: 9 } }, 3)).toBe("9");
});

it("leaves the ids that it made up out of an export, also after the element moves", async () => {
  document.body.innerHTML = "<honua-exploration></honua-exploration><section></section>";
  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const row = { type: "Feature" as const, geometry: null, properties: { name: "Pier" } };
  const exported = () => JSON.parse(exploration.context.exportGeoJson()).features;
  exploration.context.setFeatures([row, { ...row, id: "p-1" }]);
  expect(exported()).toEqual([row, { ...row, id: "p-1" }]);
  exploration.context.setFeatures(exploration.context.getSnapshot().allFeatures);
  expect(exported()).toEqual([row, { ...row, id: "p-1" }]);
  const before = exploration.context;
  document.querySelector("section")!.append(exploration);
  await vi.waitFor(() => expect(exploration.context).not.toBe(before));
  expect(exported()).toEqual([row, { ...row, id: "p-1" }]);
});

it("tells the rows apart that a context starts with", () => {
  const row = { type: "Feature" as const, geometry: null, properties: { name: "Pier" } };
  const context = createExplorationContext({ features: [row, row] });
  context.selectFeature(context.getSnapshot().allFeatures[1]);
  const [first, second] = context.getSnapshot().allFeatures.map(({ id }) => id);
  expect(context.getSnapshot().selectedFeatureId).toBe(second);
  expect(first).not.toBe(second);
  context.dispose();
});

it("shows each value of a scatter chart in the format of its own field", async () => {
  const chart = (attributes: string) =>
    show(`<honua-chart type="scatter" x-field="value" y-field="price" ${attributes}></honua-chart>`, FORMATS);
  const tip = () => document.querySelector("[data-scatter-idx]")?.getAttribute("aria-label");
  for (const attributes of ['value-field="price"', ""]) {
    await chart(attributes);
    await vi.waitFor(() => expect(tip()).toBe("7: 0.4326, $1,235"));
  }
});

it("shows no id for a feature that has none", async () => {
  const { context } = await show("<honua-feature-inspection></honua-feature-inspection>");
  const subtitle = () => document.querySelector(".honua-drawer-sub")?.textContent;
  const geometry = { type: "Point" as const, coordinates: [1, 2] };
  context.setFeatures([{ type: "Feature", geometry, properties: ROW }]);
  context.selectFeature(context.getSnapshot().allFeatures[0], { openDrawer: true });
  await vi.waitFor(() => expect(subtitle()).toBe("2, 1"));
  expect(document.querySelector(".honua-drawer-title")!.textContent!.trim()).toBe("Feature");
  context.selectFeature({ type: "Feature", id: 7, geometry, properties: ROW }, { openDrawer: true });
  await vi.waitFor(() => expect(subtitle()).toBe("7 · 2, 1"));
});

const nameless = (name: string, more = {}) => ({
  type: "Feature" as const,
  geometry: null,
  properties: { name, ...more },
});

it("shows no id in a scatter chart for a feature that has none", async () => {
  const { context } = await show('<honua-chart type="scatter" x-field="x" y-field="y"></honua-chart>');
  context.setFeatures([nameless("Pier", { x: 1, y: 2 })]);
  await vi.waitFor(() => expect(document.querySelector("[data-scatter-idx]")?.getAttribute("aria-label")).toBe("1, 2"));
});

it("does not mix the values of rows without an id", () => {
  const context = createExplorationContext();
  for (const row of [nameless("Pier", { owner: "Ann" }), nameless("Mill")]) {
    context.setFeatures([row]);
    context.selectFeature(context.getSnapshot().allFeatures[0]);
    expect(context.getSnapshot().selectedFeature?.properties).toEqual(row.properties);
  }
  const [mill] = context.getSnapshot().allFeatures;
  context.setFeatures([nameless("Dock"), mill, { ...mill, geometry: { type: "Point", coordinates: [1, 2] } }]);
  const ids = context.getSnapshot().allFeatures.map(({ id }) => id);
  expect(ids[0]).not.toBe(ids[1]);
  expect(context.getSnapshot().selectedFeatureId).toBe(ids[1]);
  expect(JSON.parse(context.exportGeoJson()).features.every((row: object) => !("id" in row))).toBe(true);
  context.dispose();
});

it.each([
  ["12", ["Pier 12"]],
  ["row", []],
  ["honua", []],
  ["1", ["Pier 12"]],
])("finds only what a row without an id says, for %s", (text, names) => {
  const rows = Array.from({ length: 30 }, (_, index) => nameless(index === 4 ? "Pier 12" : "Mill"));
  const context = createExplorationContext({ features: rows });
  context.setSearch(text);
  expect(context.getSnapshot().features.map(({ properties }) => properties?.name)).toEqual(names);
  context.dispose();
});

it("keeps a row without an id selected when the same rows come again", async () => {
  const rows = () =>
    ["Mill", "Harbor", "Harbor", "Quay"].map((name) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [1, 2] },
      properties: { name, size: 2n ** 60n },
    }));
  const dashboard = await show('<honua-feature-table fields="name"></honua-feature-table>');
  dashboard.context.setFeatures(rows());
  await settle();
  document.querySelectorAll<HTMLElement>("tbody tr")[2].click();
  await settle();
  const selected = () => [...document.querySelectorAll("tbody tr")].map((row) => row.classList.contains("is-selected"));
  expect(selected()).toEqual([false, false, true, false]);
  dashboard.context.setFeatures([...rows(), ...rows().slice(0, 1)]);
  await settle();
  expect(selected()).toEqual([false, false, true, false, false]);
});
