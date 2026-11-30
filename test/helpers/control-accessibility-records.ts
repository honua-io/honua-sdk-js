/**
 * Accessibility-scan mounts for the coordinate conversion panel, the table
 * records panel and a bounded feature table, in each scanned state.
 */

import type { Query, Result, Source } from "../../src/contract/types.js";
import { sourceFeatureSelectionTarget } from "../../src/exploration/selection.js";
import { createHonuaFeatureRecords } from "../../src/web-components/feature-table-records.js";
import { createHonuaFeatureTable } from "../../src/web-components/index.js";
import { append, settle } from "./control-accessibility-data.js";

type ControlState = "default" | "open" | "error" | "empty";
type Mount = (host: HTMLElement) => Promise<HTMLElement>;

const CONVERSION_INPUT: Readonly<Record<ControlState, string | undefined>> = {
  default: "21.3069, -157.8583",
  open: `21°18'24.8"N, 157°51'29.9"W`,
  error: "91, 0",
  empty: undefined,
};

export function coordinateConversion(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { convertText?(text: string): unknown }>(host, "honua-coordinate-conversion", {
      label: "Coordinates",
      "source-crs": "EPSG:4326",
      "target-crs": "EPSG:3857",
      precision: "2",
    });
    const input = CONVERSION_INPUT[state];
    if (input !== undefined) {
      const field = control.shadowRoot?.querySelector<HTMLInputElement>("[data-input]");
      if (field) field.value = input;
      control.convertText?.(input);
    }
    await settle();
    return control;
  };
}

function recordsSource(state: ControlState): Source {
  return {
    descriptor: { id: "parcels", protocol: "geoservices-feature-service", locator: { url: "https://example.test" } },
    capabilities: new Set(["query", "queryRelated", "attachments"]),
    async queryRelated() {
      if (state === "error") throw new Error("Related records could not be read.");
      const features = [1, 2].map((index) => ({ attributes: { PERMIT: `P-${index}`, STATUS: "open" } }));
      return { groups: [{ sourceId: 1, features }], exceededTransferLimit: true };
    },
    attachments: { add: async () => ({ success: true, attachmentId: 9 }), delete: async () => [] },
  } as unknown as Source;
}

export function featureTableRecords(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { records?: unknown; render?(): void }>(host, "honua-feature-table-records", {
      label: "Parcel records",
    });
    const records = createHonuaFeatureRecords({
      source: recordsSource(state),
      relationships: [{ id: 0, label: "Permits" }],
      pageSize: 2,
      limits: { maxBytes: 1_000_000 },
      loadAttachmentPage: async () => ({ items: [{ id: 7, parentId: 1, name: "site.jpg", size: 2048 }], total: 1 }),
    });
    control.records = records;
    if (state !== "empty") await records.open(sourceFeatureSelectionTarget("parcels", 1));
    if (state === "open") control.shadowRoot?.querySelector<HTMLButtonElement>("[data-delete]")?.click();
    await settle();
    return control;
  };
}

type Row = { OBJECTID: number; NAME: string; ZONE: string };

const ROWS = 60;

function boundedRows(): Source<Row> {
  return {
    descriptor: {
      id: "parcels",
      protocol: "geoservices-feature-service",
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities: new Set(["query"]),
      schema: { primaryKey: "OBJECTID" },
    },
    async query(request?: Query<Row>): Promise<Result<Row>> {
      const offset = request?.pagination?.offset ?? 0;
      const limit = request?.pagination?.limit ?? 10;
      const ids = Array.from({ length: Math.max(0, Math.min(limit, ROWS - offset)) }, (_, index) => offset + index + 1);
      const features = ids.map((id) => ({
        attributes: { OBJECTID: id, NAME: `Parcel ${id}`, ZONE: id % 2 ? "R1" : "C2" },
      }));
      return { features, exceededTransferLimit: offset + features.length < ROWS, totalCount: ROWS };
    },
  } as unknown as Source<Row>;
}

/** A grid over the bounded engine, for the key map and focus checks the controller lane cannot make. */
export async function mountBoundedTable(): Promise<void> {
  const host = document.querySelector<HTMLElement>("main") ?? document.body;
  host.replaceChildren();
  const control = append<HTMLElement & { table?: unknown }>(host, "honua-feature-table", { label: "Parcels" });
  control.setAttribute("data-scanned", "");
  control.table = createHonuaFeatureTable<Row>({
    source: boundedRows(),
    sourceId: "parcels",
    columns: [
      { field: "OBJECTID", label: "ID", type: "integer" },
      { field: "NAME", label: "Name", type: "string" },
      { field: "ZONE", label: "Zone", type: "string" },
    ],
    budgets: { pageSize: 20, windowOverscan: 0 },
  });
  await (control as HTMLElement & { refresh?(): Promise<unknown> }).refresh?.();
  await settle();
}
