import { type SourceField, escapeHtml } from "@honua/sdk";
import { formatCellValue, formatLabel } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import type { ExplorationContext, TablePageResult, WidgetAggregationProvider } from "../context.js";
import { paintHtml } from "../paint.js";
import type { ExplorationSnapshot } from "../types.js";

const [OVERSCAN, DEFAULT_VP, DEFAULT_RH] = [5, 320, 34];

export type TableHostEl = HTMLElement & { readonly context: ExplorationContext | null };
type VArgs = readonly [
  ExplorationSnapshot,
  readonly QueryFeature[],
  readonly string[],
  ReadonlyMap<string, SourceField>,
  number,
  number,
  string,
  isPaged: boolean,
];
export type VirtualTableRuntime = readonly [
  TableHostEl,
  VArgs,
  string | null,
  "asc" | "desc",
  string,
  (f: string) => void,
  (f: QueryFeature) => void,
  (feature: QueryFeature, fallbackIndex?: number) => string,
];
type VWin = readonly [number, number, number, number, number, number];
type WPaint = readonly [readonly string[], readonly QueryFeature[], number, number, number, number];
type HostEnv = readonly [HTMLDivElement, HTMLDivElement | null, number, boolean, VirtualTableRuntime];

function resolveEnv(rt: VirtualTableRuntime): HostEnv | null {
  const el = rt[0];
  const hostEl = el.querySelector<HTMLDivElement>(".honua-table-wrap");
  if (!hostEl) return null;
  const rh = Number(el.getAttribute("row-height"));
  const rowH = Number.isFinite(rh) && rh >= 16 ? Math.floor(rh) : DEFAULT_RH;
  return [hostEl, el.querySelector(".honua-panel-actions"), rowH, el.getAttribute("sortable") !== "false", rt];
}

function ownCell(props: Record<string, unknown> | null | undefined, field: string): unknown {
  return props && Object.hasOwn(props, field) ? props[field] : undefined;
}

function sortLocal(
  features: readonly QueryFeature[],
  field: string | null,
  dir: "asc" | "desc",
): readonly QueryFeature[] {
  if (!field) return features;
  const m = dir === "asc" ? 1 : -1;
  return [...features].sort((a, b) => {
    const [av, bv] = [ownCell(a.properties, field), ownCell(b.properties, field)];
    if (av === bv) return 0;
    if (av == null || bv == null) return av == null ? 1 : -1;
    return (typeof av === "number" && typeof bv === "number" ? av - bv : `${av}`.localeCompare(`${bv}`)) * m;
  });
}

function computeWindow(total: number, scrollTop: number, metrics: readonly [number, number]): VWin {
  const [vh, rh] = metrics;
  const vc = Math.max(1, Math.ceil(vh / rh));
  if (total <= 0) return [0, 0, 0, vc, 0, 0];
  const vs = Math.min(Math.max(0, Math.floor(scrollTop / rh)), total - 1);
  const [s, e] = [Math.max(0, vs - OVERSCAN), Math.min(total, vs + vc + OVERSCAN)];
  return [s, e, vs, vc, s * rh, Math.max(0, total - e) * rh];
}

function renderRowHtml(row: readonly [QueryFeature, number, readonly string[]], env: HostEnv): string {
  const [feature, gi, cols] = row;
  const [snap, , , numeric, , flags] = env[4][1];
  const fid = env[4][7](feature, gi);
  const sel = (flags & 2) !== 0 && snap.selectedFeatureId === fid;
  const cells = cols
    .map((col) => {
      const val = ownCell(feature.properties, col);
      return `<td class="${numeric.has(col) || typeof val === "number" ? "is-num" : ""}">${escapeHtml(formatCellValue(val, numeric.get(col)))}</td>`;
    })
    .join("");
  return `<tr data-row-id="${escapeHtml(fid)}" data-row-index="${gi}" class="${sel ? "is-selected" : ""}" style="height:${env[2]}px" tabindex="0">${cells}</tr>`;
}

const spacerRow = (pos: "top" | "bottom", h: number, cols: number): string =>
  `<tr aria-hidden="true" data-virtual-spacer="${pos}" style="height:${h}px"><td colspan="${cols}" style="padding:0;border:0;height:${h}px"></td></tr>`;

/** The controls that every widget has stay next to the numbers of the table. */
const paintMetaHtml = (metaEl: Element, html: string): void =>
  paintHtml(metaEl, html, metaEl.querySelector(".honua-wc-bar"));

function formatRange(start: number, end: number, total: number): string {
  if (total <= 0) return "0 rows";
  const lo = Math.min(total, start + 1).toLocaleString("en-US");
  const hi = Math.min(total, Math.max(start + 1, end)).toLocaleString("en-US");
  return `${lo}–${hi} of ${total.toLocaleString("en-US")}`;
}

const lastPageOffset = (total: number, pageSize: number): number =>
  Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;

/** What a table shows in place of rows. */
const FAILED = {
  cls: "honua-error",
  text: "These rows could not be read.",
  meta: '<button type="button" class="honua-btn honua-btn-sm" data-retry>Try again</button>',
};
const LOADING = { cls: "honua-empty", text: "Loading…", meta: '<span class="honua-panel-meta">Loading…</span>' };

function scopeKeyOf(rt: VirtualTableRuntime): string {
  const [s, , , , , f] = rt[1];
  const fl = f & 4;
  return JSON.stringify([fl ? s.filterClauses : 0, fl ? s.searchText : "", f & 1 ? s.extent : 0, rt[2], rt[3]]);
}

class VirtualTableController {
  #hostEl: HTMLDivElement | null = null;
  #metaEl: HTMLDivElement | null = null;
  #dom: readonly [HTMLTableRowElement | null, HTMLTableSectionElement | null] | null = null;
  #headerKey = "";
  #rows: readonly (readonly [string, QueryFeature])[] = [];
  #env: HostEnv | null = null;
  #sorted: readonly [readonly QueryFeature[], string | null, "asc" | "desc", readonly QueryFeature[]] | null = null;
  #page: TablePageResult | null = null;
  #provider: WidgetAggregationProvider | null = null;
  #scopeKey = "";
  #explicitOffset: number | null = null;
  #rafId = 0;
  #dirty = false;

  readonly #onScroll = (): void => {
    if (this.#env?.[4][1][7]) return;
    this.#explicitOffset = null;
    if (this.#rafId) {
      this.#dirty = true;
      return;
    }
    this.#repaint();
    if (typeof requestAnimationFrame === "function") {
      this.#rafId = requestAnimationFrame(() => {
        this.#rafId = 0;
        if (this.#dirty) {
          this.#dirty = false;
          this.#repaint();
        }
      });
    }
  };

  readonly #onHostClick = (ev: Event): void => {
    const [env, target] = [this.#env, ev.target as Element | null];
    if (!env || !target) return;
    const sortBtn = target.closest<HTMLButtonElement>("th button[data-sort]");
    if (sortBtn?.dataset.sort) {
      env[4][5](sortBtn.dataset.sort);
      return;
    }
    const rowId = target.closest<HTMLTableRowElement>("tbody tr[data-row-id]")?.dataset.rowId;
    const match = rowId ? this.#rows.find(([id]) => id === rowId) : undefined;
    if (match) env[4][6](match[1]);
  };

  readonly #onHostKeydown = (ev: Event): void => {
    const k = (ev as KeyboardEvent).key;
    if (k !== "Enter" && k !== " ") return;
    const tr = (ev.target as Element | null)?.closest<HTMLTableRowElement>("tbody tr[data-row-id]");
    if (tr) {
      ev.preventDefault();
      tr.click();
    }
  };

  readonly #onMetaClick = (ev: Event): void => {
    const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>("button[data-vpage],button[data-retry]");
    const [env, page] = [this.#env, this.#page];
    if (btn?.dataset.retry !== undefined) env?.[4][0].context?.retryTablePage(env[4][4]);
    if (!btn?.dataset.vpage || !env || !page || !this.#hostEl) return;
    const [, , , , ps, , , isPaged] = env[4][1];
    const maxOff = isPaged ? lastPageOffset(page.totalCount, ps) : Math.max(0, page.totalCount - ps);
    const next = Math.max(0, Math.min(maxOff, page.offset + Number(btn.dataset.vpage) * ps));
    if (next === page.offset) return;
    this.#explicitOffset = next;
    this.#hostEl.scrollTop = isPaged ? 0 : next * env[2];
    this.#renderProvider(env);
  };

  render(env: HostEnv): void {
    this.#env = env;
    this.#bindContainers(env[0], env[1]);
    const { style } = env[0];
    style.maxHeight = env[4][1][7] ? "" : style.maxHeight || `${DEFAULT_VP}px`;
    this.#repaint();
  }

  #repaint(): void {
    const env = this.#env;
    if (!env) return;
    if (env[4][0].context?.aggregationProvider?.queryPage) {
      this.#renderProvider(env);
      return;
    }
    this.#page = this.#provider = null;
    this.#renderLocal(env);
  }

  dispose(): void {
    if (this.#rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.#rafId);
    this.#rafId = 0;
    this.#dirty = false;
    if (this.#hostEl) this.#hostListeners(this.#hostEl, "removeEventListener");
    this.#metaEl?.removeEventListener("click", this.#onMetaClick);
    this.#hostEl = this.#metaEl = this.#dom = this.#env = this.#sorted = this.#page = this.#provider = null;
    this.#rows = [];
    this.#headerKey = this.#scopeKey = "";
    this.#explicitOffset = null;
  }

  #hostListeners(el: HTMLDivElement, op: "addEventListener" | "removeEventListener"): void {
    el[op]("scroll", this.#onScroll, op === "addEventListener" ? { passive: true } : undefined);
    el[op]("click", this.#onHostClick);
    el[op]("keydown", this.#onHostKeydown);
  }

  #bindContainers(hostEl: HTMLDivElement, metaEl: HTMLDivElement | null): void {
    if (this.#hostEl !== hostEl) {
      if (this.#hostEl) this.#hostListeners(this.#hostEl, "removeEventListener");
      this.#hostEl = hostEl;
      this.#dom = null;
      this.#headerKey = "";
      this.#hostListeners(hostEl, "addEventListener");
    }
    if (this.#metaEl !== metaEl) {
      this.#metaEl?.removeEventListener("click", this.#onMetaClick);
      this.#metaEl = metaEl;
      metaEl?.addEventListener("click", this.#onMetaClick);
    }
  }

  #ensureTableDom(cols: readonly string[], env: HostEnv): HTMLTableSectionElement | null {
    if (!this.#hostEl) return null;
    if (!this.#dom?.[1] || !this.#hostEl.contains(this.#dom[1])) {
      this.#hostEl.innerHTML = `<table class="honua-table"><thead><tr></tr></thead><tbody></tbody></table>`;
      this.#dom = [this.#hostEl.querySelector("thead tr"), this.#hostEl.querySelector("tbody")];
      this.#headerKey = "";
    }
    const [, , sortField, sortDir] = env[4];
    const nextKey = `${cols.join(",")}|${sortField ?? ""}|${sortDir}|${env[3]}`;
    if (this.#dom[0] && nextKey !== this.#headerKey) {
      this.#headerKey = nextKey;
      const numeric = env[4][1][3];
      this.#dom[0].innerHTML = cols
        .map((col) => {
          const arrow = sortField === col ? (sortDir === "asc" ? " ↑" : " ↓") : "";
          const lbl = escapeHtml(formatLabel(col));
          const inner = env[3] ? `<button type="button" data-sort="${escapeHtml(col)}">${lbl}${arrow}</button>` : lbl;
          return `<th class="${numeric.has(col) ? "is-num" : ""}">${inner}</th>`;
        })
        .join("");
    }
    return this.#dom[1];
  }

  #renderLocal(env: HostEnv): void {
    const [hostEl, , rh, , rt] = env;
    const key = scopeKeyOf(rt);
    if (key !== this.#scopeKey) {
      this.#scopeKey = key;
      hostEl.scrollTop = 0;
    }
    const [c, src] = [this.#sorted, rt[1][1]];
    const hit = c && c[0] === src && c[1] === rt[2] && c[2] === rt[3];
    const rows = hit ? c[3] : sortLocal(src, rt[2], rt[3]);
    if (!hit) this.#sorted = [src, rt[2], rt[3], rows];
    const vh = hostEl.clientHeight || DEFAULT_VP;
    const [s, e, vs, vc, topH, botH] = computeWindow(rows.length, Math.max(0, hostEl.scrollTop), [vh, rh]);
    this.#paintWindow(env, [rt[1][2], rows.slice(s, e), s, rows.length, topH, botH]);
    this.#paintMeta(env, [vs, Math.min(rows.length, vs + vc), rows.length]);
  }

  #resolvePageWindow(pageSize: number, win: VWin): readonly [offset: number, limit: number] {
    const windowCount = Math.max(1, win[1] - win[0]);
    const limit = Math.max(pageSize, windowCount);
    if (this.#explicitOffset !== null) return [this.#explicitOffset, limit];
    const page = this.#page;
    if (page && page.offset <= win[0] && page.offset + page.features.length >= Math.min(page.totalCount, win[1])) {
      return [page.offset, Math.max(limit, page.limit)];
    }
    const maxOffset = page && page.totalCount > 0 ? Math.max(0, page.totalCount - limit) : Number.MAX_SAFE_INTEGER;
    return [Math.min(win[0], maxOffset), limit];
  }

  #renderProvider(env: HostEnv): void {
    const [hostEl, , rh, , rt] = env;
    const cx = rt[0].context;
    const [provider, key] = [cx?.aggregationProvider ?? null, scopeKeyOf(rt)];
    if (provider !== this.#provider || key !== this.#scopeKey) {
      this.#provider = provider;
      this.#scopeKey = key;
      this.#page = this.#explicitOffset = null;
      hostEl.scrollTop = 0;
    }
    const [, , cols, , ps, flags, , isPaged] = rt[1];
    const vh = hostEl.clientHeight || DEFAULT_VP;
    const est = this.#page?.totalCount ?? Number.MAX_SAFE_INTEGER;
    const win = computeWindow(est, Math.max(0, hostEl.scrollTop), [vh, rh]);
    const start = this.#explicitOffset ?? 0;
    const [offset, limit] = isPaged ? [start - (start % ps), ps] : this.#resolvePageWindow(ps, win);
    const page = cx?.queryTablePage({
      offset,
      limit,
      sortBy: rt[2],
      sortDir: rt[3],
      fields: cols.length ? cols : undefined,
      followExtent: (flags & 1) !== 0,
      ignoreFilters: (flags & 4) === 0,
      slotId: rt[4],
    });
    const hasFailed = cx?.tablePageStatus(rt[4]) === "failed";
    if (page && !hasFailed && isPaged && offset > lastPageOffset(page.totalCount, ps)) {
      this.#explicitOffset = lastPageOffset(page.totalCount, ps);
      this.#renderProvider(env);
      return;
    }
    if (page && !hasFailed) {
      this.#paintProviderPage(env, page, vh);
      return;
    }
    this.#paintWithoutRows(env, hasFailed ? FAILED : LOADING);
  }

  #paintWithoutRows(env: HostEnv, { cls, text, meta }: typeof FAILED): void {
    const [, metaEl, , , rt] = env;
    const [, , cols, , , , badge] = rt[1];
    const tbody = this.#ensureTableDom(cols, env);
    if (tbody) paintHtml(tbody, `<tr><td colspan="${cols.length || 1}" class="${cls}">${text}</td></tr>`);
    this.#rows = [];
    if (metaEl) paintMetaHtml(metaEl, `${badge}${meta}`);
  }

  #paintProviderPage(env: HostEnv, page: TablePageResult, vh: number): void {
    this.#page = page;
    const [hostEl, , rh, , rt] = env;
    const cols = rt[1][2].length ? rt[1][2] : Object.keys(page.features[0]?.properties ?? {}).slice(0, 6);
    const total = Math.max(0, page.totalCount);
    const [ws, we] = rt[1][7]
      ? [page.offset, page.offset + rt[1][4]]
      : computeWindow(total, Math.max(0, hostEl.scrollTop), [vh, rh]);
    const [ss, se] = [Math.max(ws, page.offset), Math.min(we, page.offset + page.features.length)];
    const rows = ss < se ? page.features.slice(ss - page.offset, se - page.offset) : page.features;
    const base = ss < se ? ss : page.offset;
    const botH = Math.max(0, total - (base + rows.length)) * rh;
    this.#paintWindow(env, [cols, rows, base, total, base * rh, botH]);
    const isPaged = Boolean(rt[1][7]);
    const end = Math.min(total, isPaged ? base + rows.length : page.offset + page.features.length);
    const shown = isPaged ? rows.length : page.features.length;
    this.#paintMeta(env, [page.offset, end, total], [page.offset, rt[1][4], shown]);
  }

  #paintWindow(env: HostEnv, model: WPaint): void {
    const [cols, rows, base, total, topH, botH] = model;
    const tbody = this.#ensureTableDom(cols, env);
    if (!tbody) return;
    const colSpan = cols.length || 1;
    if (total === 0 || rows.length === 0) {
      this.#rows = [];
      const hint = env[4][1][5] & 1 && env[4][1][0].extent ? " in view" : "";
      paintHtml(tbody, `<tr><td colspan="${colSpan}" class="honua-empty">No matching features${hint}.</td></tr>`);
      return;
    }
    const idOf = env[4][7];
    this.#rows = rows.map((feat, idx) => [idOf(feat, base + idx), feat] as const);
    const html = rows.map((feat, idx) => renderRowHtml([feat, base + idx, cols], env)).join("");
    const spaced = `${spacerRow("top", topH, colSpan)}${html}${spacerRow("bottom", botH, colSpan)}`;
    paintHtml(tbody, env[4][1][7] ? html : spaced);
  }

  #paintMeta(env: HostEnv, range: readonly [number, number, number], paging?: readonly [number, number, number]): void {
    const metaEl = env[1];
    if (!metaEl) return;
    const [snap, , , , , flags, badge] = env[4][1];
    const hint = flags & 1 && snap.extent !== null ? " in view" : "";
    const info = `<span class="honua-panel-meta">${formatRange(range[0], range[1], range[2])}${hint}</span>`;
    if (paging && range[2] > paging[1]) {
      const pDis = paging[0] <= 0 ? " disabled" : "";
      const nDis = paging[0] + paging[2] >= range[2] ? " disabled" : "";
      paintMetaHtml(
        metaEl,
        `${badge}<button type="button" class="honua-btn honua-btn-sm" data-vpage="-1"${pDis}>Prev</button>${info}<button type="button" class="honua-btn honua-btn-sm" data-vpage="1"${nDis}>Next</button>`,
      );
    } else paintMetaHtml(metaEl, `${badge}${info}`);
  }
}

const controllers = new WeakMap<TableHostEl, VirtualTableController>();

export function render(rt: VirtualTableRuntime): () => void {
  const env = resolveEnv(rt);
  if (!env) return () => {};
  const ctrl = controllers.get(rt[0]) ?? controllers.set(rt[0], new VirtualTableController()).get(rt[0])!;
  ctrl.render(env);
  return () => {
    ctrl.dispose();
    controllers.delete(rt[0]);
  };
}
