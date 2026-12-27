import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import {
  type CoastalProperties,
  SCALE_TIERS_ORDERED,
  type ScaleTier,
  TIER_FILTER_OWNER,
  type ThemeMode,
  formatAcres,
  tierColorsFor,
} from "./sectors.js";

export interface DeckRenderState {
  readonly exploration: HonuaExplorationElement;
  readonly activeTier: ScaleTier | null;
  readonly theme: ThemeMode;
  readonly onToggleTier: (tier: ScaleTier) => void;
  readonly onSelectReach: (feature: Feature<Geometry | null, CoastalProperties>) => void;
}

function tallyTierCounts(barFeatures: readonly Feature<Geometry | null, GeoJsonProperties>[]) {
  const totals = new Map<ScaleTier, { count: number; acres: number }>();
  for (const tier of SCALE_TIERS_ORDERED) totals.set(tier, { count: 0, acres: 0 });
  for (const feat of barFeatures) {
    const tier = feat.properties?.scale_tier as ScaleTier | undefined;
    const entry = tier ? totals.get(tier) : undefined;
    if (!entry) continue;
    entry.count += 1;
    entry.acres += Number(feat.properties?.area_acres ?? 0);
  }
  return totals;
}

function buildTierLabelRow(options: {
  readonly tier: ScaleTier;
  readonly entry: { readonly count: number; readonly acres: number };
  readonly color: string;
}): HTMLDivElement {
  const { tier, entry, color } = options;
  const top = document.createElement("div");
  top.className = "tier-bar-top";
  const labelWrap = document.createElement("span");
  labelWrap.className = "tier-bar-label";
  const swatch = document.createElement("span");
  swatch.className = "tier-swatch";
  swatch.style.background = color;
  swatch.setAttribute("aria-hidden", "true");
  labelWrap.append(swatch, document.createTextNode(tier));
  const meta = document.createElement("span");
  meta.className = "tier-bar-count";
  meta.textContent = `${entry.count.toLocaleString()} · ${formatAcres(entry.acres)}`;
  top.append(labelWrap, meta);
  return top;
}

function createTierBarButton(options: {
  readonly tier: ScaleTier;
  readonly entry: { readonly count: number; readonly acres: number };
  readonly maxCount: number;
  readonly color: string;
  readonly state: DeckRenderState;
}): HTMLButtonElement {
  const { tier, entry, maxCount, color, state } = options;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tier-bar-btn";
  btn.dataset.tierBtn = tier;
  btn.setAttribute("aria-pressed", String(state.activeTier === tier));
  if (state.activeTier && state.activeTier !== tier) btn.classList.add("is-dimmed");

  const top = buildTierLabelRow({ tier, entry, color });
  const track = document.createElement("span");
  track.className = "tier-bar-track";
  const fill = document.createElement("span");
  fill.className = "tier-bar-fill";
  fill.style.width = entry.count > 0 ? `${Math.max(4, Math.round((entry.count / maxCount) * 100))}%` : "0%";
  fill.style.background = color;
  track.append(fill);
  btn.append(top, track);
  btn.addEventListener("click", () => state.onToggleTier(tier));
  return btn;
}

function renderTierBars(
  container: HTMLElement,
  barFeatures: readonly Feature<Geometry | null, GeoJsonProperties>[],
  state: DeckRenderState,
): void {
  const palette = tierColorsFor(state.theme);
  const totals = tallyTierCounts(barFeatures);
  const maxCount = Math.max(1, ...[...totals.values()].map((v) => v.count));
  container.replaceChildren();
  for (const tier of SCALE_TIERS_ORDERED) {
    const entry = totals.get(tier) ?? { count: 0, acres: 0 };
    container.append(createTierBarButton({ tier, entry, maxCount, color: palette[tier], state }));
  }
}

function createReachItem(options: {
  readonly feat: Feature<Geometry | null, CoastalProperties>;
  readonly color: string;
  readonly selectedId: string | number | undefined;
  readonly onSelect: (feature: Feature<Geometry | null, CoastalProperties>) => void;
}): HTMLLIElement {
  const { feat, color, selectedId, onSelect } = options;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "reach-item";
  if (selectedId !== undefined && feat.id === selectedId) btn.setAttribute("aria-current", "true");

  const left = document.createElement("span");
  left.className = "reach-main";
  const dot = document.createElement("span");
  dot.className = "tier-swatch";
  dot.style.background = color;
  dot.setAttribute("aria-hidden", "true");
  const title = document.createElement("span");
  title.className = "reach-name";
  title.textContent = feat.properties.zone_title;
  left.append(dot, title);

  const right = document.createElement("span");
  right.className = "reach-metric";
  right.textContent = feat.properties.footprint;
  btn.append(left, right);
  btn.addEventListener("click", () => onSelect(feat));
  li.append(btn);
  return li;
}

function renderReachesList(
  listEl: HTMLUListElement,
  visible: readonly Feature<Geometry | null, CoastalProperties>[],
  state: DeckRenderState,
): void {
  const palette = tierColorsFor(state.theme);
  const selectedId = state.exploration.context.getSnapshot().selectedFeature?.id;
  const sorted = [...visible].sort((a, b) => (b.properties?.area_acres ?? 0) - (a.properties?.area_acres ?? 0));
  listEl.replaceChildren();
  if (sorted.length === 0) {
    const empty = document.createElement("li");
    empty.className = "reaches-empty";
    empty.textContent = "No exposure zones match the active filter in this view.";
    listEl.append(empty);
    return;
  }
  for (const feat of sorted.slice(0, 8)) {
    listEl.append(
      createReachItem({ feat, color: palette[feat.properties.scale_tier], selectedId, onSelect: state.onSelectReach }),
    );
  }
}

function summarizeAcres(visible: readonly Feature<Geometry | null, CoastalProperties>[]): {
  readonly totalAcres: number;
  readonly maxAcres: number;
} {
  let totalAcres = 0;
  let maxAcres = 0;
  for (const feat of visible) {
    const acres = Number(feat.properties?.area_acres ?? 0);
    totalAcres += acres;
    if (acres > maxAcres) maxAcres = acres;
  }
  return { totalAcres, maxAcres };
}

function setElText(selector: string, value: string): void {
  const el = document.querySelector<HTMLElement>(selector);
  if (el) el.textContent = value;
}

export function renderCoastalDeck(state: DeckRenderState): void {
  const snapshot = state.exploration.context.getSnapshot();
  const visible = state.exploration.context.getVisibleFeatures({ followExtent: true }) as Feature<
    Geometry | null,
    CoastalProperties
  >[];
  const barScope = state.exploration.context.getVisibleFeatures({
    followExtent: true,
    excludeOwnerId: TIER_FILTER_OWNER,
  });

  const totalLoaded = snapshot.allFeatures.length;
  const inViewCount = visible.length;
  const { totalAcres, maxAcres } = summarizeAcres(visible);
  setElText(
    "[data-sector-scope]",
    snapshot.loading
      ? "Loading coastal exposure…"
      : `${inViewCount.toLocaleString()} of ${totalLoaded.toLocaleString()} zones in view · ${formatAcres(totalAcres)}`,
  );
  setElText("[data-kpi-acres]", formatAcres(totalAcres));
  setElText("[data-kpi-zones]", inViewCount.toLocaleString());
  setElText("[data-kpi-largest]", maxAcres > 0 ? formatAcres(maxAcres) : "—");
  setElText("[data-reaches-count]", inViewCount.toLocaleString());
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-clear-tier-filter]");
  if (clearBtn) clearBtn.hidden = state.activeTier === null;
  const barsEl = document.querySelector<HTMLElement>("[data-tier-bars]");
  if (barsEl) renderTierBars(barsEl, barScope, state);
  const listEl = document.querySelector<HTMLUListElement>("[data-reaches-list]");
  if (listEl) renderReachesList(listEl, visible, state);

  syncMapStatus({ inViewCount, totalLoaded, filtered: state.activeTier !== null });
}

function syncMapStatus(options: {
  readonly inViewCount: number;
  readonly totalLoaded: number;
  readonly filtered: boolean;
}): void {
  const mapStatusEl = document.querySelector<HTMLElement>(".honua-map-status");
  if (!mapStatusEl || options.totalLoaded <= 0) return;
  const nextText = `${options.inViewCount.toLocaleString()} / ${options.totalLoaded.toLocaleString()} zones${options.filtered ? " · filtered" : ""} · 3.2 ft SLR`;
  requestAnimationFrame(() => {
    mapStatusEl.textContent = nextText;
  });
}
