import type { VisualizationPreset } from "@honua/sdk";
import {
  DEFAULT_TERRAIN_DEM_URL,
  DRAWN_ID,
  applyPrimaryLayerOpacity,
  buildOverlayLayerSpecs,
  buildPrimaryLayerSpecs,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  clusterSourceOptions,
  drawnIdOf,
  findFirstLabelLayerId,
  fitPresetToRows,
  geometryForPreset,
  interpolateFeatureTemplate,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
  resolveMutedBasemapPalette,
  resolveOverlayPaintOpacity,
  syncOverlayAndPrimaryOrder,
} from "@honua/sdk/cartography";
import { clipFeaturesByLng, hasGeometry } from "@honua/sdk/geometry";
import type { QueryFeature } from "@honua/sdk/query";
import type { Feature, FeatureCollection } from "geojson";
import type { ExplorationSnapshot, LayerEntry } from "../types.js";
import type { MapEventPayload, MapGlHost, MapLibreLike } from "./map.js";

const DEM_SOURCE_ID = "honua-terrain-dem";
const HILLSHADE_LAYER_ID = "honua-terrain-hillshade";
const DRAW_SOURCE_ID = "honua-draw-src";
const PRIMARY_SOURCE_ID = "honua-primary";
const INTERACTIVE_PRIMARY_LAYERS = ["fill", "extrusion", "outline", "point"].map(
  (part) => `${PRIMARY_SOURCE_ID}-${part}`,
);
const DRAW_LAYER_SPECS = [
  ["fill", "fill", ["==", ["geometry-type"], "Polygon"], { "fill-color": "#0b6e8c", "fill-opacity": 0.2 }],
  [
    "line",
    "line",
    ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]],
    { "line-color": "#0b6e8c", "line-width": 2.4, "line-dasharray": [4, 2] },
  ],
  [
    "pts",
    "circle",
    ["==", ["geometry-type"], "Point"],
    { "circle-radius": 4.5, "circle-color": "#fff", "circle-stroke-color": "#0b6e8c", "circle-stroke-width": 2 },
  ],
] as const;

const isTruthyAttr = (element: HTMLElement, name: string): boolean =>
  element.hasAttribute(name) && element.getAttribute(name) !== "false" && element.getAttribute(name) !== "0";

function swipeClipSide(layerId: string | undefined, swipe: ExplorationSnapshot["swipe"]): "left" | "right" | null {
  if (!layerId || !swipe?.active) return null;
  return layerId === swipe.beforeLayerId ? "left" : layerId === swipe.afterLayerId ? "right" : null;
}

function splitLngFor(map: MapLibreLike, canvas: HTMLDivElement | null, position: number): number | null {
  if (typeof map.unproject === "function") {
    try {
      const point = map.unproject([((canvas?.clientWidth ?? 800) * position) / 100, (canvas?.clientHeight ?? 520) / 2]);
      if (point && Number.isFinite(point.lng)) return point.lng;
    } catch {}
  }
  const bounds = map.getBounds?.();
  const [southWest, northEast] = [bounds?.getSouthWest?.(), bounds?.getNorthEast?.()];
  return southWest && northEast ? southWest.lng + ((northEast.lng - southWest.lng) * position) / 100 : null;
}

interface OverlaySyncContext {
  readonly palette: ReturnType<typeof resolveMutedBasemapPalette>;
  readonly theme: "dark" | "light";
  readonly swipe: ExplorationSnapshot["swipe"];
  readonly splitLng: number | null;
}

interface PrimaryWrapContext {
  readonly snapshot: ExplorationSnapshot;
  readonly fillOptions: Parameters<typeof resolveFeatureFillColor>[2];
  readonly ghostColor: string;
}

// Keep the original row index for fallback IDs and interactive overlay lookups.
function mapDrawableFeatures(
  rows: readonly QueryFeature[],
  wrap: (feature: Feature, index: number) => Feature,
): Feature[] {
  const features: Feature[] = [];
  rows.forEach((row, index) => {
    if (hasGeometry(row)) features.push(wrap(row, index));
  });
  return features;
}

export class MapGlLayerManager {
  readonly #host: MapGlHost;
  #primaryLayerIds: string[] = [];
  #boundLayerIds = new Set<string>();
  #lastVizKey = "";
  #lastOrderKey = "";
  /** How the primary source groups its points. */
  #grouping = "";
  #terrainEnabled = false;
  #skyEnabled = false;
  #terrainDemUrl = "";

  constructor(host: MapGlHost) {
    this.#host = host;
  }

  /** Draw everything again. The layers of the primary source stay known, because the old style can still have them. */
  reset(): void {
    this.#lastVizKey = this.#lastOrderKey = this.#terrainDemUrl = "";
  }

  applyTerrainSky(): void {
    const host = this.#host;
    if (!host.ml || !host.ready) return;
    const basemap = host.lBm ?? host.glBridge.bmK(host.ls);
    this.#ensureTerrainDem(basemap);
    this.#syncTerrainAndSky(basemap);
  }

  #ensureTerrainDem(basemap: string): void {
    const host = this.#host;
    const map = host.ml!;
    const isTerrainBasemap = basemap.toLowerCase() === "terrain";
    if (!isTruthyAttr(host, "terrain") && !isTerrainBasemap) return;
    const terrainAttr = host.getAttribute("terrain");
    const customDemUrl = terrainAttr && terrainAttr !== "true" && terrainAttr !== "1" ? terrainAttr.trim() : "";
    const demKey = customDemUrl || DEFAULT_TERRAIN_DEM_URL;
    try {
      if (map.getSource?.(DEM_SOURCE_ID) && this.#terrainDemUrl && this.#terrainDemUrl !== demKey) {
        if (map.getLayer?.(HILLSHADE_LAYER_ID)) map.removeLayer?.(HILLSHADE_LAYER_ID);
        map.setTerrain?.(null);
        map.removeSource?.(DEM_SOURCE_ID);
      }
      if (!map.getSource?.(DEM_SOURCE_ID)) {
        map.addSource?.(DEM_SOURCE_ID, buildTerrainDemSource(customDemUrl || undefined));
        this.#terrainDemUrl = demKey;
      }
      if (isTerrainBasemap && !map.getLayer?.(HILLSHADE_LAYER_ID))
        map.addLayer?.(buildTerrainHillshadeLayer(DEM_SOURCE_ID), findFirstLabelLayerId(map));
    } catch (error) {
      this.#reportLayerError("map-terrain-source", "Terrain layer failed to load", error);
    }
  }

  #reportLayerError(id: string, title: string, error: unknown): void {
    const detail = error instanceof Error ? error.message : String(error);
    this.#host.cx?.notify({ id, severity: "warning", title, detail });
  }

  #syncTerrainAndSky(basemap: string): void {
    const host = this.#host;
    const map = host.ml!;
    if (typeof map.setTerrain === "function") {
      const hasTerrain = isTruthyAttr(host, "terrain");
      const exaggeration = host.gn("terrain-exaggeration");
      const factor = exaggeration !== null && exaggeration > 0 ? exaggeration : 1.2;
      try {
        if (hasTerrain) map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: factor });
        else if (this.#terrainEnabled) map.setTerrain(null);
        this.#terrainEnabled = hasTerrain;
      } catch (error) {
        this.#reportLayerError("map-terrain", "Terrain could not be applied", error);
      }
    }
    if (typeof map.setSky === "function") {
      const hasSky = isTruthyAttr(host, "sky");
      try {
        if (hasSky) map.setSky(buildSkySpec(resolveMutedBasemapPalette(basemap).dark));
        else if (this.#skyEnabled) map.setSky(undefined);
        this.#skyEnabled = hasSky;
      } catch (error) {
        this.#reportLayerError("map-sky", "Sky could not be applied", error);
      }
    }
  }

  syncDraw(): void {
    const map = this.#host.ml;
    if (!map || !this.#host.ready) return;
    const points = this.#host.glBridge.dPt();
    const geometry =
      this.#host.glBridge.dGeom() ??
      (points.length >= 2 ? { type: "LineString" as const, coordinates: [...points] } : null);
    const features: Feature[] = [
      ...(geometry ? [{ type: "Feature" as const, geometry, properties: {} }] : []),
      ...points.map((coordinates) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates },
        properties: {},
      })),
    ];
    const collection: FeatureCollection = { type: "FeatureCollection", features };
    const existing = map.getSource?.(DRAW_SOURCE_ID);
    if (existing) return void existing.setData?.(collection);
    if (!features.length) return;
    map.addSource?.(DRAW_SOURCE_ID, { type: "geojson", data: collection });
    for (const [suffix, type, filter, paint] of DRAW_LAYER_SPECS)
      map.addLayer?.({ id: `${DRAW_SOURCE_ID}-${suffix}`, type, source: DRAW_SOURCE_ID, filter, paint });
  }

  syncLayers(snapshot: ExplorationSnapshot): void {
    const map = this.#host.ml;
    if (!map || !this.#host.ready) return;
    const palette = resolveMutedBasemapPalette(this.#host.glBridge.bmK(snapshot));
    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitLng = swipe ? splitLngFor(map, this.#host.glDom.cv, swipe.position) : null;
    const syncCtx: OverlaySyncContext = { palette, theme: palette.dark ? "dark" : "light", swipe, splitLng };
    for (const layer of snapshot.layers)
      if (layer.kind !== "primary" && layer.features) this.#syncOverlay(layer, syncCtx);
    this.#syncPrimary(snapshot, syncCtx);
    const orderKey = `${snapshot.layers.map((layer) => layer.id).join(",")}::${this.#primaryLayerIds.join(",")}`;
    if (orderKey !== this.#lastOrderKey) {
      this.#lastOrderKey = orderKey;
      syncOverlayAndPrimaryOrder(map, snapshot.layers, this.#primaryLayerIds);
    }
  }

  #setLayerVisibility(layerIds: readonly string[], visibility: string): void {
    const map = this.#host.ml;
    if (map) for (const id of layerIds) if (map.getLayer?.(id)) map.setLayoutProperty?.(id, "visibility", visibility);
  }

  #setCursor(cursor: string): void {
    const canvas = this.#host.ml?.getCanvas?.();
    if (canvas) canvas.style.cursor = cursor;
  }

  #syncOverlay(layer: LayerEntry, syncCtx: OverlaySyncContext): void {
    const map = this.#host.ml!;
    const sourceId = `honua-ctx-${layer.id}`;
    const clipSide = swipeClipSide(layer.id, syncCtx.swipe);
    const tagFeature = (feature: Feature, index: number) => ({
      ...feature,
      properties: { ...(feature.properties ?? {}), __honuaLayerId: layer.id, __honuaLayerIndex: index },
    });
    let features = mapDrawableFeatures(layer.features ?? [], tagFeature);
    if (clipSide && syncCtx.splitLng !== null) features = clipFeaturesByLng(features, syncCtx.splitLng, clipSide);
    const collection: FeatureCollection = { type: "FeatureCollection", features };
    if (!map.getSource?.(sourceId)) {
      const beforeLayerId = findFirstLabelLayerId(map);
      map.addSource?.(sourceId, { type: "geojson", data: collection });
      for (const { spec, underLabel } of buildOverlayLayerSpecs(sourceId, layer, syncCtx.palette))
        map.addLayer?.(spec, underLabel ? beforeLayerId : undefined);
      this.#lastOrderKey = "";
    } else map.getSource?.(sourceId)?.setData?.(collection);
    const layerIds = [`${sourceId}-point`, `${sourceId}-fill`, `${sourceId}-line`];
    if (layer.interactive && !this.#boundLayerIds.has(layer.id)) this.#bindOverlayEvents(layer.id, layerIds);
    this.#setLayerVisibility(layerIds, layer.visible || clipSide !== null ? "visible" : "none");
    const opacity = resolveOverlayPaintOpacity(layer.kind, layer.opacity ?? 1, syncCtx.theme);
    for (const [suffix, property, value] of [
      ["fill", "fill-opacity", opacity.fill],
      ["line", "line-opacity", opacity.line],
      ["point", "circle-opacity", opacity.circle],
      ["point", "circle-stroke-opacity", opacity.circle],
    ] as const)
      if (map.getLayer?.(`${sourceId}-${suffix}`)) map.setPaintProperty?.(`${sourceId}-${suffix}`, property, value);
  }

  #bindOverlayEvents(layerId: string, layerIds: readonly string[]): void {
    const map = this.#host.ml!;
    const bridge = this.#host.glBridge;
    this.#boundLayerIds.add(layerId);
    map.on?.("click", layerIds, (event: MapEventPayload) => {
      if (bridge.noCk()) return;
      const hit = event?.features?.[0];
      const featureIndex = Number((hit?.properties as Record<string, unknown> | null)?.__honuaLayerIndex);
      const original = Number.isInteger(featureIndex)
        ? bridge.sn()?.layers.find((entry) => entry.id === layerId)?.features?.[featureIndex]
        : hit;
      const coord = event?.lngLat;
      const lngLat = coord ? ([Number(coord.lng), Number(coord.lat)] as [number, number]) : undefined;
      if (original) this.#host.emit("honua:layer-click", { layerId, feature: original, lngLat });
    });
    map.on?.("mousemove", layerIds, () => this.#setCursor("pointer"));
    map.on?.("mouseleave", layerIds, () => this.#setCursor(""));
  }

  #wrapGhostFeature(feature: Feature, index: number, wrapCtx: PrimaryWrapContext): Feature {
    const props = {
      ...(feature.properties ?? {}),
      [DRAWN_ID]: feature.id ?? this.#host.glBridge.fid(feature, index),
      __honuaColor: wrapCtx.ghostColor,
      __honuaRadius: 4.5,
      __honuaSelected: 0,
      __honuaGhost: 1,
    };
    return { ...feature, properties: props };
  }

  #wrapActiveFeature(feature: Feature, index: number, wrapCtx: PrimaryWrapContext): Feature {
    const featureId = this.#host.glBridge.fid(feature, index);
    const viz = wrapCtx.fillOptions.viz ?? null;
    const allFeatures = wrapCtx.snapshot.allFeatures;
    const properties = {
      ...(feature.properties ?? {}),
      [DRAWN_ID]: feature.id ?? featureId,
      __honuaColor: resolveFeatureFillColor(feature, allFeatures, wrapCtx.fillOptions),
      __honuaRadius: resolveFeatureSymbolRadius(feature, allFeatures, viz),
      __honuaSelected: wrapCtx.snapshot.selectedFeatureId === featureId ? 1 : 0,
      __honuaGhost: 0,
    };
    return { ...feature, properties };
  }

  #buildPrimaryFc(
    snapshot: ExplorationSnapshot,
    syncCtx: OverlaySyncContext,
    preset: VisualizationPreset | null,
  ): FeatureCollection {
    const host = this.#host;
    const viz = fitPresetToRows(preset, snapshot.allFeatures);
    const primaryLayer = snapshot.layers.find((entry) => entry.kind === "primary");
    const colorField = host.ga("color-field") ?? snapshot.colorField;
    const activeFeatures = host.followsSlice("filters") ? snapshot.features : snapshot.allFeatures;
    const ghostFeatures = host.glBridge.ghosts(snapshot, viz);
    const clipSide = swipeClipSide(primaryLayer?.id, syncCtx.swipe);
    const catMap = resolveFeatureCategoryMap(snapshot.allFeatures, snapshot.features, {
      viz,
      fallbackField: colorField,
      categoryColors: snapshot.categoryColors,
    });
    const getCategoryColor = host.cx ? (category: string) => host.cx!.getCategoryColor(category) : undefined;
    const fillOptions = { viz, theme: syncCtx.theme, colorField, catMap, getCategoryColor };
    const wrapCtx = { snapshot, fillOptions, ghostColor: syncCtx.palette.dark ? "#64748b" : "#94a3b8" };
    let features = [
      ...mapDrawableFeatures(ghostFeatures, (feature, index) => this.#wrapGhostFeature(feature, index, wrapCtx)),
      ...mapDrawableFeatures(activeFeatures, (feature, index) => this.#wrapActiveFeature(feature, index, wrapCtx)),
    ];
    if (clipSide && syncCtx.splitLng !== null) features = clipFeaturesByLng(features, syncCtx.splitLng, clipSide);
    if (viz) for (const feature of features) feature.geometry = geometryForPreset(feature.geometry, viz);
    return { type: "FeatureCollection", features };
  }

  #syncPrimary(snapshot: ExplorationSnapshot, syncCtx: OverlaySyncContext): void {
    const map = this.#host.ml!;
    const primaryLayer = snapshot.layers.find((entry) => entry.kind === "primary");
    const viz = this.#host.glBridge.gViz(snapshot);
    const vizKey = `${JSON.stringify(viz ?? "default")}::${syncCtx.theme[0]}`;
    const primaryFc = this.#buildPrimaryFc(snapshot, syncCtx, viz);
    if (!map.getSource?.(PRIMARY_SOURCE_ID) || this.#lastVizKey !== vizKey) {
      this.#rebuildPrimary(primaryFc, viz, syncCtx.theme);
      if (!this.#boundLayerIds.has(PRIMARY_SOURCE_ID)) this.#bindPrimaryEvents();
      this.syncDraw();
      this.#lastVizKey = vizKey;
    } else map.getSource?.(PRIMARY_SOURCE_ID)?.setData?.(primaryFc);
    this.#setLayerVisibility(this.#primaryLayerIds, !primaryLayer || primaryLayer.visible ? "visible" : "none");
    applyPrimaryLayerOpacity(map, this.#primaryLayerIds, { viz, opacity: primaryLayer?.opacity ?? 1 });
  }

  #rebuildPrimary(primaryFc: FeatureCollection, viz: VisualizationPreset | null, theme: "dark" | "light"): void {
    const map = this.#host.ml!;
    const clusterOptions = clusterSourceOptions(viz);
    const grouping = JSON.stringify(clusterOptions);
    for (const layerId of this.#primaryLayerIds) if (map.getLayer?.(layerId)) map.removeLayer?.(layerId);
    this.#primaryLayerIds = [];
    this.#lastOrderKey = "";
    if (!map.getSource?.(PRIMARY_SOURCE_ID) || this.#grouping !== grouping) {
      if (map.getSource?.(PRIMARY_SOURCE_ID)) map.removeSource?.(PRIMARY_SOURCE_ID);
      map.addSource?.(PRIMARY_SOURCE_ID, { type: "geojson", data: primaryFc, ...clusterOptions });
      this.#grouping = grouping;
    } else map.getSource?.(PRIMARY_SOURCE_ID)?.setData?.(primaryFc);
    const beforeLayerId = findFirstLabelLayerId(map);
    for (const spec of buildPrimaryLayerSpecs(PRIMARY_SOURCE_ID, viz, theme)) {
      const under = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap" ? beforeLayerId : undefined;
      map.addLayer?.(spec, under);
      this.#primaryLayerIds.push(String(spec.id));
    }
  }

  #bindPrimaryEvents(): void {
    this.#boundLayerIds.add(PRIMARY_SOURCE_ID);
    const host = this.#host;
    const map = host.ml!;
    const bridge = host.glBridge;
    const pickFeature = (event: MapEventPayload) => {
      const hit = event?.features?.find((feat) => feat.properties?.__honuaGhost !== 1);
      const id = drawnIdOf(hit);
      if (id === undefined) return undefined;
      return bridge.sn()?.features.find((feat, idx) => (feat.id ?? bridge.fid(feat, idx)) === id);
    };
    const tooltipEl = host.glDom.tt;
    map.on?.("click", INTERACTIVE_PRIMARY_LAYERS, (event: MapEventPayload) => {
      const original = bridge.noCk() ? undefined : pickFeature(event);
      if (original) bridge.onSel(original);
    });
    map.on?.("mousemove", INTERACTIVE_PRIMARY_LAYERS, (event: MapEventPayload) => {
      if (bridge.isDrw()) return this.#setCursor("crosshair");
      const original = pickFeature(event);
      if (!original) return this.#setCursor("");
      this.#setCursor("pointer");
      host.cx?.hoverFeature(original, host.ao);
      const template = host.ga("tooltip");
      if (tooltipEl && template) {
        tooltipEl.innerHTML = interpolateFeatureTemplate(template, original);
        tooltipEl.style.left = `${event.point?.x ?? 20}px`;
        tooltipEl.style.top = `${event.point?.y ?? 20}px`;
        tooltipEl.hidden = false;
      }
    });
    map.on?.("mouseleave", INTERACTIVE_PRIMARY_LAYERS, () => {
      this.#setCursor("");
      if (tooltipEl) tooltipEl.hidden = true;
      host.cx?.hoverFeature(null, host.ao);
    });
  }
}
