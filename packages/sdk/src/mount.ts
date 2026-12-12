import type { BBox, Feature, FeatureCollection, Geometry } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { createEventBus } from "./events.js";
import { computeFeaturesBBox } from "./filter.js";
import { escapeHtml } from "./redaction.js";
import {
  MAX_QUALITATIVE_CATEGORIES,
  buildVisualizationLayers,
  isVisualizationPreset,
  resolveBasemapStyle,
  resolvePalette,
} from "./style.js";
import type {
  FilterExpr,
  HonuaMapLike,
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

function ensureMapLibreWorkerUrl(maplibre: {
  getWorkerUrl?: () => string;
  setWorkerUrl?: (url: string) => void;
}): void {
  if (typeof maplibre.setWorkerUrl !== "function") return;
  if (typeof maplibre.getWorkerUrl === "function" && maplibre.getWorkerUrl()) return;
  try {
    const workerUrl = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;
    if (workerUrl && /^(?:https?:|blob:|data:|\/)/.test(workerUrl)) {
      maplibre.setWorkerUrl(workerUrl);
    }
  } catch {
    // Ignore when bundler/runtime does not expose separate maplibre-gl v6 worker asset.
  }
}

async function resolveMapLibre(override?: unknown): Promise<any> {
  const candidate = override ?? (await import("maplibre-gl").catch(() => null));
  const resolved = (candidate as any)?.default ?? candidate;
  if (!resolved || typeof resolved.Map !== "function") {
    throw new HonuaValidationError(
      'Unable to resolve MapLibre GL. Install optional peer "maplibre-gl" or pass `options.maplibre`.',
    );
  }
  ensureMapLibreWorkerUrl(resolved);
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

function findFirstLabelLayerId(map: HonuaMapLike): string | undefined {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return undefined;
  let afterIdx = -1;
  for (let i = 0; i < layers.length; i += 1) {
    const l = layers[i];
    if (!l || typeof l.id !== "string" || l.id.startsWith("honua-")) continue;
    const sl = typeof l["source-layer"] === "string" ? l["source-layer"] : "";
    if (
      l.type === "fill-extrusion" ||
      ((l.type === "fill" || l.type === "line") && /building/i.test(`${l.id} ${sl}`))
    ) {
      afterIdx = i;
    }
  }
  for (let i = afterIdx + 1; i < layers.length; i += 1) {
    const layer = layers[i];
    if (layer && layer.type === "symbol") {
      const layout = layer.layout as Record<string, unknown> | undefined;
      if (layout && "text-field" in layout && typeof layer.id === "string") {
        return layer.id;
      }
    }
  }
  return undefined;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function hydratePresetFromFeatures(
  preset: VisualizationPreset | undefined,
  features: readonly Feature[] | undefined,
): VisualizationPreset | undefined {
  if (!preset || !features || features.length === 0) return preset;
  if (preset.kind === "categorical" && (!preset.categories || Object.keys(preset.categories).length === 0)) {
    const counts = new Map<string, number>();
    for (const f of features) {
      const raw = (f.properties as Record<string, unknown> | null)?.[preset.field];
      if (raw !== null && raw !== undefined && raw !== "") counts.set(String(raw), (counts.get(String(raw)) ?? 0) + 1);
    }
    if (counts.size > 0) {
      const pal = resolvePalette(preset.palette, "okabe-ito");
      const maxCats = Math.max(1, preset.maxCategories ?? MAX_QUALITATIVE_CATEGORIES);
      const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const categories: Record<string, string> = {};
      for (let i = 0; i < Math.min(sorted.length, maxCats); i += 1) {
        categories[sorted[i][0]] = pal[i % pal.length];
      }
      return { ...preset, categories };
    }
  }
  if (
    preset.kind === "extrusion" &&
    preset.colorField &&
    !preset.categories &&
    (!preset.breaks || preset.breaks.length === 0) &&
    !preset.values
  ) {
    const counts = new Map<string, number>();
    let hasNum = false;
    for (const f of features) {
      const raw = (f.properties as Record<string, unknown> | null)?.[preset.colorField];
      if (raw === null || raw === undefined || raw === "") continue;
      if (typeof raw === "number" || Number.isFinite(Number(raw))) {
        hasNum = true;
        break;
      }
      const key = String(raw);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (!hasNum && counts.size > 0) {
      const pal = resolvePalette(preset.palette, "okabe-ito");
      const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const categories: Record<string, string> = {};
      for (let i = 0; i < Math.min(sorted.length, MAX_QUALITATIVE_CATEGORIES); i += 1) {
        categories[sorted[i][0]] = pal[i % pal.length];
      }
      return { ...preset, categories };
    }
  }
  if (
    (preset.kind === "choropleth" || preset.kind === "extrusion") &&
    (!preset.breaks || preset.breaks.length === 0) &&
    !preset.values
  ) {
    const field = preset.kind === "choropleth" ? preset.field : (preset.colorField ?? preset.heightField);
    const normalizeBy = preset.kind === "choropleth" ? preset.normalizeBy : undefined;
    const vals: number[] = [];
    for (const f of features) {
      const props = f.properties as Record<string, unknown> | null;
      const raw = props?.[field];
      const num =
        typeof raw === "number" ? raw : raw === null || raw === undefined || raw === "" ? Number.NaN : Number(raw);
      if (!Number.isFinite(num)) continue;
      if (normalizeBy) {
        const denom = Number(props?.[normalizeBy]);
        if (!Number.isFinite(denom) || denom <= 0) continue;
        vals.push(num / denom);
      } else {
        vals.push(num);
      }
    }
    if (vals.length > 0) return { ...preset, values: vals };
  }
  return preset;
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
    const { ensurePMTilesProtocol } = await import("./pmtiles.js");
    await ensurePMTilesProtocol(maplibre);
  }

  const mapStyle =
    options.style && !isVisualizationPreset(options.style) ? options.style : resolveBasemapStyle(options.basemap);

  const map: HonuaMapLike = new maplibre.Map({
    container,
    style: mapStyle,
    ...(options.center ? { center: options.center } : {}),
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
  });

  const cleanups: Array<() => void> = [];
  const mountedSources = new Map<
    string,
    {
      source: HonuaSource<any>;
      baseQuery: HonuaQuery;
      layerIds: string[];
      layerCleanups: Array<() => void>;
      lastFc?: FeatureCollection;
      preset?: VisualizationPreset;
      layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">;
    }
  >();

  function attachLayerInteractions(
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
  }

  async function mountSingleSource(
    source: HonuaSource<any>,
    layerOpts: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
    isPrimary: boolean,
  ): Promise<string> {
    const sourceId = source.id;
    const preset = resolvePreset(layerOpts);
    const layerIds: string[] = [];

    if (source.protocol === "pmtiles" && source.url) {
      const { ensurePMTilesProtocol } = await import("./pmtiles.js");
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
      mountedSources.set(sourceId, { source, baseQuery: {}, layerIds, layerCleanups: [], preset, layerOpts });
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
      mountedSources.set(sourceId, { source, baseQuery: {}, layerIds, layerCleanups: [], preset, layerOpts });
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

    const layers = buildVisualizationLayers(sourceId, hydratePresetFromFeatures(preset, fc.features));
    const labelBeforeId = findFirstLabelLayerId(map);
    for (const layerSpec of layers) {
      if (typeof map.addLayer === "function") {
        const belowLabels = layerSpec.type === "fill" || layerSpec.type === "line" || layerSpec.type === "heatmap";
        map.addLayer(layerSpec, belowLabels ? labelBeforeId : undefined);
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
    const layerCleanups = attachLayerInteractions(sourceId, layerIds, layerOpts);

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
            const nextFc: FeatureCollection = { type: "FeatureCollection", features: next.features };
            const entry = mountedSources.get(sourceId);
            if (entry) entry.lastFc = nextFc;
            map.getSource?.(sourceId)?.setData?.(nextFc);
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

    mountedSources.set(sourceId, { source, baseQuery, layerIds, layerCleanups, lastFc: fc, preset, layerOpts });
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
      const entry = mountedSources.get(targetSourceId);
      if (entry) entry.lastFc = fc;
      map.getSource?.(targetSourceId)?.setData?.(fc);
    },

    async setFilter(expr: FilterExpr | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;
      const query: HonuaQuery = expr ? { ...entry.baseQuery, filter: expr } : { ...entry.baseQuery, filter: undefined };
      const result = await entry.source.query(query);
      const nextFc: FeatureCollection = { type: "FeatureCollection", features: result.features };
      entry.lastFc = nextFc;
      map.getSource?.(targetSourceId)?.setData?.(nextFc);
    },

    setVisualization(preset: VisualizationPreset | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;

      for (const cleanup of entry.layerCleanups.splice(0)) {
        try {
          cleanup();
        } catch {
          // ignore cleanup failure
        }
      }
      for (const lid of entry.layerIds) {
        if (map.getLayer?.(lid)) {
          map.removeLayer?.(lid);
        }
      }

      const nextPreset = preset ?? undefined;
      const needsSourceSwap = (entry.preset?.kind === "cluster") !== (nextPreset?.kind === "cluster");
      if (needsSourceSwap && entry.lastFc) {
        if (map.getSource?.(targetSourceId)) {
          map.removeSource?.(targetSourceId);
        }
        const clusterOpts =
          nextPreset?.kind === "cluster"
            ? { cluster: true, clusterRadius: nextPreset.radius ?? 50, clusterMaxZoom: nextPreset.maxZoom ?? 14 }
            : {};
        map.addSource?.(targetSourceId, { type: "geojson", data: entry.lastFc, ...clusterOpts });
      }

      const nextLayerIds: string[] = [];
      const labelBeforeId = findFirstLabelLayerId(map);
      for (const layerSpec of buildVisualizationLayers(
        targetSourceId,
        hydratePresetFromFeatures(nextPreset, entry.lastFc?.features),
      )) {
        if (typeof map.addLayer === "function") {
          const belowLabels = layerSpec.type === "fill" || layerSpec.type === "line" || layerSpec.type === "heatmap";
          map.addLayer(layerSpec, belowLabels ? labelBeforeId : undefined);
          nextLayerIds.push(String(layerSpec.id));
        }
      }
      entry.preset = nextPreset;
      entry.layerIds = nextLayerIds;
      entry.layerCleanups = attachLayerInteractions(targetSourceId, nextLayerIds, entry.layerOpts);
    },

    fitBounds(bbox: BBox, fitOpts) {
      map.fitBounds?.(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        {
          padding: fitOpts?.padding ?? 36,
          maxZoom: fitOpts?.maxZoom ?? 16,
          ...(prefersReducedMotion() ? { duration: 0 } : {}),
        },
      );
    },

    on(topic, handler, subOpts) {
      return bus.on(topic, handler, subOpts);
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of mountedSources.values()) {
        for (const fn of entry.layerCleanups.splice(0)) {
          try {
            fn();
          } catch {
            // ignore cleanup failure
          }
        }
      }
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
