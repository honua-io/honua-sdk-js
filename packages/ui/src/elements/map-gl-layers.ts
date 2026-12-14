import type { VisualizationPreset } from "@honua/sdk";
import {
  DEFAULT_TERRAIN_DEM_URL,
  applyPrimaryLayerOpacity,
  buildOverlayLayerSpecs,
  buildPrimaryLayerSpecs,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  findFirstLabelLayerId,
  geometryForPreset,
  interpolateFeatureTemplate,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
  resolveMutedBasemapPalette,
  resolveOverlayPaintOpacity,
  syncOverlayAndPrimaryOrder,
} from "@honua/sdk/cartography";
import { clipFeaturesByLng } from "@honua/sdk/geometry";
import type { Feature, FeatureCollection } from "geojson";
import type { ExplorationSnapshot, LayerEntry } from "../types.js";
import type { MapEventPayload, MapGlHost, MapLibreLike } from "./map.js";

const DEM_SRC = "honua-terrain-dem";
const HS_LYR = "honua-terrain-hillshade";
const DRAW_SPECS = [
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

const isTruthy = (el: HTMLElement, name: string): boolean =>
  el.hasAttribute(name) && el.getAttribute(name) !== "false" && el.getAttribute(name) !== "0";

function splitLngFor(map: MapLibreLike, cv: HTMLDivElement | null, position: number): number | null {
  if (typeof map.unproject === "function") {
    try {
      const pt = map.unproject([((cv?.clientWidth ?? 800) * position) / 100, (cv?.clientHeight ?? 520) / 2]);
      if (pt && Number.isFinite(pt.lng)) return pt.lng;
    } catch {}
  }
  const b = map.getBounds?.();
  const [sw, ne] = [b?.getSouthWest?.(), b?.getNorthEast?.()];
  return sw && ne ? sw.lng + ((ne.lng - sw.lng) * position) / 100 : null;
}

interface OverlaySyncCtx {
  readonly pal: ReturnType<typeof resolveMutedBasemapPalette>;
  readonly theme: "dark" | "light";
  readonly swipe: ExplorationSnapshot["swipe"];
  readonly splitLng: number | null;
}

interface PrimaryWrapCtx {
  readonly snapshot: ExplorationSnapshot;
  readonly fillOpts: Parameters<typeof resolveFeatureFillColor>[2];
  readonly ghostCol: string;
}

export class MapGlLayerManager {
  readonly #h: MapGlHost;
  #pIds: string[] = [];
  #bLy = new Set<string>();
  #lVk = "";
  #lOrd = "";
  #cl = false;
  #t = false;
  #s = false;
  #u = "";

  constructor(host: MapGlHost) {
    this.#h = host;
  }

  reset(): void {
    this.#pIds = [];
    this.#bLy.clear();
    this.#lVk = this.#lOrd = this.#u = "";
    this.#cl = false;
  }

  applyTerrainSky(): void {
    const h = this.#h;
    if (!h.ml || !h.ready) return;
    const bm = h.lBm ?? h.glBridge.bmK(h.ls);
    this.#ensureTerrainDem(bm);
    this.#syncTerrainAndSky(bm);
  }

  #ensureTerrainDem(bm: string): void {
    const h = this.#h;
    const map = h.ml!;
    const isTBm = bm.toLowerCase() === "terrain";
    if (!isTruthy(h, "terrain") && !isTBm) return;
    const ta = h.getAttribute("terrain");
    const raw = ta && ta !== "true" && ta !== "1" ? ta.trim() : "";
    const key = raw || DEFAULT_TERRAIN_DEM_URL;
    try {
      if (map.getSource?.(DEM_SRC) && this.#u && this.#u !== key) {
        if (map.getLayer?.(HS_LYR)) map.removeLayer?.(HS_LYR);
        map.setTerrain?.(null);
        map.removeSource?.(DEM_SRC);
      }
      if (!map.getSource?.(DEM_SRC)) {
        map.addSource?.(DEM_SRC, buildTerrainDemSource(raw || undefined));
        this.#u = key;
      }
      if (isTBm && !map.getLayer?.(HS_LYR))
        map.addLayer?.(buildTerrainHillshadeLayer(DEM_SRC), findFirstLabelLayerId(map));
    } catch {}
  }

  #syncTerrainAndSky(bm: string): void {
    const h = this.#h;
    const map = h.ml!;
    if (typeof map.setTerrain === "function") {
      const hasT = isTruthy(h, "terrain");
      const exag = h.gn("terrain-exaggeration");
      try {
        if (hasT) map.setTerrain({ source: DEM_SRC, exaggeration: exag !== null && exag > 0 ? exag : 1.2 });
        else if (this.#t) map.setTerrain(null);
        this.#t = hasT;
      } catch {}
    }
    if (typeof map.setSky === "function") {
      const hasSky = isTruthy(h, "sky");
      try {
        if (hasSky) map.setSky(buildSkySpec(resolveMutedBasemapPalette(bm).dark));
        else if (this.#s) map.setSky(undefined);
        this.#s = hasSky;
      } catch {}
    }
  }

  syncDraw(): void {
    const map = this.#h.ml;
    if (!map || !this.#h.ready) return;
    const pts = this.#h.glBridge.dPt();
    const id = "honua-draw-src";
    const g =
      this.#h.glBridge.dGeom() ?? (pts.length >= 2 ? { type: "LineString" as const, coordinates: [...pts] } : null);
    const features: Feature[] = [
      ...(g ? [{ type: "Feature" as const, geometry: g, properties: {} }] : []),
      ...pts.map((coordinates) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates },
        properties: {},
      })),
    ];
    const fc: FeatureCollection = { type: "FeatureCollection", features };
    const existing = map.getSource?.(id);
    if (existing) {
      existing.setData?.(fc);
      return;
    }
    if (!features.length) return;
    map.addSource?.(id, { type: "geojson", data: fc });
    for (const [sfx, type, filter, paint] of DRAW_SPECS)
      map.addLayer?.({ id: `${id}-${sfx}`, type, source: id, filter, paint });
  }

  syncLayers(snapshot: ExplorationSnapshot): void {
    const map = this.#h.ml;
    if (!map || !this.#h.ready) return;
    const pal = resolveMutedBasemapPalette(this.#h.glBridge.bmK(snapshot));
    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitLng = swipe ? splitLngFor(map, this.#h.glDom.cv, swipe.position) : null;
    const ctx: OverlaySyncCtx = { pal, theme: pal.dark ? "dark" : "light", swipe, splitLng };
    for (const layer of snapshot.layers) if (layer.kind !== "primary" && layer.features) this.#syncOverlay(layer, ctx);
    this.#syncPrimary(snapshot, ctx);
    const ordKey = `${snapshot.layers.map((l) => l.id).join(",")}::${this.#pIds.join(",")}`;
    if (ordKey !== this.#lOrd) {
      this.#lOrd = ordKey;
      syncOverlayAndPrimaryOrder(map, snapshot.layers, this.#pIds);
    }
  }

  #setVis(ids: readonly string[], v: string): void {
    const map = this.#h.ml;
    if (map) for (const id of ids) if (map.getLayer?.(id)) map.setLayoutProperty?.(id, "visibility", v);
  }

  #setCur(v: string): void {
    const c = this.#h.ml?.getCanvas?.();
    if (c) c.style.cursor = v;
  }

  #syncOverlay(layer: LayerEntry, ctx: OverlaySyncCtx): void {
    const map = this.#h.ml!;
    const srcId = `honua-ctx-${layer.id}`;
    let feats = layer.features ?? [];
    if (ctx.swipe && ctx.splitLng !== null) {
      if (layer.id === ctx.swipe.beforeLayerId) feats = clipFeaturesByLng(feats, ctx.splitLng, "left");
      else if (layer.id === ctx.swipe.afterLayerId) feats = clipFeaturesByLng(feats, ctx.splitLng, "right");
    }
    const tag = (f: Feature, i: number) => ({
      ...f,
      properties: { ...(f.properties ?? {}), __honuaLayerId: layer.id, __honuaLayerIndex: i },
    });
    const fc: FeatureCollection = { type: "FeatureCollection", features: feats.map(tag) };
    if (!map.getSource?.(srcId)) {
      const before = findFirstLabelLayerId(map);
      map.addSource?.(srcId, { type: "geojson", data: fc });
      for (const { spec, underLabel } of buildOverlayLayerSpecs(srcId, layer, ctx.pal))
        map.addLayer?.(spec, underLabel ? before : undefined);
      this.#lOrd = "";
    } else map.getSource?.(srcId)?.setData?.(fc);
    const lids = [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`];
    if (layer.interactive && !this.#bLy.has(layer.id)) this.#bindOverlayEvents(layer.id, lids);
    const swVis = ctx.swipe && (layer.id === ctx.swipe.beforeLayerId || layer.id === ctx.swipe.afterLayerId);
    this.#setVis(lids, layer.visible || swVis ? "visible" : "none");
    const op = resolveOverlayPaintOpacity(layer.kind, layer.opacity ?? 1, ctx.theme);
    for (const [sfx, prop, val] of [
      ["fill", "fill-opacity", op.fill],
      ["line", "line-opacity", op.line],
      ["point", "circle-opacity", op.circle],
      ["point", "circle-stroke-opacity", op.circle],
    ] as const) {
      if (map.getLayer?.(`${srcId}-${sfx}`)) map.setPaintProperty?.(`${srcId}-${sfx}`, prop, val);
    }
  }

  #bindOverlayEvents(layerId: string, lids: readonly string[]): void {
    const map = this.#h.ml!;
    const br = this.#h.glBridge;
    this.#bLy.add(layerId);
    for (const lid of lids) {
      if (!map.getLayer?.(lid)) continue;
      map.on?.("click", lid, (ev: MapEventPayload) => {
        if (br.noCk()) return;
        const hit = ev?.features?.[0];
        const idx = Number((hit?.properties as Record<string, unknown> | null)?.__honuaLayerIndex);
        const orig = Number.isInteger(idx) ? br.sn()?.layers.find((l) => l.id === layerId)?.features?.[idx] : hit;
        const lngLat = ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined;
        if (orig) this.#h.emit("honua:layer-click", { layerId, feature: orig, lngLat });
      });
      map.on?.("mousemove", lid, () => this.#setCur("pointer"));
      map.on?.("mouseleave", lid, () => this.#setCur(""));
    }
  }

  #wrapGhost(f: Feature, idx: number, ctx: PrimaryWrapCtx): Feature {
    const base = { ...(f.properties ?? {}), __honuaId: this.#h.glBridge.fid(f, idx), __honuaColor: ctx.ghostCol };
    return {
      ...f,
      geometry: geometryForPreset(f.geometry, ctx.fillOpts.viz ?? null),
      properties: { ...base, __honuaRadius: 4.5, __honuaSelected: 0, __honuaAlert: 0, __honuaGhost: 1 },
    };
  }

  #wrapActive(f: Feature, idx: number, ctx: PrimaryWrapCtx): Feature {
    const fid = this.#h.glBridge.fid(f, idx);
    const viz = ctx.fillOpts.viz ?? null;
    const all = ctx.snapshot.allFeatures;
    const properties = {
      ...(f.properties ?? {}),
      __honuaId: fid,
      __honuaColor: resolveFeatureFillColor(f, all, ctx.fillOpts),
      __honuaRadius: resolveFeatureSymbolRadius(f, all, viz),
      __honuaSelected: ctx.snapshot.selectedFeatureId === fid ? 1 : 0,
      __honuaAlert: (f.properties as Record<string, unknown> | null)?.inRestrictedZone ? 1 : 0,
      __honuaGhost: 0,
    };
    return { ...f, geometry: geometryForPreset(f.geometry, viz), properties };
  }

  #buildPrimaryFc(snap: ExplorationSnapshot, ctx: OverlaySyncCtx, viz: VisualizationPreset | null): FeatureCollection {
    const h = this.#h;
    const pLayer = snap.layers.find((l) => l.kind === "primary");
    const colorField = h.ga("color-field") ?? snap.colorField;
    let activeF = h.followsSlice("filters") ? snap.features : snap.allFeatures;
    let ghostF = h.glBridge.ghosts(snap, viz);
    if (ctx.swipe && ctx.splitLng !== null) {
      const side =
        pLayer?.id === ctx.swipe.beforeLayerId ? "left" : pLayer?.id === ctx.swipe.afterLayerId ? "right" : null;
      if (side)
        [activeF, ghostF] = [
          clipFeaturesByLng(activeF, ctx.splitLng, side),
          clipFeaturesByLng(ghostF, ctx.splitLng, side),
        ];
    }
    const catMap = resolveFeatureCategoryMap(snap.allFeatures, snap.features, {
      viz,
      fallbackField: colorField,
      categoryColors: snap.categoryColors,
    });
    const getCategoryColor = h.cx ? (k: string) => h.cx!.getCategoryColor(k) : undefined;
    const fillOpts = { viz, theme: ctx.theme, colorField, catMap, getCategoryColor };
    const wrapCtx: PrimaryWrapCtx = { snapshot: snap, fillOpts, ghostCol: ctx.pal.dark ? "#64748b" : "#94a3b8" };
    return {
      type: "FeatureCollection",
      features: [
        ...ghostF.map((f, i) => this.#wrapGhost(f, i, wrapCtx)),
        ...activeF.map((f, i) => this.#wrapActive(f, i, wrapCtx)),
      ],
    };
  }

  #syncPrimary(snapshot: ExplorationSnapshot, ctx: OverlaySyncCtx): void {
    const map = this.#h.ml!;
    const pLayer = snapshot.layers.find((l) => l.kind === "primary");
    const pSrc = "honua-primary";
    const viz = this.#h.glBridge.gViz(snapshot);
    const wantCl = viz?.kind === "cluster";
    const vizKey = `${JSON.stringify(viz ?? "default")}::${ctx.theme[0]}`;
    const pFc = this.#buildPrimaryFc(snapshot, ctx, viz);
    if (!map.getSource?.(pSrc) || this.#cl !== wantCl || this.#lVk !== vizKey) {
      this.#rebuildPrimary(pFc, viz, ctx.theme);
      this.#bindPrimaryEvents(this.#h.ga("tooltip"));
      this.syncDraw();
      this.#lVk = vizKey;
    } else map.getSource?.(pSrc)?.setData?.(pFc);
    this.#setVis(this.#pIds, !pLayer || pLayer.visible ? "visible" : "none");
    applyPrimaryLayerOpacity(map, this.#pIds, { viz, opacity: pLayer?.opacity ?? 1 });
  }

  #rebuildPrimary(pFc: FeatureCollection, viz: VisualizationPreset | null, theme: "dark" | "light"): void {
    const map = this.#h.ml!;
    const pSrc = "honua-primary";
    const wantCl = viz?.kind === "cluster";
    for (const lid of this.#pIds) if (map.getLayer?.(lid)) map.removeLayer?.(lid);
    this.#pIds = [];
    this.#lOrd = "";
    if (!map.getSource?.(pSrc) || this.#cl !== wantCl) {
      if (map.getSource?.(pSrc)) map.removeSource?.(pSrc);
      const clOpts =
        wantCl && viz?.kind === "cluster"
          ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
          : {};
      map.addSource?.(pSrc, { type: "geojson", data: pFc, ...clOpts });
      this.#cl = wantCl;
    } else map.getSource?.(pSrc)?.setData?.(pFc);
    const before = findFirstLabelLayerId(map);
    for (const spec of buildPrimaryLayerSpecs(pSrc, viz, theme)) {
      const under = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap" ? before : undefined;
      map.addLayer?.(spec, under);
      this.#pIds.push(String(spec.id));
    }
  }

  #bindPrimaryEvents(tooltipTpl: string | null): void {
    const h = this.#h;
    const map = h.ml!;
    const br = h.glBridge;
    const pick = (ev: MapEventPayload) => {
      const hit = ev?.features?.find((f) => (f?.properties as Record<string, unknown> | null)?.__honuaGhost !== 1);
      const id = hit ? String((hit.properties as Record<string, unknown> | null)?.__honuaId ?? "") : "";
      return id ? br.sn()?.features.find((f, idx) => br.fid(f, idx) === id) : undefined;
    };
    const ttEl = h.glDom.tt;
    for (const lid of ["honua-primary-fill", "honua-primary-extrusion", "honua-primary-point"]) {
      if (!map.getLayer?.(lid)) continue;
      map.on?.("click", lid, (ev: MapEventPayload) => {
        const orig = br.noCk() ? undefined : pick(ev);
        if (orig) br.onSel(orig);
      });
      map.on?.("mousemove", lid, (ev: MapEventPayload) => {
        if (br.isDrw()) return this.#setCur("crosshair");
        const orig = pick(ev);
        if (!orig) return this.#setCur("");
        this.#setCur("pointer");
        h.cx?.hoverFeature(orig, h.ao);
        if (ttEl && tooltipTpl) {
          ttEl.innerHTML = interpolateFeatureTemplate(tooltipTpl, orig);
          ttEl.style.left = `${ev.point?.x ?? 20}px`;
          ttEl.style.top = `${ev.point?.y ?? 20}px`;
          ttEl.hidden = false;
        }
      });
      map.on?.("mouseleave", lid, () => {
        this.#setCur("");
        if (ttEl) ttEl.hidden = true;
        h.cx?.hoverFeature(null, h.ao);
      });
    }
  }
}
