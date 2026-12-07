// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import type { Capability, EditEnvelope, EditResult, Source } from "../src/contract/types.js";
import type { HonuaFeatureEditorElement } from "../src/web-components/index.js";
import { createFeatureEditorWorkflow, defineHonuaWebComponents } from "../src/web-components/index.js";

interface UntouchedRecord {
  OBJECTID?: number;
  status?: string | null;
  opened_at?: number | null;
  [key: string]: unknown;
}

const OPENED_AT = Date.UTC(2025, 11, 6, 5, 46);

function mountEditor(attributes: Partial<UntouchedRecord> = {}) {
  defineHonuaWebComponents();
  const capabilities = new Set<Capability>(["query", "applyEdits"]);
  const source = {
    descriptor: {
      id: "records",
      protocol: "geoservices-feature-service",
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities,
      schema: {
        primaryKey: "OBJECTID",
        fields: [
          { name: "OBJECTID", type: "esriFieldTypeOID", editable: false, nullable: false },
          {
            name: "status",
            type: "esriFieldTypeString",
            domain: {
              type: "codedValue",
              codedValues: [
                { name: "Open", code: "open" },
                { name: "Closed", code: "closed" },
              ],
            },
          },
          { name: "opened_at", type: "esriFieldTypeDate", alias: "Opened" },
        ],
      },
    },
    capabilities,
    applyEdits: vi.fn(
      async (envelope: EditEnvelope<UntouchedRecord>): Promise<EditResult> => ({
        added: [],
        updated: envelope.updates?.length ? [{ id: 1, success: true }] : [],
        deleted: [],
      }),
    ),
  } as unknown as Source<UntouchedRecord>;
  const workflow = createFeatureEditorWorkflow({ source });
  const element = document.createElement("honua-feature-editor") as HonuaFeatureEditorElement<UntouchedRecord>;
  document.body.append(element);
  element.workflow = workflow;
  workflow.setSelection({ id: 1, attributes: { OBJECTID: 1, status: "open", ...attributes } });
  workflow.begin("update");
  return { source, workflow, element };
}

function fieldControl<E extends Element>(element: HonuaFeatureEditorElement<UntouchedRecord>, name: string): E {
  const control = element.shadowRoot?.querySelector<E>(`[data-field='${name}']`);
  if (!control) throw new Error(`missing field ${name}`);
  return control;
}

it("renders the stored date and an empty selection, and Tab through every field sends them unchanged", async () => {
  const { source, workflow, element } = mountEditor({ status: null, opened_at: OPENED_AT });
  const setValue = vi.spyOn(workflow, "setValue");

  const date = fieldControl<HTMLInputElement>(element, "opened_at");
  expect(date.type).toBe("datetime-local");
  expect(date.getAttribute("value")).toBe("2025-12-06T05:46");
  expect(fieldControl<HTMLSelectElement>(element, "status").value).toBe("");
  for (const field of element.shadowRoot?.querySelectorAll<HTMLElement>("[data-field]") ?? []) {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true }));
  }
  expect(setValue).not.toHaveBeenCalled();

  await workflow.submit();
  const sent = vi.mocked(source.applyEdits).mock.calls[0]?.[0].updates?.[0]?.attributes;
  expect(sent).toMatchObject({ status: null, opened_at: OPENED_AT });
});

it("writes a picked date back as epoch milliseconds", () => {
  const { workflow, element } = mountEditor();
  const control = fieldControl<HTMLInputElement>(element, "opened_at");
  control.value = "2026-01-02T03:04";
  control.dispatchEvent(new Event("change", { bubbles: true }));
  expect(workflow.snapshot().form?.controls.find((item) => item.name === "opened_at")?.value).toBe(
    Date.UTC(2026, 0, 2, 3, 4),
  );
});

it("keeps a stored value outside the domain selected", () => {
  const { element } = mountEditor({ status: "legacy" });
  expect(fieldControl<HTMLSelectElement>(element, "status").value).toBe("legacy");
});
