import { filter } from "@honua/sdk";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, Geometry } from "geojson";
import {
  type BuildingProperties,
  type ColorMode,
  DISTRICTS,
  type DistrictPreset,
  FILTER_OWNER,
  HEIGHT_TIERS_ORDERED,
  TYPOLOGIES_ORDERED,
  type ViewMode,
  colorsFor,
  visualizationFor,
} from "./config.js";

let activeDistrict: DistrictPreset = DISTRICTS[0];
let activeDistrictLabel = DISTRICTS[0].label;
let activeViewMode: ViewMode = "3d";
let activeColorMode: ColorMode = "height";
let activeBarCategory: string | null = null;

export function getPanelViewState(): {
  readonly viewMode: ViewMode;
  readonly colorMode: ColorMode;
  readonly district: DistrictPreset;
  readonly districtLabel: string;
} {
  return {
    viewMode: activeViewMode,
    colorMode: activeColorMode,
    district: activeDistrict,
    districtLabel: activeDistrictLabel,
  };
}

export function setActiveDistrictState(label: string, preset?: DistrictPreset): void {
  activeDistrictLabel = label;
  if (preset) activeDistrict = preset;
}

export function clearActiveBarCategory(): void {
  activeBarCategory = null;
}

interface VisibleSummary {
  readonly maxH: number;
  readonly measuredInView: number;
  readonly tallCount: number;
}

function summarizeVisible(visible: readonly Feature<Geometry | null>[]): VisibleSummary {
  let maxH = 0;
  let measuredInView = 0;
  let tallCount = 0;
  for (const feat of visible) {
    const p = (feat.properties ?? {}) as Partial<BuildingProperties>;
    const h = Number(p.render_height ?? 0);
    if (h > maxH) maxH = h;
    if (p.height_source === "measured") measuredInView += 1;
    if (h > 8) tallCount += 1;
  }
  return { maxH, measuredInView, tallCount };
}

function formatScopeText(exploration: HonuaExplorationElement, visibleLen: number, maxH: number): string {
  const snapshot = exploration.context.getSnapshot();
  if (snapshot.loading) return "Loading building footprints…";
  const total = snapshot.allFeatures.length;
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : snapshot.features.length;
  const countLabel =
    inViewCount !== total
      ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
      : `${total.toLocaleString()} loaded`;
  return visibleLen > 0 ? `${countLabel} · max ${maxH.toFixed(1)} m` : countLabel;
}

function formatRegistryText(exploration: HonuaExplorationElement, visibleLen: number, tallCount: number): string {
  if (exploration.context.getSnapshot().loading) return "Loading…";
  const word = `${visibleLen.toLocaleString()} ${visibleLen === 1 ? "structure" : "structures"}`;
  return tallCount > 0 ? `${word} · ${tallCount} over 8 m` : word;
}

function updateHudMetrics(exploration: HonuaExplorationElement, visibleLen: number, summary: VisibleSummary): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const countMetricEl = document.querySelector<HTMLElement>("[data-metric-count]");
  const maxHeightEl = document.querySelector<HTMLElement>("[data-metric-max-height]");
  const measuredEl = document.querySelector<HTMLElement>("[data-metric-measured]");
  const registrySummaryEl = document.querySelector<HTMLElement>("[data-registry-summary]");
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-clear-bar-filter]");
  if (scopeEl) scopeEl.textContent = formatScopeText(exploration, visibleLen, summary.maxH);
  if (countMetricEl) countMetricEl.textContent = visibleLen.toLocaleString();
  if (maxHeightEl) maxHeightEl.textContent = visibleLen > 0 ? `${summary.maxH.toFixed(1)} m` : "—";
  if (measuredEl) measuredEl.textContent = summary.measuredInView.toLocaleString();
  if (registrySummaryEl) registrySummaryEl.textContent = formatRegistryText(exploration, visibleLen, summary.tallCount);
  if (clearBtn) clearBtn.hidden = activeBarCategory === null;
}

interface OrdinalBarOptions {
  readonly exploration: HonuaExplorationElement;
  readonly key: string;
  readonly count: number;
}

function createOrdinalBarHead(key: string, count: number, color: string): HTMLSpanElement {
  const head = document.createElement("span");
  head.className = "ordinal-bar-head";
  const labelWrap = document.createElement("span");
  labelWrap.className = "ordinal-bar-label";
  const swatch = document.createElement("span");
  swatch.className = "ordinal-swatch";
  swatch.style.background = color;
  swatch.setAttribute("aria-hidden", "true");
  const labelText = document.createElement("span");
  labelText.textContent = key;
  labelWrap.append(swatch, labelText);
  const countSpan = document.createElement("span");
  countSpan.className = "ordinal-bar-count";
  countSpan.textContent = count.toLocaleString();
  head.append(labelWrap, countSpan);
  return head;
}

function createOrdinalBarTrack(count: number, maxBucket: number, color: string): HTMLSpanElement {
  const track = document.createElement("span");
  track.className = "ordinal-bar-track";
  const fill = document.createElement("span");
  fill.className = "ordinal-bar-fill";
  fill.style.width = count > 0 ? `${Math.max(4, Math.round((count / maxBucket) * 100))}%` : "0%";
  fill.style.background = color;
  track.append(fill);
  return track;
}

function createOrdinalBarButton(options: OrdinalBarOptions, maxBucket: number): HTMLButtonElement {
  const field = activeColorMode === "height" ? "height_tier" : "typology";
  const color = colorsFor(activeColorMode, options.exploration.getAttribute("theme"))[options.key] ?? "#64748b";
  const isActive = activeBarCategory === options.key;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `ordinal-bar-btn${activeBarCategory !== null && !isActive ? " is-dimmed" : ""}`;
  btn.dataset.tierKey = options.key;
  btn.setAttribute("aria-pressed", String(isActive));
  btn.disabled = options.count === 0 && !isActive;
  btn.append(
    createOrdinalBarHead(options.key, options.count, color),
    createOrdinalBarTrack(options.count, maxBucket, color),
  );
  btn.addEventListener("click", () => {
    const next = activeBarCategory === options.key ? null : options.key;
    activeBarCategory = next;
    options.exploration.context.setFilter(FILTER_OWNER, next ? filter.eq(field, next) : null, {
      label: next ? `${activeColorMode === "height" ? "Height" : "Typology"}: ${next}` : undefined,
    });
  });
  return btn;
}

function renderOrdinalBars(exploration: HonuaExplorationElement): void {
  const barsEl = document.querySelector<HTMLElement>("[data-ordinal-bars]");
  if (!barsEl) return;
  const snapshot = exploration.context.getSnapshot();
  if (snapshot.loading) {
    const empty = document.createElement("div");
    empty.className = "bars-empty";
    empty.textContent = "Loading building distribution…";
    barsEl.replaceChildren(empty);
    return;
  }
  const barScope = [...exploration.context.getVisibleFeatures({ followExtent: true, excludeOwnerId: FILTER_OWNER })];
  const field = activeColorMode === "height" ? "height_tier" : "typology";
  const orderedKeys: readonly string[] = activeColorMode === "height" ? HEIGHT_TIERS_ORDERED : TYPOLOGIES_ORDERED;
  const counts = new Map<string, number>(orderedKeys.map((k) => [k, 0]));
  for (const feat of barScope) {
    const key = String(feat.properties?.[field] ?? "");
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const maxBucket = Math.max(1, ...counts.values());
  barsEl.replaceChildren(
    ...orderedKeys.map((key) => createOrdinalBarButton({ exploration, key, count: counts.get(key) ?? 0 }, maxBucket)),
  );
}

function compareTallest(a: Feature<Geometry | null>, b: Feature<Geometry | null>): number {
  const pa = (a.properties ?? {}) as Partial<BuildingProperties>;
  const pb = (b.properties ?? {}) as Partial<BuildingProperties>;
  const dh = (pb.render_height ?? 0) - (pa.render_height ?? 0);
  if (Math.abs(dh) > 0.1) return dh;
  return (pb.name ? 1 : 0) - (pa.name ? 1 : 0) || (pb.footprint_sqft ?? 0) - (pa.footprint_sqft ?? 0);
}

function createTallestTop(props: Partial<BuildingProperties>, color: string): HTMLDivElement {
  const top = document.createElement("div");
  top.className = "tallest-item-top";
  const nameWrap = document.createElement("span");
  nameWrap.className = "tallest-item-name";
  const sw = document.createElement("span");
  sw.className = "ordinal-swatch";
  sw.style.background = color;
  sw.setAttribute("aria-hidden", "true");
  const nameSpan = document.createElement("span");
  nameSpan.textContent = String(props.building ?? "Structure");
  nameWrap.append(sw, nameSpan);
  const hSpan = document.createElement("span");
  hSpan.className = "tallest-item-height";
  hSpan.textContent = String(props.height_label ?? "—");
  top.append(nameWrap, hSpan);
  return top;
}

function formatTallestMeta(props: Partial<BuildingProperties>): string {
  const typePart =
    props.typology && props.typology !== "Unclassified"
      ? props.typology
      : props.class_label && props.class_label !== "Unspecified"
        ? props.class_label
        : null;
  return [typePart, props.floors && props.floors !== "—" ? props.floors : null, props.footprint]
    .filter(Boolean)
    .join(" · ");
}

function createTallestItem(exploration: HonuaExplorationElement, feature: Feature<Geometry | null>): HTMLLIElement {
  const p = (feature.properties ?? {}) as Partial<BuildingProperties>;
  const palette = colorsFor(activeColorMode, exploration.getAttribute("theme"));
  const colorField = activeColorMode === "height" ? "height_tier" : "typology";
  const selectedId = exploration.context.getSnapshot().selectedFeature?.properties?.id;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tallest-item";
  if (selectedId !== undefined && p.id === selectedId) btn.setAttribute("aria-current", "true");
  const meta = document.createElement("div");
  meta.className = "tallest-item-meta";
  meta.textContent = formatTallestMeta(p);
  btn.append(createTallestTop(p, palette[String(p[colorField] ?? "")] ?? "#64748b"), meta);
  btn.addEventListener("click", () => {
    exploration.context.flyToFeature(feature, { zoom: 16.4, duration: 480 });
    exploration.context.openDrawer(feature);
  });
  li.append(btn);
  return li;
}

function renderTallestList(exploration: HonuaExplorationElement, visible: readonly Feature<Geometry | null>[]): void {
  const tallestList = document.querySelector<HTMLUListElement>("[data-tallest-list]");
  const tallestCountEl = document.querySelector<HTMLElement>("[data-tallest-count]");
  if (!tallestList || !tallestCountEl) return;
  tallestCountEl.textContent = visible.length.toLocaleString();
  const loading = exploration.context.getSnapshot().loading;
  if (loading || visible.length === 0) {
    const li = document.createElement("li");
    li.className = "tallest-empty";
    li.textContent = loading ? "Loading landmarks…" : "No buildings match the active filter or map extent.";
    tallestList.replaceChildren(li);
    return;
  }
  const tallest = [...visible].sort(compareTallest).slice(0, 4);
  tallestList.replaceChildren(...tallest.map((feature) => createTallestItem(exploration, feature)));
}

export function renderHud(exploration: HonuaExplorationElement): void {
  const snapshot = exploration.context.getSnapshot();
  if (!snapshot.filterClauses[FILTER_OWNER]) activeBarCategory = null;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  updateHudMetrics(exploration, visible.length, summarizeVisible(visible));
  renderOrdinalBars(exploration);
  renderTallestList(exploration, visible);
}

export function setActiveDistrictButton(activeId: string | null, label: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-district-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.districtBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-district-label]");
  if (labelEl) labelEl.textContent = label;
}

function wireViewModeButtons(exploration: HonuaExplorationElement): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view-mode]")) {
    btn.addEventListener("click", () => {
      const next: ViewMode = btn.dataset.viewMode === "2d" ? "2d" : "3d";
      if (next === activeViewMode) return;
      activeViewMode = next;
      for (const sibling of document.querySelectorAll<HTMLButtonElement>("[data-view-mode]")) {
        sibling.setAttribute("aria-pressed", String(sibling.dataset.viewMode === next));
      }
      exploration.context.setVisualization(
        visualizationFor(activeViewMode, activeColorMode, exploration.getAttribute("theme")),
      );
      exploration.context.setCamera(
        next === "3d"
          ? { pitch: activeDistrict.pitch, bearing: activeDistrict.bearing, duration: 480 }
          : { pitch: 0, bearing: 0, duration: 420 },
      );
    });
  }
}

function wireColorModeTabs(exploration: HonuaExplorationElement): void {
  for (const tab of document.querySelectorAll<HTMLButtonElement>("[data-color-mode]")) {
    tab.addEventListener("click", () => {
      const next: ColorMode = tab.dataset.colorMode === "typology" ? "typology" : "height";
      if (next === activeColorMode) return;
      activeColorMode = next;
      activeBarCategory = null;
      exploration.context.setFilter(FILTER_OWNER, null);
      for (const sibling of document.querySelectorAll<HTMLButtonElement>("[data-color-mode]")) {
        sibling.setAttribute("aria-selected", String(sibling.dataset.colorMode === next));
      }
      exploration.setAttribute("color-field", next === "height" ? "height_tier" : "typology");
      exploration.context.setVisualization(
        visualizationFor(activeViewMode, activeColorMode, exploration.getAttribute("theme")),
      );
      renderHud(exploration);
    });
  }
}

export function wireViewAndColorControls(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  wireViewModeButtons(exploration);
  wireColorModeTabs(exploration);
  document.querySelector<HTMLButtonElement>("[data-clear-bar-filter]")?.addEventListener("click", () => {
    activeBarCategory = null;
    exploration.context.setFilter(FILTER_OWNER, null);
    renderHud(exploration);
  });
}
