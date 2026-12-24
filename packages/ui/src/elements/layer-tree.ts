import { escapeHtml } from "@honua/sdk";
import { ICONS } from "../format.js";
import { OWN_HTML } from "../paint.js";
import type { LayerEntry } from "../types.js";

export interface LayerAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly title?: string;
  readonly onClick?: (layer: LayerEntry) => void;
}

export type LayerActionsCallback = (layer: LayerEntry) => readonly LayerAction[] | string | null | undefined;

export type NestedLayerEntry = LayerEntry & { readonly parentGroup?: string };

export const layerPath = (l: NestedLayerEntry): string[] =>
  [l.parentGroup, l.group]
    .flatMap((r) =>
      r?.trim()
        ? r
            .trim()
            .split(/\s*\/\s*/)
            .flatMap((s) => (/\d\.\d/.test(s) ? [s] : s.split(/\s*\.\s*/)))
        : [],
    )
    .filter(Boolean);

export const matchesGroup = (l: NestedLayerEntry, target: string): boolean => {
  if (l.group?.trim() === target) return true;
  const full = layerPath(l).join(" / ");
  return full === target || full.startsWith(`${target} / `);
};

function cloneGroupNode(proto: HTMLElement, path: string, col: ReadonlySet<string>): HTMLElement {
  const el = proto.cloneNode(true) as HTMLElement;
  el.dataset.layerGroup = path;
  const h = el.firstElementChild!;
  const cb = h.firstElementChild as HTMLElement;
  const tb = h.lastElementChild as HTMLElement;
  const b = el.lastElementChild as HTMLElement;
  cb.dataset.groupCollapse = tb.dataset.groupToggle = path;
  b.innerHTML = "";
  b.hidden = col.has(path);
  cb.setAttribute("aria-expanded", String(!b.hidden));
  return el;
}

function updateGroupCounters(gs: Map<string, HTMLElement>, layers: readonly NestedLayerEntry[]): void {
  for (const [path, el] of gs) {
    const ms = layers.filter((l) => matchesGroup(l, path));
    const vis = ms.filter((l) => l.visible).length;
    const h = el.firstElementChild!;
    h.firstElementChild!.children[2].textContent = `${vis}/${ms.length}`;
    const tb = h.lastElementChild as HTMLElement;
    tb.setAttribute("aria-pressed", String(vis > 0));
    tb.innerHTML = vis > 0 ? ICONS.eye : ICONS.eyeOff;
  }
}

export function nestTocGroups(list: Element, layers: readonly NestedLayerEntry[], col: ReadonlySet<string>): void {
  const gs = new Map<string, HTMLElement>();
  for (const el of list.querySelectorAll<HTMLElement>("[data-layer-group]")) {
    if (el.dataset.layerGroup) gs.set(el.dataset.layerGroup, el);
  }
  const proto = gs.values().next().value;
  if (!proto) return;
  const mk = (path: string): HTMLElement => {
    let el = gs.get(path);
    const segs = path.split(" / ");
    if (!el) {
      el = cloneGroupNode(proto, path, col);
      gs.set(path, el);
    }
    el.dataset.groupDepth = String(segs.length - 1);
    el.firstElementChild!.firstElementChild!.children[1].textContent = segs.at(-1)!;
    if (segs.length > 1) {
      el.style.marginLeft = "10px";
      const p = mk(segs.slice(0, -1).join(" / "));
      if (!p.parentElement) list.insertBefore(p, el.parentElement === list ? el : null);
      if (el.parentElement !== p.lastElementChild) p.lastElementChild!.appendChild(el);
    }
    return el;
  };
  for (const path of [...gs.keys()]) mk(path);
  updateGroupCounters(gs, layers);
}

interface LayerActionsOpts {
  readonly list: Element;
  readonly layers: readonly LayerEntry[];
  readonly cb: LayerActionsCallback | null;
  readonly sl: string;
}

export function mountLayerActions({ list, layers, cb, sl }: LayerActionsOpts): Map<string, LayerAction> {
  const actions = new Map<string, LayerAction>();
  if (!cb && !sl) return actions;
  for (const row of list.querySelectorAll<HTMLElement>("[data-toc-layer]")) {
    const l = layers.find((x) => x.id === row.dataset.tocLayer);
    const bar = row.querySelector(".honua-toc-actions");
    if (!l || !bar) continue;
    const res = cb?.(l);
    const wrap = (h: string) => `<span class="honua-toc-custom-actions" ${OWN_HTML}="${escapeHtml(h)}">${h}</span>`;
    const html =
      (sl ? wrap(sl) : "") +
      (typeof res === "string" && res
        ? wrap(res)
        : Array.isArray(res)
          ? res
              .map((a) => {
                actions.set(`${l.id}::${a.id}`, a);
                return `<button type="button" class="honua-toc-btn" data-layer-action="${escapeHtml(a.id)}" data-layer-action-for="${escapeHtml(l.id)}" title="${escapeHtml(a.title ?? a.label)}" aria-label="${escapeHtml(a.label)}">${a.icon ?? escapeHtml(a.label)}</button>`;
              })
              .join("")
          : "");
    if (html) bar.insertAdjacentHTML("beforeend", html);
  }
  return actions;
}
