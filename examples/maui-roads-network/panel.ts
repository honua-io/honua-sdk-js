import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, Geometry } from "geojson";
import { type Jurisdiction, type RoadProperties, jurisdictionColorsFor } from "./config.js";

function computeScopeText(visible: readonly Feature<Geometry | null>[], inViewCount: number, total: number): string {
  const totalMi = visible.reduce(
    (sum, f) => sum + Number((f.properties as Partial<RoadProperties>)?.length_mi ?? 0),
    0,
  );
  const avgMi = visible.length > 0 ? totalMi / visible.length : 0;
  const countLabel =
    inViewCount !== total
      ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
      : `${total.toLocaleString()} loaded`;
  return visible.length > 0 ? `${countLabel} · avg ${avgMi.toFixed(2)} mi` : countLabel;
}

function compareByLengthDesc(a: Feature<Geometry | null>, b: Feature<Geometry | null>): number {
  const pa = (a.properties ?? {}) as Partial<RoadProperties>;
  const pb = (b.properties ?? {}) as Partial<RoadProperties>;
  return (pb.length_mi ?? 0) - (pa.length_mi ?? 0);
}

function createEmptyItem(message: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "longest-empty";
  li.textContent = message;
  return li;
}

interface FeaturedItemOptions {
  readonly exploration: HonuaExplorationElement;
  readonly feature: Feature<Geometry | null>;
  readonly colors: Record<Jurisdiction, string>;
}

function createFeaturedItem(options: FeaturedItemOptions): HTMLLIElement {
  const props = (options.feature.properties ?? {}) as Partial<RoadProperties>;
  const selectedId = options.exploration.context.getSnapshot().selectedFeature?.properties?.id;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "longest-item";
  if (selectedId !== undefined && props.id === selectedId) btn.setAttribute("aria-current", "true");

  const head = document.createElement("div");
  head.className = "longest-item-head";
  const swatch = document.createElement("span");
  swatch.className = "longest-swatch";
  swatch.style.background = options.colors[props.jurisdiction ?? "Unlisted"];
  swatch.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "longest-item-name";
  name.textContent = String(props.fullname ?? "Unnamed segment");
  const len = document.createElement("span");
  len.className = "longest-item-len";
  len.textContent = String(props.length_label ?? "—");
  head.append(swatch, name, len);

  const meta = document.createElement("div");
  meta.className = "longest-item-meta";
  meta.textContent = `${props.jurisdiction ?? "Unlisted"} · ${props.ownership_label ?? "Not listed"}`;

  btn.append(head, meta);
  btn.addEventListener("click", () => {
    options.exploration.context.flyToFeature(options.feature, { zoom: 14, duration: 450 });
    options.exploration.context.openDrawer(options.feature);
  });
  li.append(btn);
  return li;
}

export function renderScopeAndFeatured(exploration: HonuaExplorationElement): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const listEl = document.querySelector<HTMLUListElement>("[data-featured-list]");
  const countEl = document.querySelector<HTMLElement>("[data-featured-count]");
  if (!listEl || !countEl) return;

  const snapshot = exploration.context.getSnapshot();
  const total = snapshot.allFeatures.length;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : snapshot.features.length;

  if (scopeEl) {
    scopeEl.textContent = snapshot.loading ? "Loading road segments…" : computeScopeText(visible, inViewCount, total);
  }
  visible.sort(compareByLengthDesc);
  countEl.textContent = visible.length.toLocaleString();

  if (snapshot.loading) {
    listEl.replaceChildren(createEmptyItem("Loading live road segments…"));
    return;
  }
  if (visible.length === 0) {
    listEl.replaceChildren(createEmptyItem("No road segments match the current filters or view."));
    return;
  }
  const colors = jurisdictionColorsFor(exploration.getAttribute("theme"));
  listEl.replaceChildren(...visible.slice(0, 6).map((feature) => createFeaturedItem({ exploration, feature, colors })));
}

export function setActiveCorridorButton(activeId: string | null, label: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = label;
}
