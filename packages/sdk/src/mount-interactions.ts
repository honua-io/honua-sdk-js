import type { Feature } from "geojson";
import { fromDrawnFeature } from "./drawn-feature.js";
import type { HonuaEventBus } from "./events.js";
import { escapeHtml } from "./redaction.js";
import type { HonuaMapLike, MountOptions, PopupConfig } from "./types.js";

function interpolateTemplate(template: string, feature: Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_match, key: string) => {
    const raw = key === "id" && !Object.hasOwn(props, "id") ? feature.id : props[key];
    return escapeHtml(raw ?? "");
  });
}

function renderPopupHtml(popup: string | PopupConfig | ((feature: Feature) => string), feature: Feature): string {
  if (typeof popup === "function") {
    return popup(feature);
  }
  if (typeof popup === "string") {
    return `<div class="honua-popup">${interpolateTemplate(popup, feature)}</div>`;
  }
  const title = interpolateTemplate(popup.title, feature);
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const fields = popup.fields ?? Object.keys(props);
  const rows = fields
    .map((field) => {
      const val = props[field];
      return `<div class="honua-popup-row"><dt>${escapeHtml(field)}</dt><dd>${escapeHtml(val ?? "")}</dd></div>`;
    })
    .join("");
  return `<div class="honua-popup"><strong class="honua-popup-title">${title}</strong>${rows ? `<dl class="honua-popup-fields">${rows}</dl>` : ""}</div>`;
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

function foundFeature(event: any): Feature | undefined {
  const drawn = event?.features?.[0] as Feature | undefined;
  return drawn && fromDrawnFeature(drawn);
}

function layerHandlers(
  { map, bus, sourceId }: { map: HonuaMapLike; bus: HonuaEventBus; sourceId: string },
  maplibre: any,
  { popup, tooltip }: Pick<MountOptions, "popup" | "tooltip">,
) {
  const activePopup = popup ? createPopup(maplibre, { closeButton: true }) : null;
  const activeTooltip = tooltip ? createPopup(maplibre, { closeButton: false }) : null;
  return {
    onClick(ev: any) {
      const feature = foundFeature(ev);
      if (!feature) return;
      bus.emit("feature.selected", { feature, sourceId }, { sourceId });
      if (popup && activePopup && ev.lngLat) {
        activePopup.setLngLat(ev.lngLat).setHTML(renderPopupHtml(popup, feature)).addTo(map);
      }
    },
    onMove(ev: any) {
      const feature = foundFeature(ev);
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
    sourceId: string,
    layerIds: readonly string[],
    layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
  ): Array<() => void> {
    const localCleanups: Array<() => void> = [];
    if (typeof map.on !== "function" || layerIds.length === 0) return localCleanups;

    const target = { map, bus, sourceId };
    const { onClick, closePopup, onMove, onLeave, dispose } = layerHandlers(target, maplibre, layerOpts);
    if (layerOpts.popup) {
      // The map calls its handlers in this order, so a click on a feature opens the popup after this has closed it.
      map.on("click", closePopup);
      localCleanups.push(() => map.off?.("click", closePopup));
    }
    for (const lid of layerIds) {
      map.on("click", lid, onClick);
      localCleanups.push(() => map.off?.("click", lid, onClick));
      if (layerOpts.tooltip) {
        map.on("mousemove", lid, onMove);
        map.on("mouseleave", lid, onLeave);
        localCleanups.push(() => {
          map.off?.("mousemove", lid, onMove);
          map.off?.("mouseleave", lid, onLeave);
        });
      }
    }
    localCleanups.push(dispose);
    return localCleanups;
  };
}
