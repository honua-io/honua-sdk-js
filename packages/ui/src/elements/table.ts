import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr, SourceField } from "@honua/sdk";
import { fieldsOnServer, inferFields, searchFilter, typedNumber } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import { isTruthyAttr } from "../cartography.js";
import { getFeatureId } from "../context.js";
import {
  btnHtml,
  formatCellValue,
  formatLabel,
  metaHtml,
  panelHtml,
  parseCsvList,
  renderPartialPill,
} from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type VirtualTableModule = typeof import("./table-virtual.js");
let vtMod: VirtualTableModule | null = null;
let vtLoad: Promise<VirtualTableModule> | null = null;

type ShellDom = readonly [
  meta: HTMLDivElement | null,
  host: HTMLDivElement | null,
  col: HTMLSelectElement | undefined,
  input: HTMLInputElement | undefined,
  clr: HTMLButtonElement | undefined,
];

type RenderArgs = readonly [
  snapshot: ExplorationSnapshot,
  active: readonly QueryFeature[],
  cols: readonly string[],
  numeric: ReadonlyMap<string, SourceField>,
  pageSize: number,
  flags: number,
  scopeBadge: string,
  /** Whether the page asks for pages of this size, and not for one table that scrolls. */
  isPaged: boolean,
];

const COMPARISONS = { "=": "eq", "<": "lt", "<=": "lte", ">": "gt", ">=": "gte" } as const;

function buildTableFilterExpr(query: string, column: string, fields: readonly SourceField[]): FilterExpr | null {
  const [, sign = "", text = ""] = /^([<>]=?|=)\s*(-?\d.*)$/.exec(query.trim()) ?? [];
  const isNumber = fields.some(({ name, type }) => name === column && type === "number");
  const value = isNumber ? typedNumber(text) : text;
  if (!column || !sign || value === null) return searchFilter(query, fields);
  return filter[COMPARISONS[sign as keyof typeof COMPARISONS]](column, value);
}

function ownCell(props: Record<string, unknown> | null | undefined, field: string): unknown {
  return props && Object.hasOwn(props, field) ? props[field] : undefined;
}

function sortRows(rows: readonly QueryFeature[], field: string | null, dir: "asc" | "desc"): readonly QueryFeature[] {
  if (!field) return rows;
  const m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = ownCell(a.properties, field);
    const bv = ownCell(b.properties, field);
    return av === bv
      ? 0
      : av == null
        ? 1
        : bv == null
          ? -1
          : (typeof av === "number" && typeof bv === "number" ? av - bv : `${av}`.localeCompare(`${bv}`)) * m;
  });
}

/**
 * `<honua-feature-table>` — Sortable, filterable, selectable tabular view synced with `ExplorationContext`.
 * Supports `follow-extent`, `filterable` and `zoom-on-select`. With `page-size` it shows that many rows at a time.
 * Without it, or with `virtual`, a long table scrolls and holds only the rows in sight (`row-height`).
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
    "virtual",
    "row-height",
    "label",
  ] as const;

  #sortField: string | null = null;
  #sortDir: "asc" | "desc" = "asc";
  #userSorted = false;
  #page = 0;
  #dom: ShellDom | null = null;
  #vtStop: (() => void) | null = null;
  /** The rows on the page, or null when the virtual table shows and handles them. */
  #pageRows: readonly QueryFeature[] | null = null;

  constructor() {
    super("table");
  }

  protected override onDisconnected(): void {
    this.#stopVirtual();
    this.#dom = null;
  }

  #stopVirtual(): void {
    this.#vtStop?.();
    this.#vtStop = null;
  }

  #rerender(): void {
    if (this.cx) this.render(this.cx.getSnapshot());
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "sort-by" || name === "sort-dir") this.#userSorted = false;
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  #readSort(): void {
    if (this.#userSorted) return;
    this.#sortField = this.ga("sort-by")?.trim() || null;
    this.#sortDir = this.ga("sort-dir")?.trim().toLowerCase() === "desc" ? "desc" : "asc";
  }

  /** Another widget can clear the filter, so the box empties with it. */
  #syncFilterBox(snapshot: ExplorationSnapshot): void {
    const [, , , box, clearButton] = this.#dom ?? [];
    if (box?.value && !snapshot.filterClauses["table-filter"]) box.value = "";
    if (clearButton) clearButton.hidden = !box?.value;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.#readSort();
    const label = this.ga("label") ?? "Features";
    const loadBody = this.loadBody(snapshot);
    if (loadBody) this.#stopVirtual();
    if (snapshot.loading) {
      this.#dom = null;
      this.innerHTML = panelHtml(escapeHtml(label), loadBody, "", "honua-chart-body");
      return;
    }
    const filterable = isTruthyAttr(this, "filterable") && this.canPublish("filters");
    const active = this.vis(snapshot);
    const [cols, numeric] = [this.#getCols(snapshot), this.#numFields(snapshot)];
    this.#ensureShell([label, cols, filterable, snapshot.capabilities.filter]);
    this.#syncFilterBox(snapshot);
    if (loadBody) {
      this.paint("", this.#dom![0]!);
      this.paint(loadBody, this.#dom![1]!);
      return;
    }
    const ps = Math.floor(this.gn("page-size") ?? 0);
    const isPaged = ps > 0 && !isTruthyAttr(this, "virtual");
    const args: RenderArgs = [
      snapshot,
      active,
      cols,
      numeric,
      ps > 0 ? ps : 25,
      this.#followedSlices(),
      `${this.scope(snapshot, active.length)}${this.cx?.aggregationProvider?.queryPage ? "" : renderPartialPill(snapshot.loadedRows)}`,
      isPaged,
    ];
    const isLong = isTruthyAttr(this, "virtual") || active.length > 200;
    if (this.cx?.aggregationProvider?.queryPage || (isLong && !isPaged)) {
      this.#renderVirtual(args);
    } else {
      this.#stopVirtual();
      this.#renderLocal(args);
    }
  }

  #followedSlices(): number {
    return +this.followsSlice("extent") | (+this.followsSlice("selection") << 1) | (+this.followsSlice("filters") << 2);
  }

  #renderVirtual(args: RenderArgs): void {
    this.#pageRows = null;
    if (vtMod) {
      this.#vtStop = vtMod.render([
        this,
        args,
        this.#sortField,
        this.#sortDir,
        this.actorId,
        (f: string) => this.#toggleSort(f),
        (f: QueryFeature) => this.#selectRow(f),
        getFeatureId,
      ]);
      return;
    }
    vtLoad ??= import("./table-virtual.js");
    void vtLoad.then((mod) => {
      vtMod = mod;
      if (this.isConnected) this.#rerender();
    });
  }

  #renderLocal(args: RenderArgs): void {
    const [snapshot, active, cols, numeric, pageSize, flags, scopeBadge] = args;
    const sortable = this.ga("sortable") !== "false";
    const rows = sortRows(active, this.#sortField, this.#sortDir);
    const pc = Math.max(1, Math.ceil(rows.length / pageSize));
    if (this.#page >= pc) this.#page = pc - 1;
    const start = this.#page * pageSize;
    const vis = rows.slice(start, start + pageSize);
    const hint = flags & 1 && snapshot.extent ? " in view" : "";
    const [metaEl, hostEl] = this.#dom ?? [];
    if (metaEl) {
      const p = this.#page;
      const pb = (d: number, t: string) =>
        btnHtml("honua-btn-sm", `data-page="${d}"${(d < 0 ? !p : p >= pc - 1) ? " disabled" : ""}`, t);
      const info = metaHtml(`${pc > 1 ? `${p + 1} / ${pc} · ${rows.length}` : `${rows.length} rows`}${hint}`);
      this.paint(`${scopeBadge}${pc > 1 ? `${pb(-1, "Prev")}${info}${pb(1, "Next")}` : info}`, metaEl);
      this.on<HTMLButtonElement>("[data-page]", (btn) => {
        const next = this.#page + Number(btn.dataset.page);
        if (next >= 0 && next < pc) {
          this.#page = next;
          this.#rerender();
        }
      });
    }
    if (!hostEl) return;
    const head = cols
      .map((c) => {
        const a = this.#sortField === c ? (this.#sortDir === "asc" ? " ↑" : " ↓") : "";
        const lbl = escapeHtml(formatLabel(c));
        return `<th class="${numeric.has(c) ? "is-num" : ""}">${sortable ? `<button type="button" data-sort="${escapeHtml(c)}">${lbl}${a}</button>` : lbl}</th>`;
      })
      .join("");
    const selId = flags & 2 ? snapshot.selectedFeatureId : null;
    const body = vis.length
      ? vis.map((feat) => this.#rowHtml(feat, [selId, cols, numeric])).join("")
      : `<tr><td colspan="${cols.length || 1}" class="honua-empty">No matching features${hint}.</td></tr>`;
    this.paint(`<table class="honua-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`, hostEl);
    this.#pageRows = vis;
    this.#bindLocalEvents();
  }

  #bindLocalEvents(): void {
    this.on("[data-sort]", (b) => this.#pageRows && this.#toggleSort(b.dataset.sort!));
    this.on<HTMLTableRowElement>("[data-row-id]", (tr) => {
      const f = this.#pageRows?.[tr.sectionRowIndex];
      if (f) this.#selectRow(f);
    });
    this.on<HTMLTableRowElement>(
      "[data-row-id]",
      (tr, ev) => {
        const k = (ev as KeyboardEvent).key;
        if (this.#pageRows && (k === "Enter" || k === " ")) {
          ev.preventDefault();
          tr.click();
        }
      },
      "keydown",
    );
  }

  #rowHtml(
    feat: QueryFeature,
    meta: readonly [string | null, readonly string[], ReadonlyMap<string, SourceField>],
  ): string {
    const [selId, cols, numeric] = meta;
    const fid = getFeatureId(feat);
    const cells = cols
      .map((col) => {
        const val = ownCell(feat.properties, col);
        return `<td class="${numeric.has(col) || typeof val === "number" ? "is-num" : ""}">${escapeHtml(formatCellValue(val, numeric.get(col)))}</td>`;
      })
      .join("");
    return `<tr data-row-id="${escapeHtml(fid)}" class="${selId === fid ? "is-selected" : ""}" tabindex="0">${cells}</tr>`;
  }

  #toggleSort(field: string): void {
    this.#sortDir = this.#sortField === field && this.#sortDir === "asc" ? "desc" : "asc";
    this.#sortField = field;
    this.#userSorted = true;
    this.#page = 0;
    this.#rerender();
  }

  #selectRow(feature: QueryFeature): void {
    if (!this.cx) return;
    if (this.canPublish("selection")) this.cx.selectFeature(feature, { ...this.ao, openDrawer: true });
    if (isTruthyAttr(this, "zoom-on-select") && this.canPublish("camera")) this.cx.flyToFeature(feature, this.ao);
  }

  #numFields(snapshot: ExplorationSnapshot): Map<string, SourceField> {
    return new Map(snapshot.fields.filter((f) => f.type === "number").map((f) => [f.name, f]));
  }

  #getCols(snap: ExplorationSnapshot): string[] {
    const a = parseCsvList(this.ga("fields"));
    return a.length
      ? a
      : snap.fields.length
        ? snap.fields.slice(0, 6).map((f) => f.name)
        : Object.keys(snap.allFeatures[0]?.properties ?? {}).slice(0, 6);
  }

  #ensureShell(cfg: readonly [label: string, cols: readonly string[], filterable: boolean, canFilter: boolean]): void {
    const [label, cols, filterable, canFilter] = cfg;
    const q = <T extends Element>(s: string) => this.querySelector<T>(s);
    if (!this.#dom || Boolean(this.#dom[3]) !== filterable) {
      this.innerHTML = panelHtml(
        escapeHtml(label),
        `${filterable ? `<div class="honua-table-filterbar"><select class="honua-select" aria-label="Filter column"></select><input type="search" class="honua-input" data-table-filter-input placeholder="Filter rows…" aria-label="Filter rows" />${btnHtml("honua-btn-ghost honua-btn-sm", "hidden", "Clear")}</div>` : ""}<div class="honua-table-wrap"></div>`,
        `<div class="honua-panel-actions"></div>`,
      );
      const fb = q(".honua-table-filterbar")?.children;
      this.#dom = [
        q(".honua-panel-actions"),
        q(".honua-table-wrap"),
        fb?.[0] as HTMLSelectElement | undefined,
        fb?.[1] as HTMLInputElement | undefined,
        fb?.[2] as HTMLButtonElement | undefined,
      ];
      if (filterable) this.#bindFilterBar();
    }
    const titleEl = q(".honua-panel-title");
    if (titleEl) titleEl.textContent = label;
    const [, , colEl, inEl] = this.#dom;
    if (colEl && inEl) {
      this.paint(
        ["", ...cols]
          .map((c) => `<option value="${escapeHtml(c)}">${c ? escapeHtml(formatLabel(c)) : "All columns"}</option>`)
          .join(""),
        colEl,
      );
      colEl.disabled = inEl.disabled = !canFilter;
    }
  }

  #bindFilterBar(): void {
    const [, , colEl, inEl, clrEl] = this.#dom ?? [];
    if (!colEl || !inEl) return;
    const apply = () => {
      if (!this.cx) return;
      const snap = this.cx.getSnapshot();
      const col = colEl.value;
      const val = inEl.value;
      this.#page = 0;
      const cols = col ? [col] : this.#getCols(snap);
      const isListed = cols.every((name) => snap.fields.some((field) => field.name === name));
      const known = isListed ? snap.fields : [...snap.fields, ...inferFields(snap.allFeatures)];
      const fields = cols.map(
        (name) => known.find((field) => field.name === name) ?? { name, type: "unknown" as const },
      );
      const expr = buildTableFilterExpr(val, col, this.cx.readsStatistics ? fieldsOnServer(fields) : fields);
      this.cx.setFilter("table-filter", expr, {
        ...this.ao,
        label: expr ? `${col ? formatLabel(col) : "Table"}: ${val.trim()}` : undefined,
      });
    };
    inEl.oninput = colEl.onchange = apply;
    if (clrEl) {
      clrEl.onclick = () => {
        inEl.value = "";
        apply();
      };
    }
  }
}
