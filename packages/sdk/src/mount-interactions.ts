import type { Feature } from "geojson";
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

export function layerInteractions(map: HonuaMapLike, maplibre: any, bus: HonuaEventBus) {
  return function attachLayerInteractions(
    sourceId: string,
    layerIds: readonly string[],
    layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
  ): Array<() => void> {
    const localCleanups: Array<() => void> = [];
    if (typeof map.on !== "function" || layerIds.length === 0) return localCleanups;

    const activePopup = typeof maplibre.Popup === "function" ? new maplibre.Popup({ closeButton: true }) : null;
    const activeTooltip =
      layerOpts.tooltip && typeof maplibre.Popup === "function"
        ? new maplibre.Popup({ closeButton: false, closeOnClick: false })
        : null;

    for (const lid of layerIds) {
      const onClick = (ev: any) => {
        const feature = ev?.features?.[0] as Feature | undefined;
        if (!feature) return;
        bus.emit("feature.selected", { feature, sourceId }, { sourceId });
        if (layerOpts.popup && activePopup && ev.lngLat) {
          activePopup.setLngLat(ev.lngLat).setHTML(renderPopupHtml(layerOpts.popup, feature)).addTo(map);
        }
      };
      map.on("click", lid, onClick);
      localCleanups.push(() => map.off?.("click", lid, onClick));

      if (layerOpts.tooltip) {
        const onMove = (ev: any) => {
          const feature = ev?.features?.[0] as Feature | undefined;
          if (!feature) return;
          bus.emit("feature.hovered", { feature, sourceId }, { sourceId });
          if (activeTooltip && ev.lngLat) {
            activeTooltip.setLngLat(ev.lngLat).setHTML(renderTooltipHtml(layerOpts.tooltip!, feature)).addTo(map);
          }
        };
        const onLeave = () => {
          bus.emit("feature.hovered", { feature: null, sourceId }, { sourceId });
          activeTooltip?.remove?.();
        };
        map.on("mousemove", lid, onMove);
        map.on("mouseleave", lid, onLeave);
        localCleanups.push(() => {
          map.off?.("mousemove", lid, onMove);
          map.off?.("mouseleave", lid, onLeave);
        });
      }
    }

    if (activePopup) localCleanups.push(() => activePopup.remove?.());
    if (activeTooltip) localCleanups.push(() => activeTooltip.remove?.());
    return localCleanups;
  };
}
