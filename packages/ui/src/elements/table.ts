import { escapeHtml } from "@honua/sdk";
import { getFeatureId } from "../context.js";
import { formatCellValue, formatLabel, parseCsvList } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HonuaBaseElement } from "./base.js";

/**
 * `<honua-feature-table>` — Sortable, selectable tabular view synced with `ExplorationContext`.
 */
export class HonuaFeatureTableElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "fields",
    "sortable",
    "page-size",
    "label",
    "for",
    "exploration",
    "map",
  ] as const;

  private sortField: string | null = null;
  private sortDir: "asc" | "desc" = "asc";
  private page = 0;

  constructor() {
    super("table");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const label = this.getAttribute("label") ?? "Features";
    const sortable = this.getAttribute("sortable") !== "false";
    const pageSizeAttr = Number(this.getAttribute("page-size"));
    const pageSize = Number.isFinite(pageSizeAttr) && pageSizeAttr > 0 ? Math.floor(pageSizeAttr) : 25;

    if (snapshot.loading) {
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

    const attrFields = parseCsvList(this.getAttribute("fields"));
    const columns =
      attrFields.length > 0
        ? attrFields
        : snapshot.fields.length > 0
          ? snapshot.fields.slice(0, 6).map((f) => f.name)
          : snapshot.features[0]?.properties
            ? Object.keys(snapshot.features[0].properties).slice(0, 6)
            : [];

    const numericFields = new Set(snapshot.fields.filter((f) => f.type === "number").map((f) => f.name));

    const rows = [...snapshot.features];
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
        ? `<tr><td colspan="${Math.max(1, columns.length)}" class="honua-empty">No features match the active filters.</td></tr>`
        : visibleRows
            .map((feature, idx) => {
              const fid = getFeatureId(feature, start + idx);
              const selected = snapshot.selectedFeatureId === fid;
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

    const pagerHtml =
      pageCount > 1
        ? `
          <div style="display:flex;align-items:center;gap:6px">
            <button type="button" class="honua-btn" data-page="prev" ${this.page === 0 ? "disabled" : ""} style="height:24px;padding:0 8px">Prev</button>
            <span class="honua-panel-meta">${this.page + 1} / ${pageCount}</span>
            <button type="button" class="honua-btn" data-page="next" ${this.page >= pageCount - 1 ? "disabled" : ""} style="height:24px;padding:0 8px">Next</button>
          </div>
        `
        : `<span class="honua-panel-meta">${rows.length} rows</span>`;

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header">
          <h3 class="honua-panel-title">${escapeHtml(label)}</h3>
          ${pagerHtml}
        </div>
        <div class="honua-table-wrap">
          <table class="honua-table">
            <thead><tr>${headerCells}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>
        </div>
      </section>
    `;

    if (sortable) {
      this.querySelectorAll<HTMLButtonElement>("th button[data-sort]").forEach((btn) => {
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

    this.querySelector("[data-page='prev']")?.addEventListener("click", () => {
      if (this.page > 0) {
        this.page -= 1;
        if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
      }
    });
    this.querySelector("[data-page='next']")?.addEventListener("click", () => {
      if (this.page < pageCount - 1) {
        this.page += 1;
        if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
      }
    });

    this.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-id]").forEach((tr) => {
      const selectRow = () => {
        const fid = tr.dataset.rowId;
        if (!fid || !this.explorationContext) return;
        const feature = visibleRows.find((f, idx) => getFeatureId(f, start + idx) === fid);
        if (feature) {
          this.explorationContext.selectFeature(feature, { actorId: this.actorId, openDrawer: true });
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
