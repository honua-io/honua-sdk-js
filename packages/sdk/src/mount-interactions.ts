import type { Feature } from "geojson";
import { fromDrawnFeature } from "./drawn-feature.js";
import type { HonuaEventBus } from "./events.js";
import { escapeHtml } from "./redaction.js";
import type { HonuaMapLike, MountOptions, PopupConfig } from "./types.js";

function lookupProperty(feature: Feature, key: string): unknown {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  if (Object.hasOwn(props, key)) return props[key];
  const lower = key.toLowerCase();
  const match = Object.keys(props).find((name) => name.toLowerCase() === lower);
  if (match !== undefined) return props[match];
  return lower === "id" ? feature.id : undefined;
}

function interpolateTemplate(template: string, feature: Feature): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of template.matchAll(/\{([A-Za-z0-9_.-]+)\}/g)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push(escapeHtml(template.slice(cursor, index)));
    const raw = lookupProperty(feature, match[1]);
    parts.push(escapeHtml(raw ?? ""));
    cursor = index + match[0].length;
  }
  if (cursor < template.length) parts.push(escapeHtml(template.slice(cursor)));
  return parts.join("");
}

function popupEntries(
  popup: PopupConfig | "auto",
  props: Record<string, unknown>,
): readonly { readonly label: string; readonly key: string }[] {
  if (popup !== "auto" && popup.fieldInfos?.length) {
    return popup.fieldInfos
      .filter((info) => info.visible !== false)
      .map((info) => ({ label: info.label || info.fieldName, key: info.fieldName }));
  }
  const fields = popup !== "auto" && popup.fields ? popup.fields : Object.keys(props);
  return fields.map((field) => ({ label: field, key: field }));
}

function renderPopupRows(popup: PopupConfig | "auto", feature: Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return popupEntries(popup, props)
    .map(({ label, key }) => {
      const val = lookupProperty(feature, key);
      return `<div class="honua-popup-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(val ?? "")}</dd></div>`;
    })
    .join("");
}

function renderPopupHtml(
  popup: "auto" | string | PopupConfig | ((feature: Feature) => string),
  feature: Feature,
): string {
  if (typeof popup === "function") return popup(feature);
  if (typeof popup === "string" && popup !== "auto") {
    return `<div class="honua-popup">${interpolateTemplate(popup, feature)}</div>`;
  }
  const titleText = popup === "auto" || !popup.title ? "" : interpolateTemplate(popup.title, feature);
  const title = titleText ? `<strong class="honua-popup-title">${titleText}</strong>` : "";
  const description =
    popup !== "auto" && popup.descriptionTemplate
      ? `<div class="honua-popup-description">${interpolateTemplate(popup.descriptionTemplate, feature)}</div>`
      : "";
  const rows = renderPopupRows(popup, feature);
  const fields = rows ? `<dl class="honua-popup-fields">${rows}</dl>` : "";
  return `<div class="honua-popup">${title}${description}${fields}</div>`;
}

function renderTooltipHtml(tooltip: string | ((feature: Feature) => string), feature: Feature): string {
  if (typeof tooltip === "function") {
    return tooltip(feature);
  }
  return `<div class="honua-tooltip">${interpolateTemplate(tooltip, feature)}</div>`;
}

/** A popup that closes itself on a click also closes right after a click on a feature has opened it again. */
const createPopup = (maplibre: any, options: { readonly closeButton: boolean }) =>
  typeof maplibre.Popup === "function" ? new maplibre.Popup({ ...options, closeOnClick: false }) : null;

type OriginalLookup = (drawn: Feature) => Feature | undefined;

function foundFeature(event: any, originalOf?: OriginalLookup): Feature | undefined {
  const drawn = event?.features?.[0] as Feature | undefined;
  if (!drawn) return undefined;
  return originalOf?.(drawn) ?? fromDrawnFeature(drawn);
}

function layerHandlers(
  {
    map,
    bus,
    sourceId,
    originalOf,
  }: { map: HonuaMapLike; bus: HonuaEventBus; sourceId: string; originalOf?: OriginalLookup },
  maplibre: any,
  { popup, tooltip }: Pick<MountOptions, "popup" | "tooltip">,
) {
  const activePopup = popup ? createPopup(maplibre, { closeButton: true }) : null;
  const activeTooltip = tooltip ? createPopup(maplibre, { closeButton: false }) : null;
  return {
    onClick(ev: any) {
      const feature = foundFeature(ev, originalOf);
      if (!feature) return;
      bus.emit("feature.selected", { feature, sourceId }, { sourceId });
      if (popup && activePopup && ev.lngLat) {
        activePopup.setLngLat(ev.lngLat).setHTML(renderPopupHtml(popup, feature)).addTo(map);
      }
    },
    onMove(ev: any) {
      const feature = foundFeature(ev, originalOf);
      if (!feature) return;
      bus.emit("feature.hovered", { feature, sourceId }, { sourceId });
      if (tooltip && activeTooltip && ev.lngLat) {
        activeTooltip.setLngLat(ev.lngLat).setHTML(renderTooltipHtml(tooltip, feature)).addTo(map);
      }
    },
    closePopup: () => void activePopup?.remove?.(),
    onLeave() {
      bus.emit("feature.hovered", { feature: null, sourceId }, { sourceId });
      activeTooltip?.remove?.();
    },
    dispose() {
      activePopup?.remove?.();
      activeTooltip?.remove?.();
    },
  };
}

export function layerInteractions(map: HonuaMapLike, maplibre: any, bus: HonuaEventBus) {
  return function attachLayerInteractions(
    layer: { readonly sourceId: string; readonly layerIds: readonly string[]; readonly originalOf?: OriginalLookup },
    layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
  ): Array<() => void> {
    const { sourceId, layerIds, originalOf } = layer;
    const localCleanups: Array<() => void> = [];
    if (typeof map.on !== "function" || layerIds.length === 0) return localCleanups;

    const target = { map, bus, sourceId, originalOf };
    const { onClick, closePopup, onMove, onLeave, dispose } = layerHandlers(target, maplibre, layerOpts);
    if (layerOpts.popup) {
      // The map calls its handlers in this order, so a click on a feature opens the popup after this has closed it.
      map.on("click", closePopup);
      localCleanups.push(() => map.off?.("click", closePopup));
    }
    // One handler for all layers of the source: its area and its outline report a feature once.
    const handlers = { click: onClick, mousemove: onMove, mouseleave: onLeave };
    for (const [type, handler] of Object.entries(handlers)) {
      map.on(type, layerIds, handler);
      localCleanups.push(() => map.off?.(type, layerIds, handler));
    }
    localCleanups.push(dispose);
    return localCleanups;
  };
}
