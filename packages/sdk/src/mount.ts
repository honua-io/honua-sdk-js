import type { BBox, Feature, FeatureCollection } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { type HonuaEventBus, createChildBus } from "./events.js";
import { computeFeaturesBBox, hasGeometry } from "./filter.js";
import { layerInteractions } from "./mount-interactions.js";
import { queryAll } from "./query/index.js";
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
  SourceLocator,
  VisualizationPreset,
} from "./types.js";

async function queryDrawable(...args: Parameters<typeof queryAll>): Promise<FeatureCollection> {
  const collection = await queryAll(...args);
  return { ...collection, features: collection.features.filter(hasGeometry) };
}

const registeredCogHosts = new WeakSet<object>();

function isHonuaSource(value: unknown): value is HonuaSource<any> {
  return typeof value === "object" && value !== null && typeof (value as HonuaSource<any>).query === "function";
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

function buildTopCategories(
  counts: Map<string, number>,
  palette: Parameters<typeof resolvePalette>[0],
  maxCats: number,
): Record<string, string> {
  const pal = resolvePalette(palette, "okabe-ito");
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const categories: Record<string, string> = {};
  for (let i = 0; i < Math.min(sorted.length, maxCats); i += 1) {
    categories[sorted[i][0]] = pal[i % pal.length];
  }
  return categories;
}

function hydratePresetFromFeatures(
  preset: VisualizationPreset | undefined,
  features: readonly Feature[] | undefined,
): VisualizationPreset | undefined {
  if (!preset || !features?.length) return preset;
  if (preset.kind === "categorical" && (!preset.categories || !Object.keys(preset.categories).length)) {
    const counts = new Map<string, number>();
    for (const f of features) {
      const raw = (f.properties as Record<string, unknown> | null)?.[preset.field];
      if (raw !== null && raw !== undefined && raw !== "") counts.set(String(raw), (counts.get(String(raw)) ?? 0) + 1);
    }
    if (counts.size > 0) {
      return {
        ...preset,
        categories: buildTopCategories(
          counts,
          preset.palette,
          Math.max(1, preset.maxCategories ?? MAX_QUALITATIVE_CATEGORIES),
        ),
      };
    }
  }
  if (
    preset.kind === "extrusion" &&
    preset.colorField &&
    !preset.categories &&
    !preset.breaks?.length &&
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
      counts.set(String(raw), (counts.get(String(raw)) ?? 0) + 1);
    }
    if (!hasNum && counts.size > 0) {
      return { ...preset, categories: buildTopCategories(counts, preset.palette, MAX_QUALITATIVE_CATEGORIES) };
    }
  }
  if ((preset.kind === "choropleth" || preset.kind === "extrusion") && !preset.breaks?.length && !preset.values) {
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
        if (Number.isFinite(denom) && denom > 0) vals.push(num / denom);
      } else {
        vals.push(num);
      }
    }
    if (vals.length > 0) return { ...preset, values: vals };
  }
  return preset;
}

function clusterOptsFor(preset?: VisualizationPreset): Record<string, unknown> {
  return preset?.kind === "cluster"
    ? { cluster: true, clusterRadius: preset.radius ?? 50, clusterMaxZoom: preset.maxZoom ?? 14 }
    : {};
}

function runCleanups(fns: readonly (() => void)[]): Array<() => void> {
  for (const fn of fns) {
    try {
      fn();
    } catch {
      // ignore cleanup failure
    }
  }
  return [];
}

function resolvePreset(options: Pick<MountOptions, "style" | "visualization">): VisualizationPreset | undefined {
  if (options.visualization) return options.visualization;
  if (isVisualizationPreset(options.style)) return options.style;
  return undefined;
}

export async function mountMap(
  target: string | HTMLElement,
  options: MountOptions,
  {
    resolveSource,
    events,
  }: {
    resolveSource: (locator: string | SourceLocator | HonuaSource<any>) => Promise<HonuaSource<any>>;
    events: HonuaEventBus;
  },
): Promise<MountedMap> {
  const maplibre = await resolveMapLibre(options.maplibre);
  const container = resolveContainer(target);
  const primarySource = isHonuaSource(options.source) ? options.source : await resolveSource(options.source);
  const bus = createChildBus(events);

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

  let cleanups: Array<() => void> = [];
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

  const attachLayerInteractions = layerInteractions(map, maplibre, bus);

  function addVizLayers(sourceId: string, preset?: VisualizationPreset, features?: readonly Feature[]): string[] {
    const ids: string[] = [];
    if (typeof map.addLayer !== "function") return ids;
    const labelBeforeId = findFirstLabelLayerId(map);
    for (const spec of buildVisualizationLayers(sourceId, hydratePresetFromFeatures(preset, features))) {
      const below = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap";
      map.addLayer(spec, below ? labelBeforeId : undefined);
      ids.push(String(spec.id));
    }
    return ids;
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
      let tileUrl = source.url;
      if (!/\{[zxy]\}/i.test(source.url)) {
        if (typeof maplibre.addProtocol !== "function") {
          throw new HonuaCapabilityNotSupportedError(
            "cog-protocol (MapLibre instance missing addProtocol)",
            "cog",
            sourceId,
          );
        }
        if (!registeredCogHosts.has(maplibre)) {
          const { registerCogProtocol } = await import("./cog.js");
          await registerCogProtocol(maplibre);
          registeredCogHosts.add(maplibre);
        }
        tileUrl = `cog://${encodeURIComponent(source.url)}/{z}/{x}/{y}`;
      }
      if (typeof map.addSource === "function" && !map.getSource?.(sourceId)) {
        map.addSource(sourceId, { type: "raster", tiles: [tileUrl], tileSize: 256 });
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

    const fc = await queryDrawable(source, baseQuery, { signal: layerOpts.signal });

    if (typeof map.addSource === "function" && !map.getSource?.(sourceId)) {
      map.addSource(sourceId, { type: "geojson", data: fc, ...clusterOptsFor(preset) });
    } else if (typeof map.getSource === "function") {
      map.getSource(sourceId)?.setData?.(fc);
    }

    layerIds.push(...addVizLayers(sourceId, preset, fc.features));

    // Auto-fit to source extent when caller omitted center & zoom on primary source
    if (isPrimary && !options.center && options.zoom === undefined && typeof map.fitBounds === "function") {
      const bbox = computeFeaturesBBox(fc.features);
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
            const nextFc = await queryDrawable(source, { ...baseQuery, bbox }, { signal: layerOpts.signal });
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
      const fc: FeatureCollection =
        "features" in features
          ? { ...features, features: features.features.filter(hasGeometry) }
          : { type: "FeatureCollection", features: features.filter(hasGeometry) };
      const entry = mountedSources.get(targetSourceId);
      if (entry) entry.lastFc = fc;
      map.getSource?.(targetSourceId)?.setData?.(fc);
    },

    async setFilter(expr: FilterExpr | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;
      const query: HonuaQuery = expr ? { ...entry.baseQuery, filter: expr } : { ...entry.baseQuery, filter: undefined };
      const nextFc = await queryDrawable(entry.source, query, { signal: entry.layerOpts.signal });
      entry.lastFc = nextFc;
      map.getSource?.(targetSourceId)?.setData?.(nextFc);
    },

    setVisualization(preset: VisualizationPreset | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;

      entry.layerCleanups = runCleanups(entry.layerCleanups);
      for (const lid of entry.layerIds) {
        if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      }

      const nextPreset = preset ?? undefined;
      if ((entry.preset?.kind === "cluster") !== (nextPreset?.kind === "cluster") && entry.lastFc) {
        if (map.getSource?.(targetSourceId)) map.removeSource?.(targetSourceId);
        map.addSource?.(targetSourceId, { type: "geojson", data: entry.lastFc, ...clusterOptsFor(nextPreset) });
      }

      const nextLayerIds = addVizLayers(targetSourceId, nextPreset, entry.lastFc?.features);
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
      for (const entry of mountedSources.values()) entry.layerCleanups = runCleanups(entry.layerCleanups);
      cleanups = runCleanups(cleanups);
      bus.clear();
      mountedSources.clear();
      map.remove?.();
    },

    async [Symbol.asyncDispose]() {
      await this.dispose();
    },
  };

  try {
    await ready;
    return mounted;
  } catch (error) {
    await mounted.dispose();
    throw error;
  }
}
