/**
 * Accessibility fixture mounts for the feature inspection and feature editor
 * controls, in their default, open, error and empty states.
 */

import type { Capability, EditResult, Source } from "../../src/contract/types.js";
import { createFeatureEditorWorkflow } from "../../src/web-components/feature-editor-workflow.js";
import type {
  HonuaFeatureInspectionController,
  HonuaFeatureInspectionSnapshot,
} from "../../src/web-components/feature-inspection.js";
import { append, settle } from "./control-accessibility-data.js";
import type { ControlState } from "./control-accessibility-states.js";

type Mount = (host: HTMLElement) => Promise<HTMLElement>;

const PERMIT_TARGET = { sourceId: "permits", id: 1 };
const PAGE = { offset: 0, limit: 2, total: 4, hasPrevious: false, hasNext: true, truncated: false };

const IDLE_INSPECTION: HonuaFeatureInspectionSnapshot = {
  status: "idle",
  candidates: [],
  activeIndex: 0,
  relationships: [],
  diagnostics: [],
  search: { status: "idle", query: "", results: [], diagnostics: [] },
};

function readyInspection(): HonuaFeatureInspectionSnapshot {
  return {
    ...IDLE_INSPECTION,
    status: "ready",
    origin: "map",
    candidates: [{ target: PERMIT_TARGET }, { target: { sourceId: "permits", id: 2 } }],
    feature: {
      target: PERMIT_TARGET,
      title: "Permit P-1",
      description: "Residential permit under review",
      fields: [
        { name: "status", label: "Status", value: "open", text: "Open" },
        { name: "priority", label: "Priority", value: 3, text: "3" },
      ],
      links: [{ label: "Permit record", href: "https://example.test/permits/1", external: true }],
      attributes: { OBJECTID: 1, status: "open" },
    },
    attachments: { ...PAGE, items: [{ id: 1, parentId: 1, name: "site-plan.pdf", size: 4096 }] },
    relationships: [
      {
        id: 3,
        label: "Inspections",
        fields: [],
        page: { ...PAGE, items: [{ attributes: { OBJECTID: 11, NAME: "Footing inspection" } }] },
      },
    ],
  };
}

function searchingInspection(): HonuaFeatureInspectionSnapshot {
  const result = {
    id: "permits:1",
    target: PERMIT_TARGET,
    title: "Permit P-1",
    subtitle: "Permits",
    feature: { attributes: { OBJECTID: 1 } },
  };
  return { ...readyInspection(), search: { status: "ready", query: "P-1", results: [result], diagnostics: [] } };
}

function failedInspection(): HonuaFeatureInspectionSnapshot {
  return {
    ...IDLE_INSPECTION,
    status: "error",
    diagnostics: [{ code: "query-failed", message: "The permit could not be loaded." }],
    search: {
      status: "error",
      query: "P-9",
      results: [],
      diagnostics: [{ code: "search-failed", message: "Search is unavailable." }],
    },
  };
}

const INSPECTION_SNAPSHOTS: Record<ControlState, () => HonuaFeatureInspectionSnapshot> = {
  default: readyInspection,
  open: searchingInspection,
  error: failedInspection,
  empty: () => IDLE_INSPECTION,
};

/** A controller that always shows `snapshot` and records which of its actions were requested. */
function inspectionController(snapshot: HonuaFeatureInspectionSnapshot) {
  const calls: string[] = [];
  const record =
    <T>(name: string, result: () => T) =>
    () => {
      calls.push(name);
      return result();
    };
  const current = async () => snapshot;
  const controller: HonuaFeatureInspectionController & { readonly calls: readonly string[] } = {
    calls,
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listener(snapshot);
      return { remove: () => undefined };
    },
    open: record("open", current),
    openFromMapClick: record("openFromMapClick", current),
    openFromTableRow: record("openFromTableRow", current),
    openSearchResult: record("openSearchResult", current),
    search: record("search", async () => snapshot.search),
    navigate: record("navigate", current),
    next: record("next", current),
    previous: record("previous", current),
    setAttachmentPage: record("setAttachmentPage", () => snapshot),
    setRelationshipPage: record("setRelationshipPage", () => snapshot),
    refresh: record("refresh", current),
    applyRealtime: () => snapshot,
    close: record("close", () => undefined),
    dispose: () => undefined,
  };
  return controller;
}

export function featureInspection(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { inspection?: unknown }>(host, "honua-feature-inspection", {
      label: "Permit inspection",
    });
    control.inspection = inspectionController(INSPECTION_SNAPSHOTS[state]());
    await settle();
    return control;
  };
}

const PERMIT_FIELDS = [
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
      ],
    },
  },
  { name: "priority", type: "esriFieldTypeInteger", alias: "Priority", domain: { type: "range", range: [1, 5] } },
  { name: "inspected", type: "boolean", alias: "Inspected" },
];

function permitSource(applyEdits: () => Promise<EditResult>): Source {
  const capabilities = new Set<Capability>(["query", "applyEdits", "attachments"]);
  return {
    descriptor: {
      id: "permits",
      protocol: "geoservices-feature-service",
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities,
      schema: { fields: PERMIT_FIELDS, primaryKey: "OBJECTID" },
    },
    capabilities,
    applyEdits,
    attachments: { list: async () => [], query: async () => [] },
  } as unknown as Source;
}

const PERMIT = {
  id: 1,
  attributes: { OBJECTID: 1, permit_no: "P-1", status: "open", priority: 3, inspected: false },
  geometry: { type: "Point", coordinates: [-157.86, 21.3] },
};

async function editorWorkflow(state: Exclude<ControlState, "empty">) {
  const rejected = async (): Promise<EditResult> => {
    throw new Error("The server refused the edit.");
  };
  const accepted = async (): Promise<EditResult> => ({ added: [], updated: [{ id: 1, success: true }], deleted: [] });
  const workflow = createFeatureEditorWorkflow({ source: permitSource(state === "error" ? rejected : accepted) });
  workflow.setSelection(PERMIT);
  if (state === "default") return workflow;
  workflow.begin("update");
  if (state === "error") {
    workflow.setValue("permit_no", "P-1");
    workflow.setValue("status", "closed");
    await workflow.submit().catch(() => undefined);
  }
  return workflow;
}

export function featureEditor(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { workflow?: unknown }>(host, "honua-feature-editor", {
      label: "Permit editor",
    });
    if (state !== "empty") control.workflow = await editorWorkflow(state);
    await settle();
    return control;
  };
}
