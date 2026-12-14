import { escapeHtml } from "@honua/sdk";
import { btnHtml, formatLabel, panelHtml } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";
import type { MapLibreLike } from "./map.js";

export type SwipeCurtainTarget = HTMLElement | MapLibreLike;

const isEl = (t: SwipeCurtainTarget | null): t is HTMLElement =>
  Boolean(t && typeof HTMLElement !== "undefined" && t instanceof HTMLElement);
const clampPct = (n: number) => Math.max(0, Math.min(100, n));

type CurtainPair = readonly [SwipeCurtainTarget | null, SwipeCurtainTarget | null];

function setCurtainClip(targets: CurtainPair, ids: readonly [string, string], clips: readonly [string, string]): void {
  const [lid, rid] = ids;
  const othVis = clips[0] ? "none" : "visible";
  const vis = (t: SwipeCurtainTarget | null, id: string, v: "visible" | "none") => {
    if (t && !isEl(t) && id && t.getLayer?.(id)) t.setLayoutProperty?.(id, "visibility", v);
  };
  for (const [t, clip, own, oth] of [
    [targets[0], clips[0], lid, rid],
    [targets[1], clips[1], rid, lid],
  ] as const) {
    const el = !t ? null : isEl(t) ? t : (t.getCanvasContainer?.() ?? t.getContainer?.() ?? t.getCanvas?.() ?? null);
    if (el) el.style.clipPath = clip;
    if (lid && rid) {
      vis(t, own, "visible");
      vis(t, oth, othVis);
    }
  }
}

function activateCurtain(targets: CurtainPair, ids: readonly [string, string], pos: number): void {
  setCurtainClip(targets, ids, [`inset(0 ${100 - pos}% 0 0)`, `inset(0 0 0 ${pos}%)`]);
}

function clearCurtain(targets: CurtainPair, ids: readonly [string, string]): void {
  setCurtainClip(targets, ids, ["", ""]);
}

function bindMapSync(l: SwipeCurtainTarget | null, r: SwipeCurtainTarget | null): (() => void)[] {
  if (!l || !r || isEl(l) || isEl(r) || !l.on || !r.on || !l.jumpTo || !r.jumpTo || !l.getCenter || !r.getCenter)
    return [];
  let busy = false;
  const link = (a: MapLibreLike, b: MapLibreLike) => () => {
    const c = busy ? null : a.getCenter?.();
    const z = a.getZoom?.();
    if (!c || z === undefined) return;
    busy = true;
    try {
      b.jumpTo?.({ center: [c.lng, c.lat], zoom: z, pitch: a.getPitch?.() ?? 0, bearing: a.getBearing?.() ?? 0 });
    } finally {
      busy = false;
    }
  };
  const [f1, f2] = [link(l, r), link(r, l)];
  l.on("move", f1);
  r.on("move", f2);
  return [() => l.off?.("move", f1), () => r.off?.("move", f2)];
}

export class HonuaSwipeElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "before",
    "after",
    "left-layer",
    "right-layer",
    "before-label",
    "after-label",
    "position",
    "active",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  #p = 50;
  #a = true;
  #i = false;
  #l: SwipeCurtainTarget | null = null;
  #r: SwipeCurtainTarget | null = null;
  #o: Array<() => void> = [];

  constructor() {
    super("swipe");
  }

  attachMaps(left: SwipeCurtainTarget | null, right: SwipeCurtainTarget | null): void {
    this.#clr();
    this.#l = left;
    this.#r = right;
    this.#o = bindMapSync(left, right);
    this.#ap();
    if (this.isConnected && !this.cx) this.#ui(null);
  }

  protected override onConnected(): void {
    const p = this.gn("position");
    if (p !== null) this.#p = clampPct(p);
    if (this.ga("active") === "false") this.#a = false;
    const s = this.cx?.getSnapshot();
    if (s && s.swipe === null && !s.story) this.#sy();
    this.#ap();
  }

  protected override onDisconnected(): void {
    this.#i = false;
    this.#clr();
    if (this.cx && !this.cx.isDisposed) this.cx.setSwipe(null, this.ao);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "position" && newValue !== null) {
      const n = Number(newValue);
      if (Number.isFinite(n)) this.#p = clampPct(n);
    } else if (name === "active") this.#a = newValue !== "false";
    this.#sy();
    this.#ap();
    if (!this.cx) this.#ui(null);
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override renderDisconnected(): void {
    this.#ui(null);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    if (!this.#i) {
      this.#i = true;
      if (snapshot.swipe === null && !snapshot.story) this.#sy();
    }
    this.#ui(snapshot);
  }

  #id(s?: ExplorationSnapshot | null): readonly [string, string] {
    return [
      this.ga("left-layer") ?? this.ga("before") ?? s?.swipe?.beforeLayerId ?? "",
      this.ga("right-layer") ?? this.ga("after") ?? s?.swipe?.afterLayerId ?? "",
    ];
  }

  #ui(s: ExplorationSnapshot | null): void {
    const [b, a] = this.#id(s);
    const act = s ? Boolean(s.swipe?.active) : this.#a;
    const pos = s?.swipe ? s.swipe.position : this.#p;
    this.#a = act;
    this.#p = pos;
    this.#ap();
    const lbl = (k: string, id: string, fb: string) =>
      this.ga(k) ?? s?.layers.find((l) => l.id === id)?.label ?? (id ? formatLabel(id) : fb);
    const ready = Boolean((b && a) || (this.#l && this.#r));
    this.innerHTML = panelHtml(
      escapeHtml(this.ga("label") ?? "Compare Layers"),
      `<div class="honua-swipe-labels"><span>${escapeHtml(lbl("before-label", b, "Before"))} (${Math.round(pos)}%)</span><span>${escapeHtml(lbl("after-label", a, "After"))} (${Math.round(100 - pos)}%)</span></div><input type="range" class="honua-range" data-swipe-range min="0" max="100" step="1" value="${Math.round(pos)}" aria-label="Layer comparison split position" ${ready && act ? "" : "disabled"} />`,
      btnHtml(
        `honua-btn-sm ${act ? "honua-btn-primary" : ""}`,
        `data-swipe-toggle ${ready ? "" : "disabled"}`,
        act ? "Split On" : "Split Off",
      ),
      "honua-swipe-body",
    );
    const update = () => {
      this.#sy();
      this.#ap();
      if (!this.cx) this.#ui(null);
    };
    this.on("[data-swipe-toggle]", () => {
      this.#a = !act;
      update();
    });
    this.on<HTMLInputElement>(
      "[data-swipe-range]",
      (el) => {
        const n = Number(el.value);
        if (!Number.isFinite(n)) return;
        this.#p = clampPct(n);
        this.#a = true;
        update();
      },
      "input",
    );
  }

  #ap(): void {
    const pair: CurtainPair = [this.#l, this.#r];
    if (this.#a) activateCurtain(pair, this.#id(), this.#p);
    else clearCurtain(pair, this.#id());
  }

  #clr(): void {
    for (const off of this.#o.splice(0)) off();
    clearCurtain([this.#l, this.#r], this.#id());
  }

  #sy(): void {
    const [b, a] = this.#id();
    if (this.cx && this.canPublish("swipe") && b && a)
      this.cx.setSwipe({ active: this.#a, beforeLayerId: b, afterLayerId: a, position: this.#p }, this.ao);
  }
}
