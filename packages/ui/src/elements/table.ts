import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { isTruthyAttr, parseDeclarativeFilter } from "../carto.js";
import { getFeatureId } from "../context.js";
import { btnHtml, formatCellValue, formatLabel, panelHtml, parseCsvList, renderScopePill } from "../format.js";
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
    this.colEl = this.inEl = this.clrEl = this.metaEl = this.hostEl = null;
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
      const sb = this.ga("sort-by")?.trim() || null;
      if (sb && this.sortField === null) this.sortField = sb;
      const sd = this.ga("sort-dir")?.trim().toLowerCase();
      if (sd === "desc" || sd === "asc") this.sortDir = sd;
    }
    const label = this.ga("label") ?? "Features";
    const sortable = this.ga("sortable") !== "false";
    const filterable = isTruthyAttr(this, "filterable") && this.canPublish("filters");
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const followSelection = this.followsSlice("selection");
    const zoomOnSelect = isTruthyAttr(this, "zoom-on-select") && this.canPublish("camera");
    const ps = this.gn("page-size");
    const pageSize = ps && ps > 0 ? Math.floor(ps) : 25;

    if (snapshot.loading) {
      this.shellOk = false;
      this.innerHTML = panelHtml(
        escapeHtml(label),
        `<div style="padding:12px 14px;display:flex;flex-direction:column;gap:8px">${`<div class="honua-skeleton" style="height:24px"></div>`.repeat(3)}</div>`,
      );
      return;
    }

    const activeFeatures = this.cx?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;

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
      const f = this.sortField;
      const m = this.sortDir === "asc" ? 1 : -1;
      rows.sort((a, b) => {
        const [av, bv] = [
          (a.properties as Record<string, unknown> | null)?.[f],
          (b.properties as Record<string, unknown> | null)?.[f],
        ];
        if (av === bv) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv))) * m;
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
        ? `<tr><td colspan="${Math.max(1, columns.length)}" class="honua-empty">No matching features${followExtent && snapshot.extent ? " in view" : ""}.</td></tr>`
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
          ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${scopeBadge}${btnHtml("honua-btn-sm", `data-page="-1" ${this.page === 0 ? "disabled" : ""}`, "Prev")}<span class="honua-panel-meta">${this.page + 1} / ${pageCount} · ${rows.length}${scopeHint}</span>${btnHtml("honua-btn-sm", `data-page="1" ${this.page >= pageCount - 1 ? "disabled" : ""}`, "Next")}</div>`
          : `<div style="display:flex;align-items:center;gap:6px">${scopeBadge}<span class="honua-panel-meta">${rows.length} rows${scopeHint}</span></div>`;

      this.on<HTMLButtonElement>("[data-page]", (btn) => {
        const next = this.page + Number(btn.dataset.page);
        if (next >= 0 && next < pageCount) {
          this.page = next;
          if (this.cx) this.render(this.cx.getSnapshot());
        }
      });
    }

    if (this.hostEl) {
      this.hostEl.innerHTML = `<table class="honua-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
      if (sortable) {
        this.on<HTMLButtonElement>("th button[data-sort]", (btn) => {
          const field = btn.dataset.sort ?? null;
          if (!field) return;
          this.sortDir = this.sortField === field && this.sortDir === "asc" ? "desc" : "asc";
          this.sortField = field;
          this.userSorted = true;
          if (this.cx) this.render(this.cx.getSnapshot());
        });
      }
      this.on<HTMLTableRowElement>("tbody tr[data-row-id]", (tr) => {
        const fid = tr.dataset.rowId;
        const feature = fid && this.cx ? visibleRows.find((f, idx) => getFeatureId(f, start + idx) === fid) : undefined;
        if (!feature || !this.cx) return;
        if (this.canPublish("selection")) this.cx.selectFeature(feature, { ...this.ao, openDrawer: true });
        if (zoomOnSelect) this.cx.flyToFeature(feature, this.ao);
      });
      this.on<HTMLTableRowElement>(
        "tbody tr[data-row-id]",
        (tr, ev) => {
          if ((ev as KeyboardEvent).key === "Enter" || (ev as KeyboardEvent).key === " ") {
            ev.preventDefault();
            tr.click();
          }
        },
        "keydown",
      );
    }
  }

  private getCols(snapshot: ExplorationSnapshot): string[] {
    const attrFields = parseCsvList(this.ga("fields"));
    if (attrFields.length > 0) return attrFields;
    if (snapshot.fields.length > 0) return snapshot.fields.slice(0, 6).map((f) => f.name);
    return snapshot.allFeatures[0]?.properties ? Object.keys(snapshot.allFeatures[0].properties).slice(0, 6) : [];
  }

  private ensureShell(label: string, filterable: boolean, columns: readonly string[], canFilter: boolean): void {
    const hasFilterBar = Boolean(this.inEl);
    if (!this.shellOk || hasFilterBar !== filterable) {
      this.innerHTML = panelHtml(
        escapeHtml(label),
        `${filterable ? `<div class="honua-table-filterbar"><select class="honua-select" data-table-filter-col aria-label="Filter column"></select><input type="search" class="honua-input" data-table-filter-input placeholder="Filter rows…" aria-label="Filter table rows" />${btnHtml("honua-btn-ghost honua-btn-sm", "data-table-filter-clear hidden", "Clear")}</div>` : ""}<div class="honua-table-wrap" data-table-host></div>`,
        "<div data-table-meta></div>",
      );

      this.metaEl = this.querySelector("[data-table-meta]");
      this.hostEl = this.querySelector("[data-table-host]");
      this.colEl = this.querySelector("[data-table-filter-col]");
      this.inEl = this.querySelector("[data-table-filter-input]");
      this.clrEl = this.querySelector("[data-table-filter-clear]");
      this.colKey = "";
      this.shellOk = true;

      if (filterable && this.colEl && this.inEl) {
        const applyFilter = () => {
          if (!this.cx) return;
          const snap = this.cx.getSnapshot();
          const activeCols = this.getCols(snap);
          const nums = new Set(snap.fields.filter((f) => f.type === "number").map((f) => f.name));
          this.fCol = this.colEl?.value ?? "__all__";
          this.fVal = this.inEl?.value ?? "";
          this.page = 0;
          const expr = buildTableFilterExpr(this.fVal, this.fCol, activeCols, nums);
          const colLabel = this.fCol === "__all__" ? "Table" : formatLabel(this.fCol);
          this.cx.setFilter(this.fOwner, expr, {
            ...this.ao,
            label: expr ? `${colLabel}: ${this.fVal.trim()}` : undefined,
          });
        };
        this.inEl.addEventListener("input", applyFilter);
        this.colEl.addEventListener("change", applyFilter);
        this.clrEl?.addEventListener("click", () => {
          if (this.inEl) this.inEl.value = "";
          this.fVal = "";
          this.cx?.setFilter(this.fOwner, null, this.ao);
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
