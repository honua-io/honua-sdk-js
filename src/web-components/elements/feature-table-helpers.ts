import type { FilterClause } from "../../filter-registry/index.js";
import type { HonuaApplicationContext } from "../application-context.js";
import type {
  HonuaFeatureTableConflict,
  HonuaFeatureTableFocusMove,
  HonuaFeatureTableSnapshot,
} from "../feature-table-engine.js";
import type {
  HonuaComponentStatus,
  HonuaFeatureRecord,
  HonuaFeatureTableModel,
  HonuaWebComponentState,
} from "../types.js";
import { escapeAttribute, escapeHtml } from "./base.js";

/** Detail of the `honua-table-conflict` event dispatched by `<honua-feature-table>`. */
export interface HonuaFeatureTableConflictDetail {
  readonly code: HonuaFeatureTableConflict["code"];
  readonly message: string;
  readonly rowKeys: readonly string[];
}

export interface TableModelFromStateOptions<T> {
  readonly state: HonuaWebComponentState<T> | undefined;
  readonly sourceId: string | undefined;
  readonly fields: readonly string[] | undefined;
  readonly pageSize: number | undefined;
}

export interface DomFocusMoveOptions {
  readonly move: HonuaFeatureTableFocusMove;
  readonly cell: HTMLTableCellElement;
  readonly row: HTMLTableRowElement | null;
  readonly root: ShadowRoot | null;
}

/**
 * Project a bounded snapshot onto the legacy {@link HonuaFeatureTableModel} so
 * existing `refresh()` callers keep compiling. `totalCount` is only the
 * engine's count when the engine actually knows one; a partial or unknown count
 * reports the resident row count, which the `exceededTransferLimit` flag marks
 * as incomplete rather than presenting it as a total.
 */
export function featureTableModelFromSnapshot<T>(snapshot: HonuaFeatureTableSnapshot<T>): HonuaFeatureTableModel<T> {
  const rows = snapshot.rows.filter((row): row is NonNullable<typeof row> => row !== undefined);
  const known = snapshot.count.kind === "known" || snapshot.count.kind === "estimated";
  return {
    sourceId: snapshot.sourceId,
    status: legacyStatusForState(snapshot.state),
    fields: snapshot.visibleColumns.map((column) => column.field),
    rows: rows.map((row) => ({
      id: row.id,
      sourceId: row.sourceId,
      attributes: row.attributes,
      ...(row.geometry !== undefined ? { geometry: row.geometry } : {}),
    })),
    totalCount: known ? (snapshot.count.value ?? snapshot.count.loaded) : snapshot.count.loaded,
    ...(known ? {} : { exceededTransferLimit: true }),
    ...(snapshot.error !== undefined ? { error: snapshot.error } : {}),
  };
}

function legacyStatusForState(state: HonuaFeatureTableSnapshot["state"]): HonuaComponentStatus {
  switch (state) {
    case "idle":
      return "idle";
    case "loading":
      return "loading";
    case "error":
      return "error";
    case "unsupported":
      return "unsupported";
    default:
      return "ready";
  }
}

export function tableModelFromState<T>(options: TableModelFromStateOptions<T>): HonuaFeatureTableModel<T> {
  const resolvedSourceId = options.sourceId ?? Object.keys(options.state?.featuresBySource ?? {})[0];
  const rows = resolvedSourceId ? [...(options.state?.featuresBySource[resolvedSourceId] ?? [])] : [];
  const modelFields = options.fields ?? inferFields(rows);
  return {
    sourceId: resolvedSourceId,
    status: options.state?.status ?? "idle",
    fields: modelFields,
    rows: options.pageSize ? rows.slice(0, options.pageSize) : rows,
    totalCount: rows.length,
  };
}

function inferFields<T>(rows: readonly HonuaFeatureRecord<T>[]): string[] {
  const fields = new Set<string>();
  for (const row of rows) {
    for (const field of Object.keys(row.attributes as Record<string, unknown>)) fields.add(field);
  }
  return [...fields];
}

export function isApplicationFilterClause(value: unknown): value is FilterClause {
  if (typeof value !== "object" || value === null || !("id" in value) || !("owner" in value)) return false;
  const owner = value.owner;
  return (
    typeof value.id === "string" &&
    typeof owner === "object" &&
    owner !== null &&
    "kind" in owner &&
    typeof owner.kind === "string" &&
    "id" in owner &&
    typeof owner.id === "string"
  );
}

export function sameApplicationValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function buildApplicationPresentationHtml<T>(context: HonuaApplicationContext<T> | undefined): string {
  if (!context) return "";
  const presentation = context.statusPresentation();
  const diagnostics = context.snapshot.diagnostics.filter(
    (diagnostic) => diagnostic.componentId === undefined || diagnostic.componentId === "honua-feature-table",
  );
  const diagnosticsHtml = diagnostics
    .map(
      (diagnostic) =>
        `<p class="status" role="${diagnostic.severity === "error" ? "alert" : "status"}" data-application-diagnostic="${escapeAttribute(diagnostic.code)}">${escapeHtml(diagnostic.message)}</p>`,
    )
    .join("");
  return `<div data-application-presentation>
    <p class="status" data-application-status role="${presentation.role}" aria-live="${presentation.ariaLive}" aria-busy="${String(presentation.busy)}">${escapeHtml(presentation.label)}</p>
    ${diagnosticsHtml}
  </div>`;
}

/** Keep the column controls open across a re-render, with focus back on the toggled column. */
export function reopenColumnControls(root: ShadowRoot | null, activeColumn: string | undefined): void {
  const details = root?.querySelector<HTMLDetailsElement>("[data-column-controls]");
  if (!details) return;
  details.open = true;
  if (activeColumn === undefined) return;
  const inputs = [...details.querySelectorAll<HTMLInputElement>("[data-column-field]")];
  inputs.find((input) => input.dataset.columnField === activeColumn)?.focus();
}

interface FocusCoords {
  readonly row: number;
  readonly cell: number;
}

function nextFocusCoords(move: HonuaFeatureTableFocusMove, current: FocusCoords, limits: FocusCoords): FocusCoords {
  switch (move) {
    case "up":
      return { row: current.row - 1, cell: current.cell };
    case "down":
      return { row: current.row + 1, cell: current.cell };
    case "left":
      return { row: current.row, cell: current.cell - 1 };
    case "right":
      return { row: current.row, cell: current.cell + 1 };
    case "row-start":
      return { row: current.row, cell: 0 };
    case "row-end":
      return { row: current.row, cell: limits.cell };
    case "page-up":
      return { row: 0, cell: current.cell };
    case "page-down":
      return { row: limits.row, cell: current.cell };
    case "grid-start":
      return { row: 0, cell: 0 };
    case "grid-end":
      return { row: limits.row, cell: limits.cell };
  }
}

function clampIndex(value: number, max: number): number {
  return Math.max(0, Math.min(value, max));
}

/** Controller lane: move focus within the rendered rows only — no paging. */
export function moveDomGridFocus(options: DomFocusMoveOptions): void {
  const { root, row, cell, move } = options;
  if (!root || !row) return;
  const rows = [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
  const cells = [...row.querySelectorAll<HTMLTableCellElement>('[role="gridcell"]')];
  const next = nextFocusCoords(
    move,
    { row: rows.indexOf(row), cell: cells.indexOf(cell) },
    { row: rows.length - 1, cell: cells.length - 1 },
  );
  const targetRow = rows[clampIndex(next.row, rows.length - 1)];
  const targetCell =
    targetRow?.querySelectorAll<HTMLTableCellElement>('[role="gridcell"]')[clampIndex(next.cell, cells.length - 1)];
  targetCell?.focus();
}
