import type { BBox, Feature, FeatureCollection, Geometry } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { createEventBus } from "./events.js";
import { computeFeaturesBBox } from "./filter.js";
import { ensurePMTilesProtocol } from "./pmtiles.js";
import { escapeHtml } from "./redaction.js";
import { buildVisualizationLayers, isVisualizationPreset, resolveBasemapStyle } from "./style.js";
import type {
  FilterExpr,
  HonuaQuery,
  HonuaSource,
  MountOptions,
  MountedMap,
  PopupConfig,
  SourceLocator,
  VisualizationPreset,
} from "./types.js";

function isHonuaSource(value: unknown): value is HonuaSource<any> {
  return typeof value === "object" && value !== null && typeof (value as HonuaSource<any>).query === "function";
}

export function interpolateTemplate(template: string, feature: Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_match, key: string) => {
    const raw = key === "id" && !Object.hasOwn(props, "id") ? feature.id : props[key];
    return escapeHtml(raw ?? "");
  });
}

export function renderPopupHtml(
  popup: string | PopupConfig | ((feature: Feature) => string),
  feature: Feature,
): string {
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

export function renderTooltipHtml(tooltip: string | ((feature: Feature) => string), feature: Feature): string {
  if (typeof tooltip === "function") {
    return tooltip(feature);
  }
  return `<div class="honua-tooltip">${interpolateTemplate(tooltip, feature)}</div>`;
}

async function resolveMapLibre(override?: unknown): Promise<any> {
  const candidate = override ?? (await import("maplibre-gl").catch(() => null));
  const resolved = (candidate as any)?.default ?? candidate;
  if (!resolved || typeof resolved.Map !== "function") {
    throw new HonuaValidationError(
      'Unable to resolve MapLibre GL. Install optional peer "maplibre-gl" or pass `options.maplibre`.',
    );
  }
  return resolved;
}

function resolveContainer(target: string | HTMLElement): HTMLElement {
  if (typeof target !== "string") return target;
  if (typeof document === "undefined") {
    throw new HonuaValidationError(`Cannot resolve selector "${target}" outside a DOM environment`);
  }
  const el = document.querySelector(target) ?? document.getElementById(target.replace(/^#/, ""));
  if (!el) {
    throw new HonuaValidationError(`Map mount target "${target}" not found in document`);
  }
  return el as HTMLElement;
}

function waitForMapLoad(map: any, signal?: AbortSignal): Promise<void> {
  if (typeof map.loaded === "function" && map.loaded()) return Promise.resolve();
  if (typeof map.isStyleLoaded === "function" && map.isStyleLoaded()) return Promise.resolve();
  if (typeof map.once !== "function") return Promise.resolve();

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HonuaValidationError("Map mount aborted"));
      return;
    }
    const onLoad = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      if (typeof map.off === "function") map.off("load", onLoad);
      reject(new HonuaValidationError("Map mount aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    map.once("load", onLoad);
  });
}

function resolvePreset(options: Pick<MountOptions, "style" | "visualization">): VisualizationPreset | undefined {
  if (options.visualization) return options.visualization;
  if (isVisualizationPreset(options.style)) return options.style;
  return undefined;
}

export async function mountMap(
  target: string | HTMLElement,
  options: MountOptions,
  resolveSource: (locator: string | SourceLocator | HonuaSource<any>) => Promise<HonuaSource<any>>,
): Promise<MountedMap> {
  const maplibre = await resolveMapLibre(options.maplibre);
  const container = resolveContainer(target);
  const primarySource = isHonuaSource(options.source) ? options.source : await resolveSource(options.source);
  const bus = createEventBus();

  if (primarySource.protocol === "pmtiles") {
    await ensurePMTilesProtocol(maplibre);
  }

  const mapStyle =
    options.style && !isVisualizationPreset(options.style) ? options.style : resolveBasemapStyle(options.basemap);

  const map = new maplibre.Map({
    container,
    style: mapStyle,
    ...(options.center ? { center: options.center } : {}),
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
  });

  const cleanups: Array<() => void> = [];
  const mountedSources = new Map<string, { source: HonuaSource<any>; baseQuery: HonuaQuery; layerIds: string[] }>();

  async function mountSingleSource(
    source: HonuaSource<any>,
    layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
    isPrimary: boolean,
  ): Promise<string> {
    const sourceId = source.id;
    const preset = resolvePreset(layerOpts);
    const layerIds: string[] = [];

    if (source.protocol === "pmtiles" && source.url) {
      await ensurePMTilesProtocol(maplibre);
      if (typeof map.addSource === "function" && !map.getSource?.(sourceId)) {
        map.addSource(sourceId, { type: "vector", url: `pmtiles://${source.url}` });
      }
      if (typeof map.addLayer === "function") {
        const lid = `${sourceId}-vector`;
        map.addLayer({
          id: lid,
          type: "fill",
          source: sourceId,
          "source-layer": sourceId,
          paint: { "fill-color": "#0ea5e9", "fill-opacity": 0.4 },
        });
        layerIds.push(lid);
      }
      mountedSources.set(sourceId, { source, baseQuery: {}, layerIds });
      return sourceId;
    }

    if (source.protocol === "cog" && source.url) {
      if (typeof map.addSource === "function" && !map.getSource?.(sourceId)) {
        map.addSource(sourceId, { type: "raster", tiles: [source.url], tileSize: 256 });
      }
      if (typeof map.addLayer === "function") {
        const lid = `${sourceId}-raster`;
        map.addLayer({ id: lid, type: "raster", source: sourceId });
        layerIds.push(lid);
      }
      mountedSources.set(sourceId, { source, baseQuery: {}, layerIds });
      return sourceId;
    }

    const viewportLimit = typeof layerOpts.viewportQuery === "object" ? layerOpts.viewportQuery.limit : undefined;
    const baseQuery: HonuaQuery = {
      ...layerOpts.query,
      ...(layerOpts.limit !== undefined
        ? { limit: layerOpts.limit }
        : viewportLimit !== undefined
          ? { limit: viewportLimit }
          : {}),
    };

    const result = await source.query(baseQuery, { signal: layerOpts.signal });
    const fc: FeatureCollection = { type: "FeatureCollection", features: result.features };

    const clusterOpts =
      preset?.kind === "cluster"
        ? { cluster: true, clusterRadius: preset.radius ?? 50, clusterMaxZoom: preset.maxZoom ?? 14 }
        : {};

    if (typeof map.addSource === "function" && !map.getSource?.(sourceId)) {
      map.addSource(sourceId, { type: "geojson", data: fc, ...clusterOpts });
    } else if (typeof map.getSource === "function") {
      map.getSource(sourceId)?.setData?.(fc);
    }

    const layers = buildVisualizationLayers(sourceId, preset);
    for (const layerSpec of layers) {
      if (typeof map.addLayer === "function") {
        map.addLayer(layerSpec);
        layerIds.push(String(layerSpec.id));
      }
    }

    // Auto-fit to source extent when caller omitted center & zoom on primary source
    if (isPrimary && !options.center && options.zoom === undefined && typeof map.fitBounds === "function") {
      const bbox = computeFeaturesBBox(result.features);
      if (bbox) {
        map.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          { padding: 36, maxZoom: 15, duration: 0 },
        );
      }
    }

    // Attach click popup & selection event
    if (typeof map.on === "function" && layerIds.length > 0) {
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
        cleanups.push(() => map.off?.("click", lid, onClick));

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
          cleanups.push(() => {
            map.off?.("mousemove", lid, onMove);
            map.off?.("mouseleave", lid, onLeave);
          });
        }
      }

      if (activePopup) cleanups.push(() => activePopup.remove?.());
      if (activeTooltip) cleanups.push(() => activeTooltip.remove?.());
    }

    // Optional viewport query refresh on moveend
    if (layerOpts.viewportQuery && typeof map.on === "function") {
      const debounceMs =
        typeof layerOpts.viewportQuery === "object" ? (layerOpts.viewportQuery.debounceMs ?? 200) : 200;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onMoveEnd = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(async () => {
          const bounds = map.getBounds?.();
          if (!bounds) return;
          const sw = bounds.getSouthWest?.();
          const ne = bounds.getNorthEast?.();
          if (!sw || !ne) return;
          const bbox: BBox = [sw.lng, sw.lat, ne.lng, ne.lat];
          try {
            const next = await source.query({ ...baseQuery, bbox }, { signal: layerOpts.signal });
            map.getSource?.(sourceId)?.setData?.({ type: "FeatureCollection", features: next.features });
          } catch {
            // ignore transient viewport refresh cancellation
          }
        }, debounceMs);
      };
      map.on("moveend", onMoveEnd);
      cleanups.push(() => {
        if (timer) clearTimeout(timer);
        map.off?.("moveend", onMoveEnd);
      });
    }

    mountedSources.set(sourceId, { source, baseQuery, layerIds });
    return sourceId;
  }

  const ready = waitForMapLoad(map, options.signal).then(async () => {
    await mountSingleSource(primarySource, options, true);
    bus.emit("map.ready", { sourceId: primarySource.id }, { sourceId: primarySource.id });
  });

  await ready;

  let disposed = false;

  const mounted: MountedMap = {
    get map() {
      return map;
    },
    ready,
    sourceId: primarySource.id,

    async addLayer(nextSource, layerOpts = {}) {
      const resolved = isHonuaSource(nextSource) ? nextSource : await resolveSource(nextSource);
      return mountSingleSource(resolved, layerOpts, false);
    },

    setFeatures(features, targetSourceId = primarySource.id) {
      const fc: FeatureCollection = Array.isArray(features)
        ? { type: "FeatureCollection", features: features as Feature<Geometry>[] }
        : (features as FeatureCollection);
      map.getSource?.(targetSourceId)?.setData?.(fc);
    },

    async setFilter(expr: FilterExpr | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;
      const query: HonuaQuery = expr ? { ...entry.baseQuery, filter: expr } : { ...entry.baseQuery, filter: undefined };
      const result = await entry.source.query(query);
      map.getSource?.(targetSourceId)?.setData?.({ type: "FeatureCollection", features: result.features });
    },

    fitBounds(bbox: BBox, fitOpts) {
      map.fitBounds?.(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        { padding: fitOpts?.padding ?? 36, maxZoom: fitOpts?.maxZoom ?? 16 },
      );
    },

    on(topic, handler, subOpts) {
      return bus.on(topic, handler, subOpts);
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of cleanups.splice(0)) {
        try {
          fn();
        } catch {
          // ignore cleanup failure
        }
      }
      bus.clear();
      mountedSources.clear();
      map.remove?.();
    },

    async [Symbol.asyncDispose]() {
      await this.dispose();
    },
  };

  return mounted;
}
