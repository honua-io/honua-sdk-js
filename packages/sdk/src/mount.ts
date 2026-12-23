import type { BBox, Feature, FeatureCollection } from "geojson";
import type { ArchiveLayers, ArchiveTiles } from "./archive-tiles.js";
import { basemapReady } from "./basemap-ready.js";
import { HonuaAbortError, HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { type HonuaEventBus, createChildBus } from "./events.js";
import { computeFeaturesBBox, hasGeometry } from "./filter.js";
import { type HttpTransport, sourceAccess } from "./http.js";
import { layerInteractions } from "./mount-interactions.js";
import { MountedRows } from "./mounted-rows.js";
import { loadLibrary } from "./optional-peer.js";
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
  HonuaSource,
  MountOptions,
  MountedMap,
  SourceLocator,
  VisualizationPreset,
} from "./types.js";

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
  const library = await loadLibrary<any>("maplibre-gl", { driver: override, protocol: "mount" });
  const resolved = library.default ?? library;
  if (typeof resolved.Map !== "function") throw new HonuaValidationError("`options.maplibre` has no `Map`");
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

type LayerOptions = Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">;

interface DrawnLayers {
  layerIds: string[];
  layerCleanups: Array<() => void>;
}

interface MountedSource extends DrawnLayers {
  readonly source: HonuaSource<any>;
  rows?: MountedRows;
  lastFc?: FeatureCollection;
  preset?: VisualizationPreset;
  /** The layers of an archive, or "images" when the tiles have none. Absent for rows. */
  tileLayers?: ArchiveLayers | "images";
  readonly layerOpts: LayerOptions;
}

const presetForTiles = (preset: VisualizationPreset | undefined, { listed, spread }: ArchiveLayers) =>
  hydratePresetFromFeatures(preset, preset?.kind === "categorical" ? listed : spread);

/** Whether the preset colors by the values of a field and nothing tells its classes. */
function lacksClasses(preset: VisualizationPreset | undefined): boolean {
  if (preset?.kind === "categorical") return !Object.keys(preset.categories ?? {}).length;
  if (preset?.kind !== "choropleth" && preset?.kind !== "extrusion") return false;
  if (preset.kind === "extrusion") {
    if (!preset.colorField && !preset.palette) return false;
    if (Object.keys(preset.categories ?? {}).length) return false;
  }
  const classifiesValues = preset.classification !== "manual" && preset.values?.length;
  return !preset.breaks?.length && !classifiesValues;
}

/** Tiles have no rows to group, images have none to color, and an archive can leave out which values it has. */
function requireDrawable({ source: { protocol, id }, tileLayers }: MountedSource, preset?: VisualizationPreset): void {
  if (!tileLayers || !preset) return;
  const visualization = `visualization "${preset.kind}"`;
  if (tileLayers === "images" || preset.kind === "cluster")
    throw new HonuaCapabilityNotSupportedError(visualization, protocol, id);
  if (lacksClasses(presetForTiles(preset, tileLayers)))
    throw new HonuaCapabilityNotSupportedError(`${visualization} without \`breaks\` or \`categories\``, protocol, id);
}

/** A layer of another source can already have this id, because a source and a layer of an archive can share a name. */
function freeLayerId(map: HonuaMapLike, id: string): string {
  let free = id;
  for (let n = 2; map.getLayer?.(free); n += 1) free = `${id}-${n}`;
  return free;
}

/** Draw the rows of a source, or every layer of its archive. */
function addVizLayers(map: HonuaMapLike, sourceId: string, { preset, tileLayers, lastFc }: MountedSource): string[] {
  const ids: string[] = [];
  if (typeof map.addLayer !== "function" || tileLayers === "images") return ids;
  const labelBeforeId = findFirstLabelLayerId(map);
  const tilePreset = tileLayers && presetForTiles(preset, tileLayers);
  const specs = tileLayers
    ? tileLayers.names.flatMap((name) =>
        buildVisualizationLayers(`${sourceId}-${name}`, tilePreset).map((spec) => ({
          ...spec,
          source: sourceId,
          "source-layer": name,
        })),
      )
    : buildVisualizationLayers(sourceId, hydratePresetFromFeatures(preset, lastFc?.features));
  for (const spec of specs as readonly Record<string, unknown>[]) {
    const below = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap";
    const id = freeLayerId(map, String(spec.id));
    map.addLayer({ ...spec, id }, below ? labelBeforeId : undefined);
    ids.push(id);
  }
  return ids;
}

/** Draw tiles that are images, and return the ids of the added layers. */
function addImageLayers(map: HonuaMapLike, sourceId: string, spec: Readonly<Record<string, unknown>>): string[] {
  map.addSource?.(sourceId, spec);
  if (typeof map.addLayer !== "function") return [];
  const id = freeLayerId(map, `${sourceId}-raster`);
  map.addLayer({ id, type: "raster", source: sourceId });
  return [id];
}

/** Whether the map is still there. The app can dispose it while a source is being added to it. */
class MapLifetime {
  #cleanups: Array<() => void> = [];
  #isOver = false;

  get isOver(): boolean {
    return this.#isOver;
  }

  requireMap(): void {
    if (this.#isOver) throw new HonuaAbortError("The map was disposed");
  }

  closeWithMap(close: () => void): void {
    if (this.#isOver) close();
    this.requireMap();
    this.#cleanups.push(close);
  }

  end(): void {
    this.#isOver = true;
    this.#cleanups = runCleanups(this.#cleanups);
  }
}

export async function mountMap(
  target: string | HTMLElement,
  options: MountOptions,
  {
    resolveSource,
    events,
    transport,
  }: {
    resolveSource: (locator: string | SourceLocator | HonuaSource<any>) => Promise<HonuaSource<any>>;
    events: HonuaEventBus;
    transport: HttpTransport;
  },
): Promise<MountedMap> {
  const maplibre = await resolveMapLibre(options.maplibre);
  const container = resolveContainer(target);
  const primarySource = isHonuaSource(options.source) ? options.source : await resolveSource(options.source);
  const bus = createChildBus(events);

  const mapStyle =
    options.style && !isVisualizationPreset(options.style) ? options.style : resolveBasemapStyle(options.basemap);

  const map: HonuaMapLike = new maplibre.Map({
    container,
    style: mapStyle,
    ...(options.center ? { center: options.center } : {}),
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
  });

  const lifetime = new MapLifetime();
  const mountedSources = new Map<string, MountedSource>();

  const attachLayerInteractions = layerInteractions(map, maplibre, bus);

  function drawLayers(sourceId: string, entry: Readonly<MountedSource>): DrawnLayers {
    const layerIds = addVizLayers(map, sourceId, entry);
    return { layerIds, layerCleanups: attachLayerInteractions(sourceId, layerIds, entry.layerOpts) };
  }

  async function mountSingleSource(source: HonuaSource<any>, layerOpts: LayerOptions): Promise<string> {
    lifetime.requireMap();
    const sourceId = source.id;
    if (mountedSources.has(sourceId) || map.getSource?.(sourceId)) {
      throw new HonuaValidationError(`Source id "${sourceId}" is already on the map. Open the source with another id`);
    }
    const preset = resolvePreset(layerOpts);
    const isImage = source.protocol === "cog" && Boolean(source.url);
    const entry: MountedSource = { source, layerIds: [], layerCleanups: [], preset, layerOpts };
    if (isImage) entry.tileLayers = "images";
    mountedSources.set(sourceId, entry);
    try {
      if (source.protocol === "pmtiles" && source.url) {
        const tiles = await openArchive(source, layerOpts.signal);
        Object.assign(entry, drawArchive(entry, tiles));
      } else if (isImage) {
        requireDrawable(entry, preset);
        const { url, bounds } = await openImage(source, layerOpts.signal);
        if (bounds && mustFit(source)) fitTo(bounds);
        entry.layerIds = addImageLayers(map, sourceId, { type: "raster", tiles: [url], tileSize: 256 });
      } else await mountRows(source, layerOpts);
      lifetime.requireMap();
      return sourceId;
    } catch (error) {
      lifetime.requireMap();
      entry.rows?.dispose();
      mountedSources.delete(sourceId);
      throw error;
    }
  }

  async function openArchive(source: HonuaSource<any>, signal?: AbortSignal): Promise<ArchiveTiles> {
    const { openArchiveTiles } = await import("./archive-tiles.js");
    const tiles = await openArchiveTiles(maplibre, { url: source.url!, signal }, sourceAccess(source) ?? { transport });
    lifetime.closeWithMap(tiles.close);
    return tiles;
  }

  function drawArchive(entry: Readonly<MountedSource>, tiles: ArchiveTiles): Partial<MountedSource> {
    const { source, preset } = entry;
    const tileLayers: MountedSource["tileLayers"] = tiles.layers ?? "images";
    const opened = { ...entry, tileLayers };
    try {
      requireDrawable(opened, preset);
      if (mustFit(source)) fitTo(tiles.bounds ?? null);
      if (!tiles.layers) return { tileLayers, layerIds: addImageLayers(map, source.id, tiles.source) };
      map.addSource?.(source.id, tiles.source);
      return { tileLayers, ...drawLayers(source.id, opened) };
    } catch (error) {
      tiles.close();
      throw error;
    }
  }

  async function openImage(
    source: HonuaSource<any>,
    signal?: AbortSignal,
  ): Promise<{ readonly url: string; readonly bounds?: BBox }> {
    if (/\{[zxy]\}/i.test(source.url!)) return { url: source.url! };
    const { openCogTiles } = await import("./cog.js");
    const tiles = await openCogTiles(maplibre, { url: source.url!, signal }, sourceAccess(source) ?? { transport });
    lifetime.closeWithMap(tiles.close);
    return tiles;
  }

  const mustFit = (source: HonuaSource<any>): boolean =>
    source === primarySource && !options.center && options.zoom === undefined;

  async function mountRows(source: HonuaSource<any>, layerOpts: LayerOptions): Promise<void> {
    const sourceId = source.id;
    const { load, signal, query, limit = query?.limit } = layerOpts;
    const rows = new MountedRows(map, source, {
      query: { ...query, ...(limit !== undefined && { limit }), load },
      signal,
      show(drawable, loadedRows) {
        showFeatures(sourceId, drawable);
        bus.emit("layer.loaded", { sourceId, loadedRows }, { sourceId });
      },
      reportError: (error) => void bus.emit("layer.error", { sourceId, error }, { sourceId }),
    });
    const entry = mountedSources.get(sourceId)!;
    entry.rows = rows;
    const fits = mustFit(source);
    const extent = fits ? await rows.extentToVisit() : null;
    if (lifetime.isOver) return;
    if (extent) fitTo(extent);
    await rows.refresh();
    if (fits && !extent && !lifetime.isOver) fitTo(computeFeaturesBBox(entry.lastFc?.features ?? []));
  }

  function fitTo(bbox: BBox | null): void {
    if (!bbox) return;
    map.fitBounds?.(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: 36, maxZoom: 15, duration: 0 },
    );
  }

  /** Replace the features of a source, or add the source and its layers when the map does not have it yet. */
  function showFeatures(sourceId: string, drawable: FeatureCollection): void {
    const entry = mountedSources.get(sourceId);
    if (!entry) return;
    entry.lastFc = drawable;
    const shown = map.getSource?.(sourceId);
    if (shown) {
      shown.setData?.(drawable);
      return;
    }
    map.addSource?.(sourceId, { type: "geojson", data: drawable, ...clusterOptsFor(entry.preset) });
    Object.assign(entry, drawLayers(sourceId, entry));
  }

  const ready = basemapReady(map, options).then(async () => {
    await mountSingleSource(primarySource, options);
    bus.emit("map.ready", { sourceId: primarySource.id }, { sourceId: primarySource.id });
  });

  const mounted: MountedMap = {
    get map() {
      return map;
    },
    ready,
    sourceId: primarySource.id,

    async addLayer(nextSource, layerOpts = {}) {
      lifetime.requireMap();
      const resolved = isHonuaSource(nextSource) ? nextSource : await resolveSource(nextSource);
      return mountSingleSource(resolved, layerOpts);
    },

    setFeatures(features, targetSourceId = primarySource.id) {
      const fc: FeatureCollection =
        "features" in features
          ? { ...features, features: features.features.filter(hasGeometry) }
          : { type: "FeatureCollection", features: features.filter(hasGeometry) };
      if (lifetime.isOver) return;
      const entry = mountedSources.get(targetSourceId);
      entry?.rows?.release();
      if (entry) entry.lastFc = fc;
      map.getSource?.(targetSourceId)?.setData?.(fc);
    },

    async setFilter(expr: FilterExpr | null, targetSourceId = primarySource.id) {
      await mountedSources.get(targetSourceId)?.rows?.setFilter(expr);
    },

    loadedRows(targetSourceId = primarySource.id) {
      return mountedSources.get(targetSourceId)?.rows?.loadedRows ?? null;
    },

    setVisualization(preset: VisualizationPreset | null, targetSourceId = primarySource.id) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;
      const nextPreset = preset ?? undefined;
      requireDrawable(entry, nextPreset);
      if (entry.tileLayers === "images") return;
      if (map.getSource && !map.getSource(targetSourceId)) {
        entry.preset = nextPreset;
        return;
      }

      entry.layerCleanups = runCleanups(entry.layerCleanups);
      for (const lid of entry.layerIds) {
        if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      }

      if ((entry.preset?.kind === "cluster") !== (nextPreset?.kind === "cluster") && entry.lastFc) {
        if (map.getSource?.(targetSourceId)) map.removeSource?.(targetSourceId);
        map.addSource?.(targetSourceId, { type: "geojson", data: entry.lastFc, ...clusterOptsFor(nextPreset) });
      }

      entry.preset = nextPreset;
      Object.assign(entry, drawLayers(targetSourceId, entry));
    },

    fitBounds(bbox: BBox, fitOpts) {
      if (lifetime.isOver) return;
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
      if (lifetime.isOver) return;
      lifetime.end();
      for (const entry of mountedSources.values()) {
        entry.rows?.dispose();
        entry.layerCleanups = runCleanups(entry.layerCleanups);
      }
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
