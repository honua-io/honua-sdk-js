import type { BBox } from "geojson";
import { computeFeaturesBBox } from "../filter.js";
import { escapeHtml } from "../redaction.js";
import type { QueryFeature } from "../types.js";
import type { StoredValue } from "./stored-values.js";

export interface TocLegendItem {
  readonly label: string;
  readonly color: string;
  readonly value?: StoredValue;
}

export interface TocLayerInput {
  readonly id: string;
  readonly label: string;
  readonly visible: boolean;
  readonly color?: string;
  readonly kind?: "primary" | "overlay" | "context" | "zone";
  readonly features?: readonly QueryFeature[];
  readonly legendItems?: readonly TocLegendItem[];
  readonly group?: string;
  readonly opacity?: number;
  readonly description?: string;
}

export interface TocLayerItem {
  readonly layer: TocLayerInput;
  readonly index: number;
  readonly count: number;
  readonly opacity: number;
}

export interface TocGroupSection {
  readonly name: string | null;
  readonly layers: readonly TocLayerItem[];
  readonly visibleCount: number;
  readonly totalCount: number;
}

export interface TocIcons {
  readonly eye: string;
  readonly eyeOff: string;
  readonly fit: string;
  readonly chev: string;
}

export interface TocRenderOptions {
  readonly primaryCount: number;
  readonly query?: string;
  readonly allowReorder?: boolean;
  readonly allowZoom?: boolean;
  readonly showOpacity?: boolean;
  readonly collapsedGroups?: ReadonlySet<string>;
  readonly expandedLayers?: ReadonlySet<string>;
  readonly icons: TocIcons;
}

export function clampLayerOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) return 1;
  return Math.max(0, Math.min(1, opacity));
}

export function reorderLayerList<T extends { readonly id: string }>(
  layers: readonly T[],
  layerId: string,
  toIndex: number,
): T[] | null {
  const fromIndex = layers.findIndex((layer) => layer.id === layerId);
  if (fromIndex < 0 || layers.length <= 1) return null;
  const target = Math.max(0, Math.min(layers.length - 1, Math.round(toIndex)));
  if (target === fromIndex) return null;
  const next = [...layers];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(target, 0, moved);
  return next;
}

export function computeLayerFeaturesBBox(layer: TocLayerInput, primaryFeatures: readonly QueryFeature[]): BBox | null {
  const source = layer.kind === "primary" ? primaryFeatures : (layer.features ?? []);
  return source.length ? computeFeaturesBBox(source) : null;
}

function matchesTocQuery(layer: TocLayerInput, needle: string): boolean {
  if (!needle) return true;
  const hay = `${layer.label} ${layer.group ?? ""} ${layer.description ?? ""} ${layer.id}`.toLowerCase();
  return hay.includes(needle);
}

function toTocSection(name: string | null, groupItems: readonly TocLayerItem[]): TocGroupSection {
  return {
    name,
    layers: groupItems,
    visibleCount: groupItems.filter((item) => item.layer.visible).length,
    totalCount: groupItems.length,
  };
}

export function buildTocSections(
  layers: readonly TocLayerInput[],
  options?: { readonly primaryCount?: number; readonly query?: string },
): { readonly hasGroups: boolean; readonly sections: readonly TocGroupSection[] } {
  const primaryCount = options?.primaryCount ?? 0;
  const needle = (options?.query ?? "").trim().toLowerCase();
  const hasGroups = layers.some((layer) => Boolean(layer.group?.trim()));
  const items: TocLayerItem[] = [];
  layers.forEach((layer, index) => {
    if (!matchesTocQuery(layer, needle)) return;
    items.push({
      layer,
      index,
      count: layer.kind === "primary" ? primaryCount : (layer.features?.length ?? 0),
      opacity: clampLayerOpacity(layer.opacity ?? 1),
    });
  });
  if (!hasGroups) {
    return { hasGroups: false, sections: items.length ? [toTocSection(null, items)] : [] };
  }
  const buckets = new Map<string | null, TocLayerItem[]>();
  for (const item of items) {
    const key = item.layer.group?.trim() || null;
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }
  return {
    hasGroups: true,
    sections: [...buckets.entries()].map(([name, groupItems]) => toTocSection(name, groupItems)),
  };
}

export function buildTocStructKey(
  layers: readonly TocLayerInput[],
  options: {
    readonly primaryCount: number;
    readonly query: string;
    readonly collapsedGroups: ReadonlySet<string>;
    readonly expandedLayers: ReadonlySet<string>;
    readonly allowReorder: boolean;
    readonly allowZoom?: boolean;
    readonly showOpacity: boolean;
  },
): string {
  const layerSig = layers
    .map((l) => {
      const cnt = l.kind === "primary" ? options.primaryCount : (l.features?.length ?? 0);
      const leg = l.legendItems?.map((i) => `${i.label}:${i.color}`).join("|") ?? "";
      return `${l.id}\u001f${l.label}\u001f${l.visible ? 1 : 0}\u001f${l.group ?? ""}\u001f${l.color ?? ""}\u001f${l.description ?? ""}\u001f${cnt}\u001f${leg}`;
    })
    .join("\u001e");
  const col = [...options.collapsedGroups].sort().join(",");
  const exp = [...options.expandedLayers].sort().join(",");
  const zoomFlag = options.allowZoom === false ? 0 : 1;
  return `${options.query}\u001d${options.allowReorder ? 1 : 0}\u001d${zoomFlag}\u001d${options.showOpacity ? 1 : 0}\u001d${col}\u001d${exp}\u001d${layerSig}`;
}

function renderTocOpacityHtml(item: TocLayerItem): string {
  const id = escapeHtml(item.layer.id);
  const pct = Math.round(item.opacity * 100);
  return `<div class="honua-toc-opacity"><span class="honua-panel-meta">Opacity</span><input type="range" class="honua-range" min="0" max="100" step="1" value="${pct}" data-layer-opacity="${id}" aria-label="${escapeHtml(item.layer.label)} opacity"/><span class="honua-toc-pct" data-opacity-readout="${id}">${pct}%</span></div>`;
}

function renderTocDetailsHtml(item: TocLayerItem, opacityHtml: string): string {
  const { layer } = item;
  const id = escapeHtml(layer.id);
  const desc = layer.description ? `<p class="honua-toc-desc">${escapeHtml(layer.description)}</p>` : "";
  const swatches = layer.legendItems?.length
    ? layer.legendItems
        .map(
          (entry) =>
            `<span class="honua-legend-entry"><span class="honua-swatch" style="background:${escapeHtml(entry.color)}"></span><span>${escapeHtml(entry.label)}</span></span>`,
        )
        .join("")
    : `<span class="honua-legend-entry"><span class="honua-swatch" style="background:${escapeHtml(layer.color ?? "#0b7285")}"></span><span>${escapeHtml(layer.label)}</span></span>`;
  return `<div class="honua-toc-details" data-layer-details="${id}">${desc}${opacityHtml}<div class="honua-toc-legend">${swatches}</div></div>`;
}

function renderTocRowHtml(
  item: TocLayerItem,
  total: number,
  options: {
    readonly allowReorder: boolean;
    readonly allowZoom: boolean;
    readonly showOpacity: boolean;
    readonly expanded: boolean;
    readonly icons: TocIcons;
  },
): string {
  const { layer, index, count } = item;
  const id = escapeHtml(layer.id);
  const label = escapeHtml(layer.label);
  const visLabel = `${layer.visible ? "Hide" : "Show"} ${label}`;
  const moveBtns = options.allowReorder
    ? `<button type="button" class="honua-toc-btn" data-layer-move="up" data-layer-target="${id}" aria-label="Move ${label} up" title="Move up"${index === 0 ? " disabled" : ""}>${options.icons.chev}</button><button type="button" class="honua-toc-btn" data-layer-move="down" data-layer-target="${id}" aria-label="Move ${label} down" title="Move down"${index >= total - 1 ? " disabled" : ""}>${options.icons.chev}</button>`
    : "";
  const countHtml = count > 0 ? `<span class="honua-panel-meta">${count}</span>` : "";
  const details = options.expanded
    ? renderTocDetailsHtml(item, options.showOpacity ? renderTocOpacityHtml(item) : "")
    : "";
  const zoomDisabled = !options.allowZoom || count === 0 ? " disabled" : "";
  return `<div class="honua-toc-item${layer.visible ? "" : " is-hidden"}" data-toc-layer="${id}" data-layer-index="${index}"${options.allowReorder ? ' draggable="true"' : ""}><div class="honua-layer-row"><button type="button" class="honua-toc-btn honua-toc-exp" data-layer-expand="${id}" aria-expanded="${options.expanded}" aria-label="Toggle ${label} details">${options.icons.chev}</button><input type="checkbox" class="honua-sr-only" data-layer-id="${id}"${layer.visible ? " checked" : ""} tabindex="-1" aria-hidden="true"/><button type="button" class="honua-toc-btn honua-toc-eye" data-layer-toggle="${id}" aria-pressed="${layer.visible}" aria-label="${visLabel}" title="${visLabel}">${layer.visible ? options.icons.eye : options.icons.eyeOff}</button><button type="button" class="honua-toc-main" data-layer-expand="${id}"><span class="honua-swatch" style="background:${escapeHtml(layer.color ?? "#0b7285")}"></span><span class="honua-toc-name">${label}</span>${countHtml}</button><span class="honua-toc-actions"><button type="button" class="honua-toc-btn" data-layer-zoom="${id}" aria-label="Zoom to ${label}" title="Zoom to layer"${zoomDisabled}>${options.icons.fit}</button>${moveBtns}</span></div>${details}</div>`;
}

export function renderTocBodyHtml(layers: readonly TocLayerInput[], options: TocRenderOptions): string {
  if (!layers.length) return `<div class="honua-empty">No layers registered.</div>`;
  const { sections } = buildTocSections(layers, { primaryCount: options.primaryCount, query: options.query });
  if (!sections.length) return `<div class="honua-empty">No matching layers.</div>`;
  const allowReorder = Boolean(options.allowReorder) && layers.length > 1;
  const allowZoom = options.allowZoom ?? true;
  const showOpacity = options.showOpacity ?? true;
  const collapsed = options.collapsedGroups;
  const expanded = options.expandedLayers;
  return sections
    .map((section) => {
      const rows = section.layers
        .map((item) =>
          renderTocRowHtml(item, layers.length, {
            allowReorder,
            allowZoom,
            showOpacity,
            expanded: Boolean(expanded?.has(item.layer.id)),
            icons: options.icons,
          }),
        )
        .join("");
      if (!section.name) return `<div class="honua-toc-ungrouped">${rows}</div>`;
      const gName = escapeHtml(section.name);
      const isCol = Boolean(collapsed?.has(section.name));
      const anyVis = section.visibleCount > 0;
      const gVisLabel = `${anyVis ? "Hide" : "Show"} ${gName} group`;
      return `<div class="honua-toc-group" data-layer-group="${gName}"><div class="honua-toc-group-head"><button type="button" class="honua-toc-group-btn" data-group-collapse="${gName}" aria-expanded="${!isCol}"><span class="honua-toc-chev">${options.icons.chev}</span><span class="honua-toc-group-name">${gName}</span><span class="honua-panel-meta">${section.visibleCount}/${section.totalCount}</span></button><button type="button" class="honua-toc-btn honua-toc-eye" data-group-toggle="${gName}" aria-pressed="${anyVis}" aria-label="${gVisLabel}" title="${gVisLabel}">${anyVis ? options.icons.eye : options.icons.eyeOff}</button></div><div class="honua-toc-group-body"${isCol ? " hidden" : ""}>${rows}</div></div>`;
    })
    .join("");
}
