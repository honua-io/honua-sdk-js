import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { isTruthyAttr, parseDeclarativeFilter } from "../carto.js";
import { getFeatureId } from "../context.js";
import { formatCellValue, formatLabel, parseCsvList, renderScopePill } from "../format.js";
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
    if (/^(>=|<=|>|<|=)\s*-?\d/.test(trimmed)) return parseDeclarativeFilter(`${column}${trimmed}`);
    if (numericFields.has(column) && /^-?\d+(?:\.\d+)?$/.test(trimmed)) return filter.eq(column, Number(trimmed));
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
    "fields",
    "sortable",
    "sort-by",
    "sort-dir",
    "filterable",
    "follow-extent",
    "zoom-on-select",
    ...HONUA_COUPLING_ATTRIBUTES,
    "page-size",
    "label",
  ] as const;

  private sortField: string | null = null;
  private sortDir: "asc" | "desc" = "asc";
  private userSorted = false;
  private page = 0;
  private fCol = "__all__";
  private fVal = "";
  private shellOk = false;
  private colEl: HTMLSelectElement | null = null;
  private inEl: HTMLInputElement | null = null;
  private clrEl: HTMLButtonElement | null = null;
  private metaEl: HTMLDivElement | null = null;
  private hostEl: HTMLDivElement | null = null;
  private colKey = "";

  constructor() {
    super("table");
  }

  private get fOwner(): string {
    return "table-filter";
  }

  protected override onDisconnected(): void {
    this.shellOk = false;
    this.colEl = null;
    this.inEl = null;
    this.clrEl = null;
    this.metaEl = null;
    this.hostEl = null;
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "sort-by") {
      this.sortField = newValue?.trim() || null;
      this.userSorted = false;
    } else if (name === "sort-dir") {
      this.sortDir = newValue?.trim().toLowerCase() === "desc" ? "desc" : "asc";
      this.userSorted = false;
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    if (!this.userSorted) {
      const sortByAttr = this.getAttribute("sort-by")?.trim() || null;
      if (sortByAttr && this.sortField === null) {
        this.sortField = sortByAttr;
      }
      const sortDirAttr = this.getAttribute("sort-dir")?.trim().toLowerCase();
      if (sortDirAttr === "desc" || sortDirAttr === "asc") {
        this.sortDir = sortDirAttr;
      }
    }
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
      this.shellOk = false;
      this.innerHTML = `<section class="honua-panel" aria-busy="true"><div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3></div><div style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="honua-skeleton" style="height:24px"></div><div class="honua-skeleton" style="height:24px"></div><div class="honua-skeleton" style="height:24px"></div></div></section>`;
      return;
    }

    const activeFeatures =
      this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;

    const cols = this.getCols(snapshot);
    const numericFields = new Set(snapshot.fields.filter((f) => f.type === "number").map((f) => f.name));

    if (filterable && !snapshot.filterClauses[this.fOwner] && this.fVal) {
      this.fVal = "";
      if (this.inEl) this.inEl.value = "";
    }

    this.ensureShell(label, filterable, cols, snapshot.capabilities.filter);
    const columns = cols;

    if (this.clrEl) {
      this.clrEl.hidden = this.fVal.length === 0;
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

    if (this.metaEl) {
      const extentActive = followExtent && snapshot.extent !== null;
      const scopeBadge = renderScopePill(extentActive, rows.length, snapshot.allFeatures.length);
      const scopeHint = extentActive ? " in view" : "";
      this.metaEl.innerHTML =
        pageCount > 1
          ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${scopeBadge}<button type="button" class="honua-btn" data-page="prev" ${this.page === 0 ? "disabled" : ""} style="height:24px;padding:0 8px">Prev</button><span class="honua-panel-meta">${this.page + 1} / ${pageCount} · ${rows.length}${scopeHint}</span><button type="button" class="honua-btn" data-page="next" ${this.page >= pageCount - 1 ? "disabled" : ""} style="height:24px;padding:0 8px">Next</button></div>`
          : `<div style="display:flex;align-items:center;gap:6px">${scopeBadge}<span class="honua-panel-meta">${rows.length} rows${scopeHint}</span></div>`;

      this.metaEl.querySelector("[data-page='prev']")?.addEventListener("click", () => {
        if (this.page > 0) {
          this.page -= 1;
          if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
        }
      });
      this.metaEl.querySelector("[data-page='next']")?.addEventListener("click", () => {
        if (this.page < pageCount - 1) {
          this.page += 1;
          if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
        }
      });
    }

    if (this.hostEl) {
      this.hostEl.innerHTML = `<table class="honua-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyHtml}</tbody></table>`;

      if (sortable) {
        this.hostEl.querySelectorAll<HTMLButtonElement>("th button[data-sort]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const field = btn.dataset.sort ?? null;
            if (!field) return;
            if (this.sortField === field) {
              this.sortDir = this.sortDir === "asc" ? "desc" : "asc";
            } else {
              this.sortField = field;
              this.sortDir = "asc";
            }
            this.userSorted = true;
            if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
          });
        });
      }

      this.hostEl.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-id]").forEach((tr) => {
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

  private getCols(snapshot: ExplorationSnapshot): string[] {
    const attrFields = parseCsvList(this.getAttribute("fields"));
    if (attrFields.length > 0) return attrFields;
    if (snapshot.fields.length > 0) return snapshot.fields.slice(0, 6).map((f) => f.name);
    return snapshot.allFeatures[0]?.properties ? Object.keys(snapshot.allFeatures[0].properties).slice(0, 6) : [];
  }

  private ensureShell(label: string, filterable: boolean, columns: readonly string[], canFilter: boolean): void {
    const hasFilterBar = Boolean(this.inEl);
    if (!this.shellOk || hasFilterBar !== filterable) {
      this.innerHTML = `<section class="honua-panel"><div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3><div data-table-meta></div></div>${filterable ? `<div class="honua-table-filterbar"><select class="honua-select" data-table-filter-col aria-label="Filter column"></select><input type="search" class="honua-input" data-table-filter-input placeholder="Filter rows (syncs map & charts)…" aria-label="Filter table rows" /><button type="button" class="honua-btn honua-btn-ghost" data-table-filter-clear hidden style="height:26px;padding:0 8px;font-size:11px">Clear</button></div>` : ""}<div class="honua-table-wrap" data-table-host></div></section>`;

      this.metaEl = this.querySelector("[data-table-meta]");
      this.hostEl = this.querySelector("[data-table-host]");
      this.colEl = this.querySelector("[data-table-filter-col]");
      this.inEl = this.querySelector("[data-table-filter-input]");
      this.clrEl = this.querySelector("[data-table-filter-clear]");
      this.colKey = "";
      this.shellOk = true;

      if (filterable && this.colEl && this.inEl) {
        const applyFilter = () => {
          if (!this.explorationContext) return;
          const snap = this.explorationContext.getSnapshot();
          const activeCols = this.getCols(snap);
          const nums = new Set(snap.fields.filter((f) => f.type === "number").map((f) => f.name));
          this.fCol = this.colEl?.value ?? "__all__";
          this.fVal = this.inEl?.value ?? "";
          this.page = 0;
          const expr = buildTableFilterExpr(this.fVal, this.fCol, activeCols, nums);
          const colLabel = this.fCol === "__all__" ? "Table" : formatLabel(this.fCol);
          this.explorationContext.setFilter(this.fOwner, expr, {
            actorId: this.actorId,
            label: expr ? `${colLabel}: ${this.fVal.trim()}` : undefined,
          });
        };
        this.inEl.addEventListener("input", applyFilter);
        this.colEl.addEventListener("change", applyFilter);
        this.clrEl?.addEventListener("click", () => {
          if (this.inEl) this.inEl.value = "";
          this.fVal = "";
          this.explorationContext?.setFilter(this.fOwner, null, { actorId: this.actorId });
        });
      }
    }

    const titleEl = this.querySelector(".honua-panel-title");
    if (titleEl && titleEl.textContent !== label) titleEl.textContent = label;
    if (filterable && this.colEl && this.inEl) {
      const colsKey = columns.join(",");
      if (colsKey !== this.colKey) {
        this.colKey = colsKey;
        const prev = this.fCol;
        this.colEl.innerHTML = [
          `<option value="__all__">All columns</option>`,
          ...columns.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(formatLabel(c))}</option>`),
        ].join("");
        this.colEl.value = columns.includes(prev) ? prev : "__all__";
        this.fCol = this.colEl.value;
      }
      this.colEl.disabled = !canFilter;
      this.inEl.disabled = !canFilter;
    }
  }
}
