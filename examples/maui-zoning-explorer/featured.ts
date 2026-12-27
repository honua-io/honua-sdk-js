import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import { type ZoningProperties, landUseColorsFor } from "./data.js";

function updateScopeSummary(
  exploration: HonuaExplorationElement,
  visible: readonly Feature<Geometry | null, GeoJsonProperties>[],
): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  if (!scopeEl) return;
  const snapshot = exploration.context.getSnapshot();
  if (snapshot.loading) {
    scopeEl.textContent = "Loading zoning polygons…";
    return;
  }
  const total = snapshot.allFeatures.length;
  const filteredTotal = snapshot.features.length;
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : filteredTotal;
  const totalSqMi = visible.reduce(
    (sum, f) => sum + Number((f.properties as Partial<ZoningProperties>)?.area_sq_mi ?? 0),
    0,
  );
  const avgSqMi = visible.length > 0 ? totalSqMi / visible.length : 0;
  const countLabel =
    inViewCount !== total
      ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
      : `${total.toLocaleString()} loaded`;
  scopeEl.textContent = visible.length > 0 ? `${countLabel} · avg ${avgSqMi.toFixed(2)} sq mi` : countLabel;
}

function appendFeaturedMessage(listEl: HTMLUListElement, text: string): void {
  const li = document.createElement("li");
  li.className = "featured-empty";
  li.textContent = text;
  listEl.append(li);
}

function createFeaturedHead(
  props: Partial<ZoningProperties>,
  colors: ReturnType<typeof landUseColorsFor>,
): HTMLDivElement {
  const head = document.createElement("div");
  head.className = "featured-item-head";
  const swatch = document.createElement("span");
  swatch.className = "featured-swatch";
  swatch.style.background = colors[props.land_use ?? "Interim & Road"];
  swatch.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "featured-item-name";
  name.textContent = String(props.zone_dist ?? "Unclassified");
  head.append(swatch, name);
  return head;
}

function createFeaturedItem(
  exploration: HonuaExplorationElement,
  feature: Feature<Geometry | null, GeoJsonProperties>,
  ctx: { readonly colors: ReturnType<typeof landUseColorsFor>; readonly selectedId: unknown },
): HTMLLIElement {
  const props = (feature.properties ?? {}) as Partial<ZoningProperties>;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "featured-item";
  if (ctx.selectedId !== undefined && props.id === ctx.selectedId) {
    btn.setAttribute("aria-current", "true");
  }
  const meta = document.createElement("div");
  meta.className = "featured-item-meta";
  meta.textContent = `${props.area_acres_label ?? "—"} · ${props.cp_area ?? "—"}`;
  btn.append(createFeaturedHead(props, ctx.colors), meta);
  btn.addEventListener("click", () => {
    exploration.context.flyToFeature(feature, { zoom: 13.2, duration: 450 });
    exploration.context.openDrawer(feature);
  });
  li.append(btn);
  return li;
}

export function renderScopeAndFeatured(exploration: HonuaExplorationElement): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-featured-list]");
  const countEl = document.querySelector<HTMLElement>("[data-featured-count]");
  if (!listEl || !countEl) return;

  const snapshot = exploration.context.getSnapshot();
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  updateScopeSummary(exploration, visible);
  visible.sort((a, b) => {
    const pa = (a.properties ?? {}) as Partial<ZoningProperties>;
    const pb = (b.properties ?? {}) as Partial<ZoningProperties>;
    return (pb.area_acres ?? 0) - (pa.area_acres ?? 0);
  });

  countEl.textContent = visible.length.toLocaleString();
  listEl.replaceChildren();
  if (snapshot.loading) {
    appendFeaturedMessage(listEl, "Loading districts…");
    return;
  }
  if (visible.length === 0) {
    appendFeaturedMessage(listEl, "No zoning districts match the current filters or view.");
    return;
  }
  const colors = landUseColorsFor(exploration.getAttribute("theme"));
  const selectedId = snapshot.selectedFeature?.properties?.id;
  for (const feature of visible.slice(0, 8)) {
    listEl.append(createFeaturedItem(exploration, feature, { colors, selectedId }));
  }
}
