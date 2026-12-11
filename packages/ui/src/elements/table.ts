import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { isTruthyAttr } from "../carto.js";
import { getFeatureId } from "../context.js";
import { formatCellValue, formatLabel, parseCsvList } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

function buildTableFilterExpr(
  query: string,
  column: string,
  columns: readonly string[],
  numericFields: ReadonlySet<string>,
): FilterExpr | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  if (column && column !== "__all__") {
    const cmp = trimmed.match(/^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/);
    if (cmp) {
      const op = cmp[1];
      const num = Number(cmp[2]);
      if (op === ">=") return filter.gte(column, num);
      if (op === "<=") return filter.lte(column, num);
      if (op === ">") return filter.gt(column, num);
      if (op === "<") return filter.lt(column, num);
      return filter.eq(column, num);
    }
    if (numericFields.has(column) && /^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      return filter.eq(column, Number(trimmed));
    }
    return filter.like(column, `%${trimmed}%`);
  }

  if (columns.length === 0) return null;
  const clauses = columns.map((col) => filter.like(col, `%${trimmed}%`));
  return clauses.length === 1 ? clauses[0] : filter.or(...clauses);
}

/**
 * `<honua-feature-table>` — Sortable, filterable, selectable tabular view synced with `ExplorationContext`.
 * Supports `follow-extent` (viewport-coupled rows), `filterable` (publishes keyed `table-filter` clause),
 * and `zoom-on-select` (flies `<honua-map>` to selected feature via context camera state).
 */
export class HonuaFeatureTableElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "fields",
    "sortable",
    "filterable",
    "follow-extent",
    "zoom-on-select",
    ...HONUA_COUPLING_ATTRIBUTES,
    "page-size",
    "label",
    "for",
    "exploration",
    "map",
  ] as const;

  private sortField: string | null = null;
  private sortDir: "asc" | "desc" = "asc";
  private page = 0;
  private filterColumn = "__all__";
  private filterValue = "";
  private filterShellBuilt = false;
  private filterColEl: HTMLSelectElement | null = null;
  private filterInputEl: HTMLInputElement | null = null;
  private filterClearEl: HTMLButtonElement | null = null;
  private headerMetaEl: HTMLDivElement | null = null;
  private tableHostEl: HTMLDivElement | null = null;
  private lastColumnsKey = "";

  constructor() {
    super("table");
  }

  private get filterOwnerId(): string {
    return "table-filter";
  }

  protected override onDisconnected(): void {
    this.filterShellBuilt = false;
    this.filterColEl = null;
    this.filterInputEl = null;
    this.filterClearEl = null;
    this.headerMetaEl = null;
    this.tableHostEl = null;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const label = this.getAttribute("label") ?? "Features";
    const sortable = this.getAttribute("sortable") !== "false";
    const filterable = isTruthyAttr(this, "filterable") && this.canPublish("filters");
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const followSelection = this.followsSlice("selection");
    const zoomOnSelect = isTruthyAttr(this, "zoom-on-select") && this.canPublish("camera");
    const pageSizeAttr = Number(this.getAttribute("page-size"));
    const pageSize = Number.isFinite(pageSizeAttr) && pageSizeAttr > 0 ? Math.floor(pageSizeAttr) : 25;

    if (snapshot.loading) {
      this.filterShellBuilt = false;
      this.innerHTML = `
        <section class="honua-panel" aria-busy="true">
          <div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3></div>
          <div style="padding:12px 14px;display:flex;flex-direction:column;gap:8px">
            <div class="honua-skeleton" style="height:24px"></div>
            <div class="honua-skeleton" style="height:24px"></div>
            <div class="honua-skeleton" style="height:24px"></div>
          </div>
        </section>
      `;
      return;
    }

    const activeFeatures =
      this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;

    const attrFields = parseCsvList(this.getAttribute("fields"));
    const columns =
      attrFields.length > 0
        ? attrFields
        : snapshot.fields.length > 0
          ? snapshot.fields.slice(0, 6).map((f) => f.name)
          : snapshot.allFeatures[0]?.properties
            ? Object.keys(snapshot.allFeatures[0].properties).slice(0, 6)
            : [];

    const numericFields = new Set(snapshot.fields.filter((f) => f.type === "number").map((f) => f.name));

    // Sync local filter input if external Reset All cleared `table-filter`
    if (filterable && !snapshot.filterClauses[this.filterOwnerId] && this.filterValue) {
      this.filterValue = "";
      if (this.filterInputEl) this.filterInputEl.value = "";
    }

    this.ensureShell(label, filterable, columns, numericFields, snapshot.capabilities.filter);

    if (this.filterClearEl) {
      this.filterClearEl.hidden = this.filterValue.length === 0;
    }

    const rows = [...activeFeatures];
    if (this.sortField) {
      const field = this.sortField;
      const mult = this.sortDir === "asc" ? 1 : -1;
      rows.sort((a, b) => {
        const av = (a.properties as Record<string, unknown> | null)?.[field];
        const bv = (b.properties as Record<string, unknown> | null)?.[field];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        if (typeof av === "number" && typeof bv === "number") return (av - bv) * mult;
        return String(av).localeCompare(String(bv)) * mult;
      });
    }

    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    if (this.page >= pageCount) this.page = pageCount - 1;
    const start = this.page * pageSize;
    const visibleRows = rows.slice(start, start + pageSize);

    const headerCells = columns
      .map((col) => {
        const isNum = numericFields.has(col);
        const arrow = this.sortField === col ? (this.sortDir === "asc" ? " ↑" : " ↓") : "";
        const content = sortable
          ? `<button type="button" data-sort="${escapeHtml(col)}">${escapeHtml(formatLabel(col))}${arrow}</button>`
          : escapeHtml(formatLabel(col));
        return `<th class="${isNum ? "is-num" : ""}">${content}</th>`;
      })
      .join("");

    const bodyHtml =
      visibleRows.length === 0
        ? `<tr><td colspan="${Math.max(1, columns.length)}" class="honua-empty">No features match the active filters${followExtent && snapshot.extent ? " in the current view" : ""}.</td></tr>`
        : visibleRows
            .map((feature, idx) => {
              const fid = getFeatureId(feature, start + idx);
              const selected = followSelection && snapshot.selectedFeatureId === fid;
              const props = (feature.properties ?? {}) as Record<string, unknown>;
              const cells = columns
                .map((col) => {
                  const val = props[col];
                  const isNum = numericFields.has(col) || typeof val === "number";
                  if (col === "status" && (val === "Alert" || val === "Active")) {
                    const cls = val === "Alert" ? "honua-status-alert" : "honua-status-active";
                    return `<td><span class="honua-status-pill ${cls}">${escapeHtml(val)}</span></td>`;
                  }
                  return `<td class="${isNum ? "is-num" : ""}">${escapeHtml(formatCellValue(val, col))}</td>`;
                })
                .join("");
              return `<tr data-row-id="${escapeHtml(fid)}" class="${selected ? "is-selected" : ""}" tabindex="0">${cells}</tr>`;
            })
            .join("");

    if (this.headerMetaEl) {
      const extentActive = followExtent && snapshot.extent !== null;
      const totalCount = snapshot.allFeatures.length;
      const scopeBadge = extentActive
        ? `<span class="honua-scope-pill" data-scope-badge="in-view">${rows.length !== totalCount ? `${rows.length} of ${totalCount} in view` : "In view"}</span>`
        : "";
      const scopeHint = extentActive ? " in view" : "";
      this.headerMetaEl.innerHTML =
        pageCount > 1
          ? `
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              ${scopeBadge}
              <button type="button" class="honua-btn" data-page="prev" ${this.page === 0 ? "disabled" : ""} style="height:24px;padding:0 8px">Prev</button>
              <span class="honua-panel-meta">${this.page + 1} / ${pageCount} · ${rows.length}${scopeHint}</span>
              <button type="button" class="honua-btn" data-page="next" ${this.page >= pageCount - 1 ? "disabled" : ""} style="height:24px;padding:0 8px">Next</button>
            </div>
          `
          : `<div style="display:flex;align-items:center;gap:6px">${scopeBadge}<span class="honua-panel-meta">${rows.length} rows${scopeHint}</span></div>`;

      this.headerMetaEl.querySelector("[data-page='prev']")?.addEventListener("click", () => {
        if (this.page > 0) {
          this.page -= 1;
          if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
        }
      });
      this.headerMetaEl.querySelector("[data-page='next']")?.addEventListener("click", () => {
        if (this.page < pageCount - 1) {
          this.page += 1;
          if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
        }
      });
    }

    if (this.tableHostEl) {
      this.tableHostEl.innerHTML = `
        <table class="honua-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      `;

      if (sortable) {
        this.tableHostEl.querySelectorAll<HTMLButtonElement>("th button[data-sort]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const field = btn.dataset.sort ?? null;
            if (!field) return;
            if (this.sortField === field) {
              this.sortDir = this.sortDir === "asc" ? "desc" : "asc";
            } else {
              this.sortField = field;
              this.sortDir = "asc";
            }
            if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
          });
        });
      }

      this.tableHostEl.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-id]").forEach((tr) => {
        const selectRow = () => {
          const fid = tr.dataset.rowId;
          if (!fid || !this.explorationContext) return;
          const feature = visibleRows.find((f, idx) => getFeatureId(f, start + idx) === fid);
          if (feature) {
            if (this.canPublish("selection")) {
              this.explorationContext.selectFeature(feature, { actorId: this.actorId, openDrawer: true });
            }
            if (zoomOnSelect) {
              this.explorationContext.flyToFeature(feature, { actorId: this.actorId });
            }
          }
        };
        tr.addEventListener("click", selectRow);
        tr.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            selectRow();
          }
        });
      });
    }
  }

  private ensureShell(
    label: string,
    filterable: boolean,
    columns: readonly string[],
    numericFields: ReadonlySet<string>,
    canFilter: boolean,
  ): void {
    const hasFilterBar = Boolean(this.filterInputEl);
    if (!this.filterShellBuilt || hasFilterBar !== filterable) {
      this.innerHTML = `
        <section class="honua-panel">
          <div class="honua-panel-header">
            <h3 class="honua-panel-title">${escapeHtml(label)}</h3>
            <div data-table-meta></div>
          </div>
          ${
            filterable
              ? `
                <div class="honua-table-filterbar">
                  <select class="honua-select" data-table-filter-col aria-label="Filter column"></select>
                  <input type="search" class="honua-input" data-table-filter-input placeholder="Filter rows (syncs map & charts)…" aria-label="Filter table rows" />
                  <button type="button" class="honua-btn honua-btn-ghost" data-table-filter-clear hidden style="height:26px;padding:0 8px;font-size:11px">Clear</button>
                </div>
              `
              : ""
          }
          <div class="honua-table-wrap" data-table-host></div>
        </section>
      `;

      this.headerMetaEl = this.querySelector("[data-table-meta]");
      this.tableHostEl = this.querySelector("[data-table-host]");
      this.filterColEl = this.querySelector("[data-table-filter-col]");
      this.filterInputEl = this.querySelector("[data-table-filter-input]");
      this.filterClearEl = this.querySelector("[data-table-filter-clear]");
      this.lastColumnsKey = "";
      this.filterShellBuilt = true;

      if (filterable && this.filterColEl && this.filterInputEl) {
        const applyFilter = () => {
          if (!this.explorationContext) return;
          const snap = this.explorationContext.getSnapshot();
          const currentCols = parseCsvList(this.getAttribute("fields"));
          const activeCols =
            currentCols.length > 0
              ? currentCols
              : snap.fields.length > 0
                ? snap.fields.slice(0, 6).map((f) => f.name)
                : [];
          const nums = new Set(snap.fields.filter((f) => f.type === "number").map((f) => f.name));
          this.filterColumn = this.filterColEl?.value ?? "__all__";
          this.filterValue = this.filterInputEl?.value ?? "";
          this.page = 0;

          const expr = buildTableFilterExpr(this.filterValue, this.filterColumn, activeCols, nums);
          const colLabel = this.filterColumn === "__all__" ? "Table" : formatLabel(this.filterColumn);
          this.explorationContext.setFilter(this.filterOwnerId, expr, {
            actorId: this.actorId,
            label: expr ? `${colLabel}: ${this.filterValue.trim()}` : undefined,
          });
        };

        this.filterInputEl.addEventListener("input", applyFilter);
        this.filterColEl.addEventListener("change", applyFilter);
        this.filterClearEl?.addEventListener("click", () => {
          if (this.filterInputEl) this.filterInputEl.value = "";
          this.filterValue = "";
          this.explorationContext?.setFilter(this.filterOwnerId, null, { actorId: this.actorId });
        });
      }
    }

    const titleEl = this.querySelector(".honua-panel-title");
    if (titleEl && titleEl.textContent !== label) {
      titleEl.textContent = label;
    }

    if (filterable && this.filterColEl && this.filterInputEl) {
      const colsKey = columns.join(",");
      if (colsKey !== this.lastColumnsKey) {
        this.lastColumnsKey = colsKey;
        const prev = this.filterColumn;
        this.filterColEl.innerHTML = [
          `<option value="__all__">All columns</option>`,
          ...columns.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(formatLabel(c))}</option>`),
        ].join("");
        this.filterColEl.value = columns.includes(prev) ? prev : "__all__";
        this.filterColumn = this.filterColEl.value;
      }
      this.filterColEl.disabled = !canFilter;
      this.filterInputEl.disabled = !canFilter;
    }
    void numericFields;
  }
}
