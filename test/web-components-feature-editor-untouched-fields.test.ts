// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import type { Capability, EditEnvelope, EditResult, Source } from "../src/contract/types.js";
import type { HonuaFeatureEditorElement, HonuaFeatureEditorWorkflow } from "../src/web-components/index.js";
import { createFeatureEditorWorkflow, defineHonuaWebComponents } from "../src/web-components/index.js";

interface PermitAttributes {
  OBJECTID?: number;
  permit_no?: string | null;
  permit_kind?: number | string | null;
  status?: string | null;
  priority?: number | null;
  inspected?: boolean | null;
  version?: number;
  [key: string]: unknown;
}

const SCHEMA_FIELDS = [
  { name: "OBJECTID", type: "esriFieldTypeOID", alias: "Object ID", editable: false, nullable: false },
  { name: "permit_no", type: "esriFieldTypeString", alias: "Permit number", length: 12, nullable: false },
  {
    name: "status",
    type: "esriFieldTypeString",
    alias: "Status",
    domain: {
      type: "codedValue",
      codedValues: [
        { name: "Open", code: "open" },
        { name: "Closed", code: "closed" },
        { name: "Under review", code: "review" },
      ],
    },
  },
  {
    name: "priority",
    type: "esriFieldTypeInteger",
    alias: "Priority",
    domain: { type: "range", range: [1, 5] as [number, number] },
  },
  { name: "inspected", type: "boolean", alias: "Inspected" },
  { name: "version", type: "esriFieldTypeInteger", alias: "Version", editable: false },
];

const OPENED_AT = Date.UTC(2025, 11, 6, 5, 46);

function makeSource(extraFields: readonly Record<string, unknown>[] = []): Source<PermitAttributes> {
  const capabilities = new Set<Capability>(["query", "applyEdits"]);
  return {
    descriptor: {
      id: "permits",
      protocol: "geoservices-feature-service",
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities,
      schema: { fields: [...SCHEMA_FIELDS, ...extraFields], primaryKey: "OBJECTID" },
    },
    capabilities,
    applyEdits: vi.fn(
      async (envelope: EditEnvelope<PermitAttributes>): Promise<EditResult> => ({
        added: [],
        updated: envelope.updates?.length ? [{ id: envelope.updates[0]?.id ?? 1, success: true }] : [],
        deleted: [],
      }),
    ),
    attachments: {
      add: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(async () => []),
      query: vi.fn(async () => []),
    },
  } as unknown as Source<PermitAttributes>;
}

const sourceWithDate = () => makeSource([{ name: "opened_at", type: "esriFieldTypeDate", alias: "Opened" }]);

const feature = () => ({
  id: 1,
  attributes: {
    OBJECTID: 1,
    permit_no: "P-1",
    permit_kind: 1,
    status: "open",
    priority: 3,
    inspected: false,
    version: 7,
  },
  geometry: { type: "Point", coordinates: [1, 2] } as Record<string, unknown>,
});

function mount(workflow: HonuaFeatureEditorWorkflow<PermitAttributes>): HonuaFeatureEditorElement<PermitAttributes> {
  defineHonuaWebComponents();
  const element = document.createElement("honua-feature-editor") as HonuaFeatureEditorElement<PermitAttributes>;
  document.body.append(element);
  element.workflow = workflow;
  return element;
}

function query<E extends Element>(element: HonuaFeatureEditorElement<PermitAttributes>, selector: string): E {
  const found = element.shadowRoot?.querySelector<E>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

it("renders the stored date and an empty selection, and Tab through every field sends them unchanged", async () => {
  const source = sourceWithDate();
  const workflow = createFeatureEditorWorkflow({ source });
  const element = mount(workflow);
  const selected = feature();
  workflow.setSelection({ ...selected, attributes: { ...selected.attributes, status: null, opened_at: OPENED_AT } });
  workflow.begin("update");
  const setValue = vi.spyOn(workflow, "setValue");

  const date = query<HTMLInputElement>(element, "[data-field='opened_at']");
  expect(date.type).toBe("datetime-local");
  expect(date.getAttribute("value")).toBe("2025-12-06T05:46");
  expect(query<HTMLSelectElement>(element, "[data-field='status']").value).toBe("");
  for (const field of element.shadowRoot?.querySelectorAll<HTMLElement>("[data-field]") ?? []) {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true }));
  }
  expect(setValue).not.toHaveBeenCalled();

  await workflow.submit();
  const sent = vi.mocked(source.applyEdits).mock.calls[0]?.[0].updates?.[0]?.attributes;
  expect(sent).toMatchObject({ status: null, opened_at: OPENED_AT });
});

it("writes a picked date back as epoch milliseconds", () => {
  const workflow = createFeatureEditorWorkflow({ source: sourceWithDate() });
  const element = mount(workflow);
  workflow.setSelection(feature());
  workflow.begin("update");
  const control = query<HTMLInputElement>(element, "[data-field='opened_at']");
  control.value = "2026-01-02T03:04";
  control.dispatchEvent(new Event("change", { bubbles: true }));
  expect(workflow.snapshot().form?.controls.find((item) => item.name === "opened_at")?.value).toBe(
    Date.UTC(2026, 0, 2, 3, 4),
  );
});

it("keeps a stored value outside the domain selected", () => {
  const workflow = createFeatureEditorWorkflow({ source: makeSource() });
  const element = mount(workflow);
  const selected = feature();
  workflow.setSelection({ ...selected, attributes: { ...selected.attributes, status: "legacy" } });
  workflow.begin("update");
  expect(query<HTMLSelectElement>(element, "[data-field='status']").value).toBe("legacy");
});
