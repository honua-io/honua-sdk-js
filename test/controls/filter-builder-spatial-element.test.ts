// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { defineHonuaFilterBuilder } from "../../src/controls/filter-builder-element.js";
import type { HonuaFilterBuilderElement } from "../../src/controls/filter-builder-element.js";
import type { HonuaFilterBuilderDraft } from "../../src/controls/filter-builder.js";
import { envelope, point } from "../../src/core/spatial-filter.js";
import { createFilterRegistry } from "../../src/filter-registry/index.js";

const draft: HonuaFilterBuilderDraft = {
  ownerId: "notification",
  sourceId: "parcels",
  fields: [{ name: "zone", type: "string" }],
  rows: [],
  references: {
    view: envelope(-158, 21, -157, 22),
    selection: { ...point(-157.855, 21.305), label: "the selected parcel" },
  },
};

beforeAll(() => defineHonuaFilterBuilder());
afterEach(() => document.body.replaceChildren());

function mount(overrides: Partial<HonuaFilterBuilderDraft> = {}): HonuaFilterBuilderElement {
  const element = document.createElement("honua-filter-builder") as HonuaFilterBuilderElement;
  element.draft = { ...draft, ...overrides };
  document.body.append(element);
  return element;
}

function query<T extends Element>(element: HonuaFilterBuilderElement, selector: string): T {
  return element.shadowRoot!.querySelector<T>(selector)!;
}

function choose(element: HonuaFilterBuilderElement, selector: string, value: string): void {
  const control = query<HTMLSelectElement | HTMLInputElement>(element, selector);
  control.value = value;
  control.dispatchEvent(new Event("change", { bubbles: true }));
}

test("a spatial row is built with native controls and focus follows each action", () => {
  const element = mount();
  query<HTMLButtonElement>(element, "[data-add-spatial]").click();
  expect(element.shadowRoot!.activeElement).toBe(query(element, "[data-spatial-operator]"));
  choose(element, "[data-spatial-operator]", "within-distance");
  choose(element, "[data-geometry]", "selection");
  query<HTMLInputElement>(element, "[data-distance]").value = "500";
  choose(element, "[data-unit]", "feet");
  const row = query(element, "[data-spatial-row]");
  const controls = [...row.querySelectorAll("select, input, button")];
  expect(controls.map((control) => control.tagName)).toEqual(["SELECT", "SELECT", "INPUT", "SELECT", "BUTTON"]);
  expect(controls.every((control) => !control.hasAttribute("tabindex"))).toBe(true);
  const description = query(element, "[data-spatial-description]");
  expect(description.textContent).toBe("Within 152.4 m (500 ft) of the selected parcel");
  expect(query(element, "[data-spatial-operator]").getAttribute("aria-describedby")).toBe(description.id);
  query<HTMLButtonElement>(element, "[data-remove-spatial]").click();
  expect(element.shadowRoot!.querySelector("[data-spatial-row]")).toBeNull();
  expect(element.shadowRoot!.activeElement).toBe(query(element, "[data-add-spatial]"));
});

test("match any and a spatial row apply as one OR expression", async () => {
  const element = mount({
    rows: [{ field: "zone", operator: "eq", value: "R1" }],
    spatialRows: [{ operator: "within", geometry: "view" }],
  });
  choose(element, "[data-match]", "any");
  const projection = await element.apply();
  expect(projection.cql2).toBe(
    "(zone = 'R1') OR (S_WITHIN(geometry, POLYGON((-158 21, -157 21, -157 22, -158 22, -158 21))))",
  );
});

test("a server without spatial conformance gets a message, not a request", async () => {
  const countRows = vi.fn(async () => 1);
  const element = mount({
    conformsTo: ["http://www.opengis.net/spec/cql2/1.0/conf/basic-cql2"],
    spatialRows: [{ operator: "intersects", geometry: "view" }],
  });
  element.countRows = countRows;
  expect(query<HTMLButtonElement>(element, "[data-add-spatial]").disabled).toBe(true);
  expect(query(element, "[data-spatial-note]").textContent).toContain("does not advertise CQL2 spatial filtering");
  query<HTMLFormElement>(element, "form").dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(element.countStatus).toContain("does not advertise CQL2 spatial filtering"));
  expect(countRows).not.toHaveBeenCalled();
});

test("a new spatial row starts with a geometry the server can evaluate", () => {
  const element = mount({ conformsTo: ["http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions"] });
  query<HTMLButtonElement>(element, "[data-add-spatial]").click();
  expect(query<HTMLSelectElement>(element, "[data-geometry]").value).toBe("selection");
});

test("without geometry to offer the add button explains why it is disabled", () => {
  const element = mount({ references: {} });
  expect(query<HTMLButtonElement>(element, "[data-add-spatial]").disabled).toBe(true);
  expect(query(element, "[data-spatial-note]").textContent).toContain("Sketch an area");
});

test("a within-distance draft is applied to a shared registry as one expression clause", async () => {
  const element = mount({ spatialRows: [{ operator: "within-distance", geometry: "selection", distance: 50 }] });
  element.registry = createFilterRegistry();
  query<HTMLFormElement>(element, "form").dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(element.registry?.snapshot.clauses).toHaveLength(1));
  expect(element.registry?.snapshot.clauses[0]?.expression).toMatchObject({
    kind: "spatial",
    operator: "within-distance",
    distanceMeters: 50,
  });
});
