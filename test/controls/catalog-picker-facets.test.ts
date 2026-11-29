// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { CATALOG_PICKER_CSS, defineHonuaCatalogPicker } from "../../src/controls/catalog-picker-element.js";
import type {
  HonuaCatalogPickerElement,
  HonuaCatalogPickerMessageOverrides,
} from "../../src/controls/catalog-picker-element.js";
import { catalogRecordFacetValues } from "../../src/controls/catalog-picker-facets.js";
import { HonuaCatalogPicker, type HonuaCatalogPickerOptions } from "../../src/controls/catalog-picker.js";
import type { HonuaOgcRecordResponse } from "../../src/core/types.js";

function record(id: string, properties: Record<string, unknown>): HonuaOgcRecordResponse {
  return { type: "Feature", id, geometry: null, properties: { title: id, ...properties } } as HonuaOgcRecordResponse;
}

const publisher = (organization: string) => ({ organization, roles: ["publisher"] });
const RECORDS = [
  record("Parcels", {
    themes: [{ concepts: [{ id: "cadastre", title: "Land" }], scheme: "local" }],
    formats: ["GeoParquet", { name: "PMTiles" }],
    contacts: [publisher("County GIS"), { name: "Help desk", roles: ["pointOfContact"] }],
  }),
  record("Zoning", {
    themes: [{ concepts: [{ id: "planning" }, { id: "cadastre", title: "Land" }] }],
    formats: [{ mediaType: "application/geo+json" }],
    contacts: [publisher("Planning Department")],
  }),
  record("Roads", { themes: ["Transport"], formats: ["GeoParquet"], publisher: "County GIS" }),
];

function pickerWith(options: Partial<HonuaCatalogPickerOptions> = {}) {
  const searchOgcRecords = vi.fn(async (_request: { q?: string; signal?: AbortSignal }) => ({
    type: "FeatureCollection" as const,
    features: RECORDS,
  }));
  const picker = new HonuaCatalogPicker({
    client: { searchOgcRecords } as unknown as HonuaCatalogPickerOptions["client"],
    collectionId: "datasets",
    resolve: async (selected) => ({
      record: selected,
      source: {} as never,
      dataset: {} as never,
      layer: { sourceId: String(selected.id), layerIds: [], remove: () => undefined },
    }),
    ...options,
  });
  return { picker, searchOgcRecords };
}

interface MountSetup {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly messages?: HonuaCatalogPickerMessageOverrides;
}

function mount(picker: HonuaCatalogPicker, setup: MountSetup = {}) {
  defineHonuaCatalogPicker();
  const element = document.createElement("honua-catalog-picker") as HonuaCatalogPickerElement;
  for (const [name, value] of Object.entries(setup.attributes ?? {})) element.setAttribute(name, value);
  if (setup.messages) element.messages = setup.messages;
  element.picker = picker;
  document.body.append(element);
  return element;
}

const SEARCH_AS_YOU_TYPE = { "search-as-you-type": "" };
const GERMAN_MESSAGES: HonuaCatalogPickerMessageOverrides = {
  label: "Katalogauswahl",
  searchLabel: "Datensätze suchen",
  searchAction: "Suchen",
  resultsLabel: "Katalogergebnisse",
  selectedMarker: "Ausgewählt",
  facetsLabel: "Ergebnisse eingrenzen",
  facetLegends: { format: "Format (Datei)" },
  facetValue: (value, count) => `${value}: ${count}`,
  status: { ready: "Wählen Sie einen Datensatz.", selected: "Datensatz ausgewählt." },
};

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

test("reads themes, formats and publishers from OGC API Records properties", () => {
  expect(catalogRecordFacetValues(RECORDS[0]!, "theme")).toEqual(["Land"]);
  expect(catalogRecordFacetValues(RECORDS[0]!, "format")).toEqual(["GeoParquet", "PMTiles"]);
  expect(catalogRecordFacetValues(RECORDS[0]!, "publisher")).toEqual(["County GIS"]);
  expect(catalogRecordFacetValues(RECORDS[1]!, "theme")).toEqual(["planning", "Land"]);
  expect(catalogRecordFacetValues(RECORDS[1]!, "format")).toEqual(["application/geo+json"]);
  expect(catalogRecordFacetValues(RECORDS[2]!, "publisher")).toEqual(["County GIS"]);
});

test("facets are absent unless requested", async () => {
  const { picker } = pickerWith();
  await picker.search("");
  expect(picker.state.facets).toBeUndefined();
  expect(picker.state.matching).toBeUndefined();
  expect(() => picker.toggleFacet("theme", "Land")).toThrow(RangeError);
});

test("facets count values, narrow across facets and widen within one", async () => {
  const { picker } = pickerWith({ facets: ["theme", "format", "publisher"] });
  await picker.search("");
  expect(picker.state.facets?.find((facet) => facet.kind === "format")?.values).toEqual([
    { value: "GeoParquet", count: 2, selected: false },
    { value: "application/geo+json", count: 1, selected: false },
    { value: "PMTiles", count: 1, selected: false },
  ]);
  picker.toggleFacet("publisher", "County GIS");
  expect(picker.state.matching).toEqual([0, 2]);
  picker.toggleFacet("theme", "Land");
  expect(picker.state.matching).toEqual([0]);
  picker.toggleFacet("theme", "Transport");
  expect(picker.state.matching).toEqual([0, 2]);
  picker.toggleFacet("publisher", "County GIS");
  picker.toggleFacet("theme", "Land");
  picker.toggleFacet("theme", "Transport");
  expect(picker.state.matching).toEqual([0, 1, 2]);
});

test("facets render as labelled checkbox groups that filter the result list", async () => {
  const { picker } = pickerWith({ facets: ["theme", "publisher"] });
  const element = mount(picker);
  await picker.search("");
  const root = element.shadowRoot!;
  expect(root.querySelector('[part="facets"]')?.getAttribute("role")).toBe("group");
  expect([...root.querySelectorAll("legend")].map((legend) => legend.textContent)).toEqual(["Theme", "Publisher"]);
  const planning = [...root.querySelectorAll<HTMLInputElement>("[data-facet='theme']")].find((input) =>
    input.parentElement?.textContent?.startsWith("planning"),
  )!;
  planning.focus();
  planning.click();
  expect(picker.state.matching).toEqual([1]);
  expect([...root.querySelectorAll("[data-result]")].map((button) => button.getAttribute("data-result"))).toEqual([
    "1",
  ]);
  const checked = root.querySelector<HTMLInputElement>("[data-facet='theme']:checked")!;
  expect(checked.parentElement?.textContent).toBe("planning (1)");
  expect(root.activeElement).toBe(checked);
  root.querySelector<HTMLInputElement>("[data-facet='publisher']")!.click();
  expect(root.querySelectorAll("[data-result]")).toHaveLength(0);
  expect(root.querySelector('[part="facet-empty"]')?.textContent).toBe("No results match the selected filters.");
});

test("the selected result is marked visibly and exposed with aria-current while other results are not", async () => {
  const { picker } = pickerWith();
  const element = mount(picker);
  await picker.search("");
  element.shadowRoot!.querySelector<HTMLButtonElement>("[data-result='1']")!.click();
  await vi.waitFor(() => expect(picker.state.status).toBe("selected"));
  const buttons = [...element.shadowRoot!.querySelectorAll<HTMLButtonElement>("[data-result]")];
  expect(buttons.map((button) => button.getAttribute("aria-current"))).toEqual([null, "true", null]);
  expect(buttons[1]?.querySelector(".marker")?.getAttribute("aria-hidden")).toBe("true");
  expect(buttons[1]?.textContent).toContain("Selected");
  await picker.search("again");
  expect(element.shadowRoot!.querySelector("[aria-current='true']")?.getAttribute("data-result")).toBe("1");
});

function type(element: HonuaCatalogPickerElement, value: string): void {
  const input = element.shadowRoot!.querySelector<HTMLInputElement>("#catalog-query")!;
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test("search as you type is off by default", () => {
  vi.useFakeTimers();
  const { picker, searchOgcRecords } = pickerWith();
  const element = mount(picker);
  type(element, "parcels");
  vi.advanceTimersByTime(5_000);
  expect(searchOgcRecords).not.toHaveBeenCalled();
});

test("search as you type debounces typing into one search and cancels the request it supersedes", async () => {
  vi.useFakeTimers();
  const { picker, searchOgcRecords } = pickerWith();
  const element = mount(picker, { attributes: { ...SEARCH_AS_YOU_TYPE, "search-delay": "250" } });
  type(element, "p");
  type(element, "pa");
  vi.advanceTimersByTime(200);
  expect(searchOgcRecords).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60);
  expect(searchOgcRecords).toHaveBeenCalledTimes(1);
  expect(searchOgcRecords.mock.calls[0]?.[0]).toMatchObject({ q: "pa" });
  const first = searchOgcRecords.mock.calls[0]?.[0].signal;
  type(element, "par");
  vi.advanceTimersByTime(250);
  expect(searchOgcRecords).toHaveBeenCalledTimes(2);
  expect(first?.aborted).toBe(true);
  await vi.runAllTimersAsync();
  expect(element.shadowRoot!.activeElement?.id).toBe("catalog-query");
});

test("choosing a result drops the pending search so it cannot cancel the selection", async () => {
  vi.useFakeTimers();
  const { picker, searchOgcRecords } = pickerWith();
  const element = mount(picker, { attributes: SEARCH_AS_YOU_TYPE });
  await picker.search("");
  type(element, "zon");
  element.shadowRoot!.querySelector<HTMLButtonElement>("[data-result='1']")!.click();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(searchOgcRecords).toHaveBeenCalledTimes(1);
  expect(picker.state.status).toBe("selected");
  expect(picker.state.selection?.record.id).toBe("Zoning");
});

test("search as you type drops a pending search on disconnect", () => {
  vi.useFakeTimers();
  const { picker, searchOgcRecords } = pickerWith();
  const element = mount(picker, { attributes: SEARCH_AS_YOU_TYPE });
  type(element, "parcels");
  element.remove();
  vi.advanceTimersByTime(5_000);
  expect(searchOgcRecords).not.toHaveBeenCalled();
});

test("declares forced-colors and prefers-contrast system colours, including the selected result", () => {
  expect(CATALOG_PICKER_CSS).toContain("@media (forced-colors: active), (prefers-contrast: more)");
  expect(CATALOG_PICKER_CSS).toMatch(/li button\[aria-current="true"\]\{border:3px solid Highlight\}/);
  for (const colour of ["CanvasText", "ButtonText", "ButtonFace", "GrayText"])
    expect(CATALOG_PICKER_CSS).toContain(colour);
});

test("stacks the search form and facets in a container narrower than 320px", () => {
  expect(CATALOG_PICKER_CSS).toContain("container-type:inline-size");
  expect(CATALOG_PICKER_CSS).toMatch(/@container \(max-width: 320px\)\{form,\.facets\{flex-direction:column/);
});

test("renders under dir=rtl with logical properties and no physical left/right declarations", async () => {
  const { picker } = pickerWith({ facets: ["theme"] });
  const element = mount(picker, { attributes: { dir: "rtl" } });
  await picker.search("");
  expect(element.getAttribute("dir")).toBe("rtl");
  expect(element.shadowRoot!.querySelectorAll("[data-result]")).toHaveLength(3);
  expect(CATALOG_PICKER_CSS).not.toMatch(/\b(left|right)\b/);
  expect(CATALOG_PICKER_CSS).toContain("text-align:start");
  expect(CATALOG_PICKER_CSS).toContain("margin-inline-start");
});

test("resolves labels, statuses, facet legends and the selected marker through German messages", async () => {
  const { picker } = pickerWith({ facets: ["format"] });
  const element = mount(picker, { messages: GERMAN_MESSAGES });
  await picker.search("");
  const root = element.shadowRoot!;
  const text = (selector: string) => root.querySelector(selector)!.textContent;
  const label = (selector: string) => root.querySelector(selector)!.getAttribute("aria-label");
  expect(label("section")).toBe("Katalogauswahl");
  expect(text("label[for='catalog-query']")).toBe("Datensätze suchen");
  expect(text("button[type='submit']")).toBe("Suchen");
  expect(label("[part='results']")).toBe("Katalogergebnisse");
  expect(label("[part='facets']")).toBe("Ergebnisse eingrenzen");
  expect(text("legend")).toBe("Format (Datei)");
  expect(root.querySelector("[data-facet]")!.parentElement!.textContent).toBe("GeoParquet: 2");
  expect(text("[role='status']")).toBe("Wählen Sie einen Datensatz.");
  root.querySelector<HTMLButtonElement>("[data-result='0']")!.click();
  await vi.waitFor(() => expect(text("[role='status']")).toBe("Datensatz ausgewählt."));
  expect(text(".marker")).toBe("Ausgewählt");
});
