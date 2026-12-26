import { escapeHtml } from "@honua/sdk";
import { btnHtml, formatLabel, panelHtml } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";
import type { MapLibreLike } from "./map.js";

export type SwipeCurtainTarget = HTMLElement | MapLibreLike;

const isHtmlElement = (target: SwipeCurtainTarget | null): target is HTMLElement =>
  Boolean(target && typeof HTMLElement !== "undefined" && target instanceof HTMLElement);
const clampPercent = (value: number) => Math.max(0, Math.min(100, value));

type CurtainPair = readonly [SwipeCurtainTarget | null, SwipeCurtainTarget | null];

function setCurtainClip(
  targets: CurtainPair,
  layerIds: readonly [string, string],
  clips: readonly [string, string] = ["", ""],
): void {
  const [leftId, rightId] = layerIds;
  const otherVisibility = clips[0] ? "none" : "visible";
  const setLayerVisibility = (target: SwipeCurtainTarget | null, layerId: string, visibility: "visible" | "none") => {
    if (target && !isHtmlElement(target) && layerId && target.getLayer?.(layerId)) {
      target.setLayoutProperty?.(layerId, "visibility", visibility);
    }
  };
  for (const [target, clip, ownLayerId, otherLayerId] of [
    [targets[0], clips[0], leftId, rightId],
    [targets[1], clips[1], rightId, leftId],
  ] as const) {
    const container = !target
      ? null
      : isHtmlElement(target)
        ? target
        : (target.getCanvasContainer?.() ?? target.getContainer?.() ?? target.getCanvas?.() ?? null);
    if (container) container.style.clipPath = clip;
    if (leftId && rightId) {
      setLayerVisibility(target, ownLayerId, "visible");
      setLayerVisibility(target, otherLayerId, otherVisibility);
    }
  }
}

function bindMapSync(leftMap: SwipeCurtainTarget | null, rightMap: SwipeCurtainTarget | null): (() => void)[] {
  if (
    !leftMap ||
    !rightMap ||
    isHtmlElement(leftMap) ||
    isHtmlElement(rightMap) ||
    !leftMap.on ||
    !rightMap.on ||
    !leftMap.jumpTo ||
    !rightMap.jumpTo ||
    !leftMap.getCenter ||
    !rightMap.getCenter
  ) {
    return [];
  }
  let syncing = false;
  const createSyncHandler = (source: MapLibreLike, target: MapLibreLike) => () => {
    const center = syncing ? null : source.getCenter?.();
    const zoom = source.getZoom?.();
    if (!center || zoom === undefined) return;
    syncing = true;
    try {
      target.jumpTo?.({
        center: [center.lng, center.lat],
        zoom,
        pitch: source.getPitch?.() ?? 0,
        bearing: source.getBearing?.() ?? 0,
      });
    } finally {
      syncing = false;
    }
  };
  const [syncLeftToRight, syncRightToLeft] = [
    createSyncHandler(leftMap, rightMap),
    createSyncHandler(rightMap, leftMap),
  ];
  leftMap.on("move", syncLeftToRight);
  rightMap.on("move", syncRightToLeft);
  return [() => leftMap.off?.("move", syncLeftToRight), () => rightMap.off?.("move", syncRightToLeft)];
}

/** `<honua-swipe>` — Curtain that compares two layers of the map. */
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

  #position = 50;
  #active = true;
  #initialized = false;
  #leftMap: SwipeCurtainTarget | null = null;
  #rightMap: SwipeCurtainTarget | null = null;
  #syncCleanups: Array<() => void> = [];

  constructor() {
    super("swipe");
  }

  attachMaps(left: SwipeCurtainTarget | null, right: SwipeCurtainTarget | null): void {
    this.#clearMapSync();
    this.#leftMap = left;
    this.#rightMap = right;
    this.#syncCleanups = bindMapSync(left, right);
    this.#applyCurtain();
    if (this.isConnected && !this.cx) this.#renderPanel(null);
  }

  protected override onConnected(): void {
    const initialPosition = this.gn("position");
    if (initialPosition !== null) this.#position = clampPercent(initialPosition);
    if (this.ga("active") === "false") this.#active = false;
    const snapshot = this.cx?.getSnapshot();
    if (snapshot && snapshot.swipe === null && !snapshot.story) this.#publishSwipe();
    if (!this.#syncCleanups.length) this.#syncCleanups = bindMapSync(this.#leftMap, this.#rightMap);
    this.#applyCurtain();
  }

  protected override onDisconnected(): void {
    this.#initialized = false;
    this.#clearMapSync();
    if (this.cx && !this.cx.isDisposed && this.canPublish("swipe")) this.cx.setSwipe(null, this.ao);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    const affectsSwipe =
      name === "position" ||
      name === "active" ||
      name === "before" ||
      name === "after" ||
      name === "left-layer" ||
      name === "right-layer";
    if (name === "position" && newValue !== null && newValue.trim() !== "") {
      const parsed = Number(newValue);
      if (Number.isFinite(parsed)) this.#position = clampPercent(parsed);
    } else if (name === "active") this.#active = newValue !== "false";
    if (affectsSwipe) {
      this.#publishSwipe();
      this.#applyCurtain();
    }
    if (!this.cx) this.#renderPanel(null);
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override renderDisconnected(): void {
    this.#renderPanel(null);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    if (!this.#initialized) {
      this.#initialized = true;
      if (snapshot.swipe === null && !snapshot.story) this.#publishSwipe();
    }
    this.#renderPanel(snapshot);
  }

  #readLayerIds(snapshot?: ExplorationSnapshot | null): readonly [string, string] {
    return [
      this.ga("left-layer") ?? this.ga("before") ?? snapshot?.swipe?.beforeLayerId ?? "",
      this.ga("right-layer") ?? this.ga("after") ?? snapshot?.swipe?.afterLayerId ?? "",
    ];
  }

  #renderPanel(snapshot: ExplorationSnapshot | null): void {
    const [beforeId, afterId] = this.#readLayerIds(snapshot);
    const active = snapshot ? Boolean(snapshot.swipe?.active) : this.#active;
    const position = snapshot?.swipe ? snapshot.swipe.position : this.#position;
    this.#active = active;
    this.#position = position;
    this.#applyCurtain();
    const resolveLabel = (attrName: string, layerId: string, fallback: string) =>
      this.ga(attrName) ??
      snapshot?.layers.find((layer) => layer.id === layerId)?.label ??
      (layerId ? formatLabel(layerId) : fallback);
    const ready = Boolean((beforeId && afterId) || (this.#leftMap && this.#rightMap));
    const beforeLabel = escapeHtml(resolveLabel("before-label", beforeId, "Before"));
    const afterLabel = escapeHtml(resolveLabel("after-label", afterId, "After"));
    const rounded = Math.round(position);
    this.paint(
      panelHtml(
        escapeHtml(this.ga("label") ?? "Compare Layers"),
        `<div class="honua-swipe-labels"><span>${beforeLabel} (${rounded}%)</span><span>${afterLabel} (${100 - rounded}%)</span></div><input type="range" class="honua-range" data-swipe-range min="0" max="100" step="1" value="${rounded}" aria-label="Layer comparison split position" ${ready && active ? "" : "disabled"} />`,
        btnHtml(
          `honua-btn-sm ${active ? "honua-btn-primary" : ""}`,
          `data-swipe-toggle ${ready ? "" : "disabled"}`,
          active ? "Split On" : "Split Off",
        ),
        "honua-swipe-body",
      ),
    );
    this.#bindControls();
  }

  #bindControls(): void {
    const syncAndRender = () => {
      this.#publishSwipe();
      this.#applyCurtain();
      if (!this.cx) this.#renderPanel(null);
    };
    this.on("[data-swipe-toggle]", () => {
      this.#active = !this.#active;
      syncAndRender();
    });
    this.on<HTMLInputElement>(
      "[data-swipe-range]",
      (inputEl) => {
        const parsed = Number(inputEl.value);
        if (!Number.isFinite(parsed)) return;
        this.#position = clampPercent(parsed);
        this.#active = true;
        syncAndRender();
      },
      "input",
    );
  }

  #applyCurtain(): void {
    setCurtainClip(
      [this.#leftMap, this.#rightMap],
      this.#readLayerIds(),
      this.#active ? [`inset(0 ${100 - this.#position}% 0 0)`, `inset(0 0 0 ${this.#position}%)`] : undefined,
    );
  }

  #clearMapSync(): void {
    for (const unsubscribe of this.#syncCleanups.splice(0)) unsubscribe();
    setCurtainClip([this.#leftMap, this.#rightMap], this.#readLayerIds());
  }

  #publishSwipe(): void {
    const [beforeId, afterId] = this.#readLayerIds();
    if (this.cx && this.canPublish("swipe") && beforeId && afterId) {
      this.cx.setSwipe(
        { active: this.#active, beforeLayerId: beforeId, afterLayerId: afterId, position: this.#position },
        this.ao,
      );
    }
  }
}
