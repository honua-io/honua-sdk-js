// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { defineHonuaFilterBuilder } from "../../src/controls/filter-builder-element.js";
import type {
  HonuaFilterBuilderDistinctValues,
  HonuaFilterBuilderElement,
  HonuaFilterBuilderMessageOverrides,
} from "../../src/controls/filter-builder-element.js";
import { FILTER_BUILDER_CSS } from "../../src/controls/filter-builder-view.js";
import type {
  HonuaFilterBuilderDraft,
  HonuaFilterBuilderField,
  HonuaFilterBuilderProjection,
} from "../../src/controls/filter-builder.js";

const draft: HonuaFilterBuilderDraft = {
  ownerId: "zoning",
  sourceId: "parcels",
  fields: [
    { name: "population", type: "number" },
    {
      name: "zone",
      label: "Zone",
      type: "string",
      domain: [
        { value: "R1", label: "Residential" },
        { value: "C2", label: "Commercial" },
      ],
    },
    { name: "plan", type: "string" },
  ],
  rows: [{ field: "zone", operator: "eq", value: "R1" }],
};

beforeAll(() => defineHonuaFilterBuilder());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

interface MountSetup {
  readonly rows?: HonuaFilterBuilderDraft["rows"];
  readonly attributes?: Readonly<Record<string, string>>;
  readonly distinctValues?: HonuaFilterBuilderDistinctValues;
  readonly messages?: HonuaFilterBuilderMessageOverrides;
}

function mount(setup: MountSetup = {}): HonuaFilterBuilderElement {
  const element = document.createElement("honua-filter-builder") as HonuaFilterBuilderElement;
  for (const [name, value] of Object.entries(setup.attributes ?? {})) element.setAttribute(name, value);
  if (setup.distinctValues) element.distinctValues = setup.distinctValues;
  if (setup.messages) element.messages = setup.messages;
  element.draft = setup.rows ? { ...draft, rows: setup.rows } : draft;
  document.body.append(element);
  return element;
}

const LIVE_APPLY = { "live-apply": "" };
const POPULATION_ROW = [{ field: "population", operator: "gte", value: "1" }] as const;

function typeValue(element: HonuaFilterBuilderElement, value: string): void {
  const input = element.shadowRoot!.querySelector<HTMLInputElement>("[data-value]")!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function select(element: HonuaFilterBuilderElement, selector: string, value: string): void {
  const control = element.shadowRoot!.querySelector<HTMLSelectElement>(selector)!;
  control.focus();
  control.value = value;
  control.dispatchEvent(new Event("change", { bubbles: true }));
}

test("a field domain renders a picklist labelled for assistive technology", () => {
  const element = mount();
  const picklist = element.shadowRoot!.querySelector<HTMLSelectElement>("select[data-value]")!;
  expect(picklist.closest("label")?.textContent).toContain("Value");
  expect([...picklist.options].map((option) => [option.value, option.text])).toEqual([
    ["", "Choose a value"],
    ["R1", "Residential"],
    ["C2", "Commercial"],
  ]);
  expect(picklist.value).toBe("R1");
});

test("an in row with a picklist is a multiple select whose choices compile to CQL2", async () => {
  const element = mount();
  select(element, "[data-operator]", "in");
  const list = element.shadowRoot!.querySelector<HTMLSelectElement>("select[data-values]")!;
  expect(list.multiple).toBe(true);
  for (const option of list.options) option.selected = true;
  const projection = await element.apply();
  expect(projection.cql2).toBe("zone IN ('R1', 'C2')");
});

test("distinct values load once per field, fill the picklist and keep the focused control", async () => {
  let finish: (values: readonly string[]) => void = () => undefined;
  const distinctValues = vi.fn(
    (_field: HonuaFilterBuilderField, _signal: AbortSignal) =>
      new Promise<readonly string[]>((resolve) => {
        finish = resolve;
      }),
  );
  const element = mount({ distinctValues, rows: [{ field: "plan", operator: "eq", value: "" }] });
  element.render();
  expect(distinctValues).toHaveBeenCalledTimes(1);
  expect(distinctValues.mock.calls[0]?.[0]).toMatchObject({ name: "plan" });
  element.shadowRoot!.querySelector<HTMLSelectElement>("[data-operator]")!.focus();
  finish(["Downtown", "Harbor", "Downtown", 7 as unknown as string]);
  await vi.waitFor(() => expect(element.shadowRoot!.querySelector("select[data-value]")).not.toBeNull());
  const options = [...element.shadowRoot!.querySelectorAll<HTMLOptionElement>("select[data-value] option")];
  expect(options.map((option) => option.value)).toEqual(["", "Downtown", "Harbor"]);
  expect(element.shadowRoot!.activeElement?.getAttribute("data-focus")).toBe("operator-0");
});

test("disconnecting aborts a pending distinct-values request", () => {
  const distinctValues = vi.fn(
    (_field: HonuaFilterBuilderField, _signal: AbortSignal) => new Promise<readonly string[]>(() => undefined),
  );
  const element = mount({ distinctValues, rows: [{ field: "plan", operator: "eq", value: "" }] });
  const signal = distinctValues.mock.calls[0]?.[1];
  expect(signal?.aborted).toBe(false);
  element.remove();
  expect(signal?.aborted).toBe(true);
});

test("choosing between shows lower and upper bounds and narrows operators to the field type", async () => {
  const element = mount({ rows: [{ field: "population", operator: "gte", value: "10" }] });
  const operators = [...element.shadowRoot!.querySelectorAll<HTMLOptionElement>("[data-operator] option")];
  expect(operators.map((option) => option.value)).not.toContain("like");
  select(element, "[data-operator]", "between");
  expect(element.shadowRoot!.activeElement?.getAttribute("data-focus")).toBe("operator-0");
  const upper = element.shadowRoot!.querySelector<HTMLInputElement>("[data-value-upper]")!;
  expect(element.shadowRoot!.querySelector<HTMLInputElement>("[data-value]")!.value).toBe("10");
  upper.value = "20";
  expect((await element.apply()).cql2).toBe("population BETWEEN 10 AND 20");
});

test("changing the field resets an operator the new field does not offer", () => {
  const element = mount({ rows: [{ field: "population", operator: "between", values: ["1", "2"] }] });
  select(element, "[data-field]", "plan");
  expect(element.draft?.rows[0]).toMatchObject({ field: "plan", operator: "eq" });
});

test("changing one row leaves an unsupported operator on another row for validation to refuse", async () => {
  const element = mount({
    rows: [
      { field: "population", operator: "like", value: "10" },
      { field: "plan", operator: "eq", value: "Harbor" },
    ],
  });
  const operators = element.shadowRoot!.querySelectorAll<HTMLSelectElement>("[data-operator]");
  operators[1]!.focus();
  operators[1]!.value = "ne";
  operators[1]!.dispatchEvent(new Event("change", { bubbles: true }));
  expect(element.draft?.rows.map((row) => row.operator)).toEqual(["like", "ne"]);
  await expect(element.apply()).rejects.toThrow(/operator offered for this field/);
});

test("a list without a picklist takes one value per line", async () => {
  const element = mount({ rows: [{ field: "plan", operator: "in", values: ["Downtown"] }] });
  const values = element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea[data-values]")!;
  expect(values.value).toBe("Downtown");
  values.value = "Downtown\n Harbor\n\n";
  expect((await element.apply()).cql2).toBe("plan IN ('Downtown', ' Harbor')");
});

test("live apply is off by default", () => {
  vi.useFakeTimers();
  const element = mount();
  const changes = vi.fn();
  element.addEventListener("honua-filter-change", changes);
  select(element, "select[data-value]", "C2");
  vi.advanceTimersByTime(10_000);
  expect(changes).not.toHaveBeenCalled();
});

test("live apply debounces edits into one change event carrying CQL2 text and JSON", async () => {
  vi.useFakeTimers();
  const element = mount({ attributes: { ...LIVE_APPLY, "live-apply-delay": "200" }, rows: POPULATION_ROW });
  const changes = vi.fn((_event: Event) => undefined);
  element.addEventListener("honua-filter-change", changes);
  for (const typed of ["4", "42"]) {
    typeValue(element, typed);
    vi.advanceTimersByTime(150);
  }
  const details = () =>
    changes.mock.calls.map(([event]) => (event as CustomEvent<HonuaFilterBuilderProjection>).detail);
  expect(details()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(60);
  expect(details()).toHaveLength(1);
  expect(details()[0]).toMatchObject({
    cql2: "population >= 42",
    cql2Json: { op: ">=", args: [{ property: "population" }, 42] },
  });
});

test("a pending live apply is dropped when the host replaces the draft or turns live apply off", async () => {
  vi.useFakeTimers();
  const element = mount({ attributes: LIVE_APPLY, rows: POPULATION_ROW });
  const changes = vi.fn();
  element.addEventListener("honua-filter-change", changes);
  typeValue(element, "5");
  element.draft = { ...draft, rows: [{ field: "population", operator: "gte", value: "9" }] };
  await vi.advanceTimersByTimeAsync(1_000);
  typeValue(element, "5");
  element.removeAttribute("live-apply");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(changes).not.toHaveBeenCalled();
});

test("reports invalid live edits without throwing and drops a pending apply on disconnect", async () => {
  vi.useFakeTimers();
  const element = mount({ attributes: LIVE_APPLY, rows: POPULATION_ROW });
  typeValue(element, "not a number");
  await vi.advanceTimersByTimeAsync(300);
  expect(element.countStatus).toMatch(/^Filters were not applied/);
  const changes = vi.fn();
  element.addEventListener("honua-filter-change", changes);
  typeValue(element, "3");
  element.remove();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(changes).not.toHaveBeenCalled();
});

test("the compact layout keeps every row control's accessible name while hiding the visible label", () => {
  const element = mount({ attributes: { layout: "compact" } });
  expect(FILTER_BUILDER_CSS).toContain(':host([layout="compact"]) .row .label-text');
  expect(FILTER_BUILDER_CSS).toMatch(/\.label-text \{ position:absolute; inline-size:1px;[^}]*clip-path:inset\(50%\)/);
  const field = element.shadowRoot!.querySelector("[data-field]")!;
  expect(field.closest("label")?.querySelector(".label-text")?.textContent).toBe("Field 1");
});

test("declares forced-colors and prefers-contrast system colours for borders, buttons and focus", () => {
  expect(FILTER_BUILDER_CSS).toContain("@media (forced-colors: active), (prefers-contrast: more)");
  for (const colour of ["CanvasText", "ButtonText", "ButtonFace", "GrayText", "Highlight"])
    expect(FILTER_BUILDER_CSS).toContain(colour);
});

test("stacks rows, bounds and buttons full width in a container narrower than 320px", () => {
  expect(FILTER_BUILDER_CSS).toContain("container-type:inline-size");
  expect(FILTER_BUILDER_CSS).toMatch(/@container \(max-width: 320px\) \{[^@]*flex-direction:column/);
  expect(FILTER_BUILDER_CSS).toMatch(/@container \(max-width: 320px\) \{[^@]*inline-size:100%/);
});

test("renders under dir=rtl with logical sizing and no physical left/right declarations", () => {
  const element = mount({ attributes: { dir: "rtl" } });
  expect(element.getAttribute("dir")).toBe("rtl");
  expect(element.shadowRoot!.querySelectorAll("[data-row]")).toHaveLength(1);
  expect(FILTER_BUILDER_CSS).not.toMatch(/\b(left|right)\b/);
  expect(FILTER_BUILDER_CSS).not.toMatch(/(^|[\s;{])(width|min-width|max-width|height|min-height):/);
  expect(FILTER_BUILDER_CSS).toContain("max-inline-size:100%");
});

test("resolves every label, status and operator through injected German messages", async () => {
  const element = mount({
    messages: {
      formLabel: "Zeilen filtern",
      fieldLabel: (rowNumber) => `Feld ${rowNumber}`,
      valueLabel: "Wert",
      chooseValue: "Wert wählen",
      removeRow: "Entfernen",
      removeRowLabel: (rowNumber) => `Filter ${rowNumber} entfernen`,
      addRow: "Filter hinzufügen",
      apply: "Filter anwenden",
      noFilter: "Kein Filter angewendet.",
      draftChanged: "Entwurf geändert.",
      countNotRequested: "Filter angewendet.",
      operators: { eq: "Gleich" },
    },
  });
  const root = element.shadowRoot!;
  expect(root.querySelector("form")?.getAttribute("aria-label")).toBe("Zeilen filtern");
  expect(root.querySelector("[data-field]")?.closest("label")?.textContent).toContain("Feld 1");
  expect(root.querySelector("[data-operator] option[value='eq']")?.textContent).toBe("Gleich");
  expect(root.querySelector("[data-operator] option[value='ne']")?.textContent).toBe("Differs from");
  expect(root.querySelector("[data-remove]")?.getAttribute("aria-label")).toBe("Filter 1 entfernen");
  expect(root.querySelector("[data-add]")?.textContent).toBe("Filter hinzufügen");
  expect(root.querySelector("output")?.textContent).toBe("Entwurf geändert.");
  await element.apply();
  expect(root.querySelector("output")?.textContent).toBe("Filter angewendet.");
});
