import type { BBox, Feature, FeatureCollection } from "geojson";
import type { ArchiveLayers, ArchiveTiles } from "./archive-tiles.js";
import { basemapReady } from "./basemap-ready.js";
import { fitPresetToRows } from "./cartography/color.js";
import { DRAWN_ID, drawnIdOf, toDrawnFeature } from "./drawn-feature.js";
import { HonuaAbortError, HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { type HonuaEventBus, createChildBus } from "./events.js";
import { computeFeaturesBBox, hasGeometry } from "./filter.js";
import { type HttpTransport, sourceAccess } from "./http.js";
import { workerAddress } from "./map-worker.js";
import { layerInteractions } from "./mount-interactions.js";
import { MountedRows } from "./mounted-rows.js";
import { loadLibrary } from "./optional-peer.js";
import { resolveBasemapStyle } from "./style-basemap.js";
import { buildVisualizationLayers, isVisualizationPreset } from "./style-presets.js";
import { MAX_QUALITATIVE_CATEGORIES, clusterSourceOptions, resolvePalette } from "./style.js";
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
    // Bundlers look for this very expression.
    const workerUrl = workerAddress(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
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

type CategoryColors = Readonly<Record<string, string>>;

/**
 * The colors of the categories, the largest first. A category that has a color keeps it when the rows change, until
 * another one needs the color and no row has the category.
 */
function buildTopCategories(
  counts: Map<string, number>,
  {
    palette,
    maxCategories = MAX_QUALITATIVE_CATEGORIES,
  }: Pick<Extract<VisualizationPreset, { kind: "categorical" }>, "palette" | "maxCategories">,
  earlier: CategoryColors,
): CategoryColors {
  const pal = resolvePalette(palette, "okabe-ito");
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const categories: Record<string, string> = { ...earlier };
  for (const [category] of sorted) {
    if (Object.hasOwn(categories, category)) continue;
    const listed = Object.keys(categories);
    const isFull = listed.length >= Math.max(1, Math.min(maxCategories, pal.length));
    const departed = isFull ? listed.find((name) => !counts.has(name)) : undefined;
    if (isFull && departed === undefined) break;
    const color = departed === undefined ? pal[listed.length] : categories[departed];
    if (departed !== undefined) delete categories[departed];
    categories[category] = color;
  }
  return categories;
}

function hydratePresetFromFeatures(
  preset: VisualizationPreset | undefined,
  features: readonly Feature[] | undefined,
  earlier: CategoryColors,
): VisualizationPreset | undefined {
  if (!preset || !features?.length) return preset;
  if (preset.kind === "categorical" && (!preset.categories || !Object.keys(preset.categories).length)) {
    const counts = new Map<string, number>();
    for (const f of features) {
      const raw = (f.properties as Record<string, unknown> | null)?.[preset.field];
      if (raw !== null && raw !== undefined && raw !== "") counts.set(String(raw), (counts.get(String(raw)) ?? 0) + 1);
    }
    if (counts.size > 0) {
      return { ...preset, categories: buildTopCategories(counts, preset, earlier) };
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
      return { ...preset, categories: buildTopCategories(counts, { palette: preset.palette }, earlier) };
    }
  }
  return fitPresetToRows(preset, features);
}

/** The source with the rows, whose ids are in a property. */
const rowSource = (data: FeatureCollection | undefined, preset: VisualizationPreset | undefined) => ({
  type: "geojson",
  data,
  promoteId: DRAWN_ID,
  ...clusterSourceOptions(preset),
});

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

type PaintValue = readonly [layerId: string, name: string, value: unknown];

const paintOf = ({ id, paint }: Record<string, unknown>): PaintValue[] =>
  Object.entries(paint ?? {}).map(([name, value]) => [String(id), name, value]);

/** What the map holds of one source: its rows or its tiles, its style and its layers. */
class MountedSource {
  rows?: MountedRows;
  layerIds: string[] = [];
  layerCleanups: Array<() => void> = [];
  lastFc?: FeatureCollection;
  originalById = new Map<string | number, Feature>();
  /** Adds the source and its layers to a map style that does not have them. */
  addToStyle?: () => void;
  /** The layers of an archive, or "images" when the tiles have none. Absent for rows. */
  tileLayers?: ArchiveLayers | "images";
  #preset: VisualizationPreset | undefined;
  /** The colors that the categories have on the map. */
  #categoryColors: CategoryColors = {};
  #describedPaint: ReadonlySet<string> = new Set();
  /** The id on the map of each described layer. */
  #idsOnMap: ReadonlyMap<string, string> = new Map();

  constructor(
    readonly source: HonuaSource<any>,
    readonly layerOpts: LayerOptions,
  ) {
    this.#preset = resolvePreset(layerOpts);
  }

  get preset(): VisualizationPreset | undefined {
    return this.#preset;
  }

  set preset(preset: VisualizationPreset | undefined) {
    this.#preset = preset;
    this.#categoryColors = {};
  }

  /** The layers for the rows that the source has now, or for every layer of its archive. */
  describeLayers(): readonly Record<string, unknown>[] {
    const { id } = this.source;
    const { tileLayers } = this;
    if (tileLayers === "images") return [];
    if (tileLayers) {
      const preset = presetForTiles(this.#preset, tileLayers);
      return tileLayers.names.flatMap((name) =>
        buildVisualizationLayers(`${id}-${name}`, preset).map((spec) => ({
          ...spec,
          source: id,
          "source-layer": name,
        })),
      );
    }
    const preset = hydratePresetFromFeatures(this.#preset, this.lastFc?.features, this.#categoryColors);
    if (preset && "categories" in preset && preset.categories) this.#categoryColors = preset.categories;
    const layers = buildVisualizationLayers(id, preset);
    this.#describedPaint = new Set(layers.flatMap(paintOf).map((value) => JSON.stringify(value)));
    return layers;
  }

  /** The paint that other rows change. The app may have set the rest of it on the map. */
  changedPaint(): PaintValue[] {
    const earlier = this.#describedPaint;
    return this.describeLayers()
      .flatMap(paintOf)
      .filter((value) => !earlier.has(JSON.stringify(value)))
      .map(([id, name, value]) => [this.#idsOnMap.get(id) ?? id, name, value]);
  }

  /** Add the layers to the map, which has none of this source. */
  draw(map: HonuaMapLike, attachInteractions: ReturnType<typeof layerInteractions>): void {
    this.releaseLayers();
    const layers = this.describeLayers();
    this.layerIds = addVizLayers(map, layers);
    this.#idsOnMap = new Map(this.layerIds.map((id, index) => [String(layers[index].id), id]));
    const originalOf = (drawn: Feature) => {
      const id = drawnIdOf(drawn);
      return id !== undefined ? this.originalById.get(id) : undefined;
    };
    this.layerCleanups = attachInteractions(
      { sourceId: this.source.id, layerIds: this.layerIds, originalOf },
      this.layerOpts,
    );
  }

  releaseLayers(): void {
    this.layerCleanups = runCleanups(this.layerCleanups);
  }
}

const presetForTiles = (preset: VisualizationPreset | undefined, { listed, spread }: ArchiveLayers) =>
  hydratePresetFromFeatures(preset, preset?.kind === "categorical" ? listed : spread, {});

/** Whether the preset colors by the values of a field and neither it nor the archive tells its classes. */
function lacksClasses(preset: VisualizationPreset, layers: ArchiveLayers): boolean {
  const fitted = presetForTiles(preset, layers);
  if (fitted && "categories" in fitted && Object.keys(fitted.categories ?? {}).length) return false;
  if (preset.kind === "categorical") return true;
  if (preset.kind !== "choropleth" && preset.kind !== "extrusion") return false;
  if (preset.kind === "extrusion" && !preset.colorField && !preset.palette) return false;
  if (preset.breaks?.length) return false;
  const { breaks, values } = fitted as typeof preset;
  return preset.classification === "manual" || !(breaks?.length || values?.length);
}

/** Tiles have no rows to group, images have none to color, and an archive can leave out which values it has. */
function requireDrawable({ source: { protocol, id }, tileLayers }: MountedSource, preset?: VisualizationPreset): void {
  if (!tileLayers || !preset) return;
  const visualization = `visualization "${preset.kind}"`;
  if (tileLayers === "images" || preset.kind === "cluster")
    throw new HonuaCapabilityNotSupportedError(visualization, protocol, id);
  if (lacksClasses(preset, tileLayers))
    throw new HonuaCapabilityNotSupportedError(`${visualization} without \`breaks\` or \`categories\``, protocol, id);
}

/** A layer of another source can already have this id, because a source and a layer of an archive can share a name. */
function freeLayerId(map: HonuaMapLike, id: string): string {
  let free = id;
  for (let n = 2; map.getLayer?.(free); n += 1) free = `${id}-${n}`;
  return free;
}

/** Add the layers, and return the ids that they have on the map. */
function addVizLayers(map: HonuaMapLike, specs: readonly Record<string, unknown>[]): string[] {
  if (typeof map.addLayer !== "function") return [];
  const labelBeforeId = findFirstLabelLayerId(map);
  return specs.map((spec) => {
    const below = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap";
    const id = freeLayerId(map, String(spec.id));
    map.addLayer?.({ ...spec, id }, below ? labelBeforeId : undefined);
    return id;
  });
}

/** Draw tiles that are images. */
function addImageLayer(map: HonuaMapLike, sourceId: string, spec: Readonly<Record<string, unknown>>): void {
  map.addSource?.(sourceId, spec);
  map.addLayer?.({ id: freeLayerId(map, `${sourceId}-raster`), type: "raster", source: sourceId });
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

function chooseInitialStyle(options: MountOptions): string | Record<string, unknown> {
  if (options.styleUrl) return options.styleUrl;
  return options.style && !isVisualizationPreset(options.style) ? options.style : resolveBasemapStyle(options.basemap);
}

const NON_INTERACTIVE_LAYER_TYPES = new Set(["background", "raster", "hillshade", "sky", "color-relief"]);

function interactiveStyleLayerIds(map: HonuaMapLike): string[] {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return [];
  return layers
    .filter(
      (layer) => layer && typeof layer.id === "string" && !NON_INTERACTIVE_LAYER_TYPES.has(String(layer.type ?? "")),
    )
    .map((layer) => String(layer.id));
}

async function waitForStyleWithFallback(map: HonuaMapLike, options: MountOptions): Promise<void> {
  try {
    await basemapReady(map, options);
  } catch (error) {
    const canFallback = Boolean(
      options.styleUrl && options.basemap && !options.signal?.aborted && typeof map.setStyle === "function",
    );
    if (!canFallback) throw error;
    map.setStyle?.(resolveBasemapStyle(options.basemap));
    await basemapReady(map, options);
  }
}

async function resolvePrimarySource(
  options: MountOptions,
  resolveSource: (locator: string | SourceLocator | HonuaSource<any>) => Promise<HonuaSource<any>>,
): Promise<HonuaSource<any> | null> {
  if (!options.source) return null;
  return isHonuaSource(options.source) ? options.source : resolveSource(options.source);
}

function createInitialMap(maplibre: any, container: HTMLElement, options: MountOptions): HonuaMapLike {
  return new maplibre.Map({
    container,
    style: chooseInitialStyle(options),
    ...(options.center ? { center: options.center } : {}),
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
    ...(options.transformRequest ? { transformRequest: options.transformRequest } : {}),
  });
}

function bindPreviewInteractions(
  map: HonuaMapLike,
  attach: ReturnType<typeof layerInteractions>,
  { sourceId, options }: { readonly sourceId: string; readonly options: MountOptions },
): Array<() => void> {
  if (!options.popup && !options.tooltip) return [];
  return attach({ sourceId, layerIds: interactiveStyleLayerIds(map) }, options);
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
  if (!options.source && !options.styleUrl) {
    throw new HonuaValidationError("mount() requires either `source` or `styleUrl`");
  }
  options.beforeMapCreate?.(maplibre);
  const primarySource = await resolvePrimarySource(options, resolveSource);
  const primaryId = primarySource?.id ?? "style";
  const bus = createChildBus(events);
  const map = createInitialMap(maplibre, resolveContainer(target), options);

  const lifetime = new MapLifetime();
  const mountedSources = new Map<string, MountedSource>();

  const attachLayerInteractions = layerInteractions(map, maplibre, bus);

  async function mountSingleSource(source: HonuaSource<any>, layerOpts: LayerOptions): Promise<string> {
    lifetime.requireMap();
    const sourceId = source.id;
    if (mountedSources.has(sourceId) || map.getSource?.(sourceId)) {
      throw new HonuaValidationError(`Source id "${sourceId}" is already on the map. Open the source with another id`);
    }
    const entry = new MountedSource(source, layerOpts);
    const isImage = source.protocol === "cog" && Boolean(source.url);
    if (isImage) entry.tileLayers = "images";
    mountedSources.set(sourceId, entry);
    try {
      if (source.protocol === "pmtiles" && source.url) {
        const tiles = await openArchive(source, layerOpts.signal);
        entry.tileLayers = tiles.layers ?? "images";
        try {
          requireDrawable(entry, entry.preset);
          if (mustFit(source)) fitTo(tiles.bounds ?? null);
          entry.addToStyle = archiveDrawer(entry, tiles);
          addMissingSources();
        } catch (error) {
          tiles.close();
          throw error;
        }
      } else if (isImage) {
        requireDrawable(entry, entry.preset);
        const { url, bounds } = await openImage(source, layerOpts.signal);
        if (bounds && mustFit(source)) fitTo(bounds);
        entry.addToStyle = () => addImageLayer(map, sourceId, { type: "raster", tiles: [url], tileSize: 256 });
        addMissingSources();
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

  const archiveDrawer = (entry: MountedSource, tiles: ArchiveTiles) => () => {
    if (!tiles.layers) return addImageLayer(map, entry.source.id, tiles.source);
    map.addSource?.(entry.source.id, tiles.source);
    entry.draw(map, attachLayerInteractions);
  };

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
    source === primarySource && !options.bounds && !options.center && options.zoom === undefined;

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
  function showFeatures(sourceId: string, rows: FeatureCollection): void {
    const entry = mountedSources.get(sourceId);
    if (!entry) return;
    entry.originalById = new Map(
      rows.features.flatMap((feature) => (feature.id !== undefined ? [[feature.id, feature] as const] : [])),
    );
    const drawable = { ...rows, features: rows.features.map(toDrawnFeature) };
    entry.lastFc = drawable;
    const shown = map.getSource?.(sourceId);
    if (shown) {
      shown.setData?.(drawable);
      for (const [layerId, name, value] of entry.changedPaint()) map.setPaintProperty?.(layerId, name, value);
      return;
    }
    entry.addToStyle = () => {
      map.addSource?.(sourceId, rowSource(entry.lastFc, entry.preset));
      entry.draw(map, attachLayerInteractions);
    };
    addMissingSources();
  }

  /** Draw what the map style lacks. While the app replaces that style there is none, until the map says that it has one. */
  function addMissingSources(): void {
    if (map.getStyle && !map.getStyle()) return;
    for (const [sourceId, { addToStyle }] of mountedSources) if (!map.getSource?.(sourceId)) addToStyle?.();
  }
  map.on?.("style.load", addMissingSources);
  lifetime.closeWithMap(() => map.off?.("style.load", addMissingSources));

  const ready = waitForStyleWithFallback(map, options).then(async () => {
    if (options.bounds) fitTo(options.bounds);
    if (primarySource) await mountSingleSource(primarySource, options);
    else {
      const cleanups = bindPreviewInteractions(map, attachLayerInteractions, { sourceId: primaryId, options });
      lifetime.closeWithMap(() => void runCleanups(cleanups));
    }
    bus.emit("map.ready", { sourceId: primaryId }, { sourceId: primaryId });
  });

  const mounted: MountedMap = {
    get map() {
      return map;
    },
    ready,
    sourceId: primaryId,

    async addLayer(nextSource, layerOpts = {}) {
      lifetime.requireMap();
      const resolved = isHonuaSource(nextSource) ? nextSource : await resolveSource(nextSource);
      return mountSingleSource(resolved, layerOpts);
    },

    setFeatures(features, targetSourceId = primaryId) {
      const fc: FeatureCollection =
        "features" in features
          ? { ...features, features: features.features.filter(hasGeometry) }
          : { type: "FeatureCollection", features: features.filter(hasGeometry) };
      if (lifetime.isOver) return;
      const rows = mountedSources.get(targetSourceId)?.rows;
      rows?.release();
      if (rows) showFeatures(targetSourceId, fc);
      else map.getSource?.(targetSourceId)?.setData?.(fc);
    },

    async setFilter(expr: FilterExpr | null, targetSourceId = primaryId) {
      await mountedSources.get(targetSourceId)?.rows?.setFilter(expr);
    },

    loadedRows(targetSourceId = primaryId) {
      return mountedSources.get(targetSourceId)?.rows?.loadedRows ?? null;
    },

    setVisualization(preset: VisualizationPreset | null, targetSourceId = primaryId) {
      const entry = mountedSources.get(targetSourceId);
      if (!entry) return;
      const nextPreset = preset ?? undefined;
      requireDrawable(entry, nextPreset);
      if (entry.tileLayers === "images") return;
      if (map.getSource && !map.getSource(targetSourceId)) {
        entry.preset = nextPreset;
        return;
      }

      for (const lid of entry.layerIds) {
        if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      }

      const [shown, wanted] = [entry.preset, nextPreset].map((one) => JSON.stringify(clusterSourceOptions(one)));
      if (shown !== wanted && entry.lastFc) {
        if (map.getSource?.(targetSourceId)) map.removeSource?.(targetSourceId);
        map.addSource?.(targetSourceId, rowSource(entry.lastFc, nextPreset));
      }

      entry.preset = nextPreset;
      entry.draw(map, attachLayerInteractions);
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
        entry.releaseLayers();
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
