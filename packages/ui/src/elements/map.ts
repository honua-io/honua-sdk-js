import { createHonua, escapeHtml } from "@honua/sdk";
import type { HonuaClient, MountedMap } from "@honua/sdk";
import type { BBox, Feature, FeatureCollection, Geometry } from "geojson";
import { getRegisteredHonuaSource } from "../context-protocol.js";
import { createExplorationContext, getFeatureId } from "../context.js";
import { ICONS, formatCellValue, formatLabel, interpolateFeatureTemplate, parseCsvList } from "../format.js";
import { parseDeclarativeActionString } from "../interactions.js";
import type { ExplorationSnapshot, LayerEntry } from "../types.js";
import { HonuaBaseElement } from "./base.js";

type HonuaMapLike = MountedMap["map"];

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

function parseCenter(attr: string | null): [number, number] | null {
  if (!attr) return null;
  const parts = attr.split(",").map((s) => Number(s.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return [parts[0], parts[1]];
  }
  return null;
}

function computeBBox(features: readonly Feature[]): BBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      if (coords[0] < minX) minX = coords[0];
      if (coords[1] < minY) minY = coords[1];
      if (coords[0] > maxX) maxX = coords[0];
      if (coords[1] > maxY) maxY = coords[1];
      return;
    }
    for (const c of coords) visit(c);
  };
  for (const f of features) {
    if (f.geometry && "coordinates" in f.geometry) {
      visit(f.geometry.coordinates);
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

function buildLocalMapStyle(theme: "light" | "dark"): Record<string, unknown> {
  return {
    version: 8,
    name: `honua-${theme}`,
    sources: {},
    layers: [
      {
        id: "honua-bg",
        type: "background",
        paint: {
          "background-color": theme === "dark" ? "#0b1926" : "#d8e6f0",
        },
      },
    ],
  };
}

function detectWebGLSupport(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * `<honua-map>` — Declarative interactive map bound to `<honua-exploration>` (or standalone via `source`).
 * Renders via MapLibre GL when WebGL + `maplibre-gl` are available, with a crisp interactive SVG cartographic
 * fallback for WebGL-less environments (e.g., jsdom tests).
 */
export class HonuaMapElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "center",
    "zoom",
    "basemap",
    "popup-fields",
    "popup-title",
    "tooltip",
    "color-field",
    "on-select",
    "for",
    "exploration",
    "map",
  ] as const;

  private shellEl: HTMLDivElement | null = null;
  private canvasHostEl: HTMLDivElement | null = null;
  private popupEl: HTMLDivElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private maplibreInstance: HonuaMapLike | null = null;
  private mapReady = false;
  private useSvgFallback = false;
  private svgZoom = 1;
  private svgPanX = 0;
  private svgPanY = 0;
  private standaloneClient: HonuaClient | null = null;
  private lastSnapshot: ExplorationSnapshot | null = null;
  private mapInitStarted = false;
  private lastRenderedStyleTheme: string | null = null;
  private boundInteractiveLayers = new Set<string>();

  constructor() {
    super("map");
  }

  get map(): HonuaMapLike | null {
    return this.maplibreInstance;
  }

  /** Repaints MapLibre background & context layers (or SVG fallback) immediately after a theme/basemap toggle. */
  syncTheme(): void {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    if (this.useSvgFallback) {
      this.renderSvgMap(snap);
      return;
    }
    this.applyThemePaint(snap);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "basemap") {
      this.syncTheme();
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override onConnected(): void {
    this.ensureDom();
    const onSelectAttr = this.getAttribute("on-select");
    if (onSelectAttr && this.explorationContext) {
      this.explorationContext.addRules(parseDeclarativeActionString("feature.selected", onSelectAttr, this.actorId));
    }

    const colorField = this.getAttribute("color-field");
    if (colorField && this.explorationContext) {
      this.explorationContext.setColorField(colorField, { actorId: this.actorId });
    }

    // Standalone `<honua-map source="...">` outside `<honua-exploration>`
    if (!this.explorationContext && this.getAttribute("source")) {
      const localCtx = createExplorationContext({
        sourceId: this.getAttribute("source") ?? "map",
        colorField: colorField ?? undefined,
      });
      this.context = localCtx;
      void this.hydrateStandaloneSource(localCtx, this.getAttribute("source")!);
    }

    void this.initMapRenderer();
  }

  protected override onDisconnected(): void {
    if (this.maplibreInstance) {
      try {
        this.maplibreInstance.remove?.();
      } catch {
        // ignore remove errors
      }
      this.maplibreInstance = null;
    }
    this.mapReady = false;
    this.mapInitStarted = false;
    this.boundInteractiveLayers.clear();
    if (this.standaloneClient) {
      void this.standaloneClient.dispose();
      this.standaloneClient = null;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.lastSnapshot = snapshot;
    this.ensureDom();
    this.updateStatus(snapshot);
    this.updatePopup(snapshot);

    if (this.useSvgFallback) {
      this.renderSvgMap(snapshot);
      return;
    }

    if (this.mapReady && this.maplibreInstance) {
      this.applyThemePaint(snapshot);
      this.syncMapLibreLayers(snapshot);
    }
  }

  private applyThemePaint(snapshot: ExplorationSnapshot): void {
    if (!this.mapReady || !this.maplibreInstance) return;
    const theme = this.resolveThemeMode();
    if (this.lastRenderedStyleTheme === theme) return;
    this.lastRenderedStyleTheme = theme;
    this.maplibreInstance.setPaintProperty?.("honua-bg", "background-color", theme === "dark" ? "#0b1926" : "#d8e6f0");
    for (const layer of snapshot.layers) {
      if (layer.kind === "context") {
        const srcId = `honua-ctx-${layer.id}`;
        if (this.maplibreInstance.getLayer?.(`${srcId}-fill`)) {
          this.maplibreInstance.setPaintProperty?.(
            `${srcId}-fill`,
            "fill-color",
            theme === "dark" ? "#152536" : "#edf2ee",
          );
        }
        if (this.maplibreInstance.getLayer?.(`${srcId}-line`)) {
          this.maplibreInstance.setPaintProperty?.(
            `${srcId}-line`,
            "line-color",
            theme === "dark" ? "#294159" : "#bdd0c7",
          );
        }
      }
    }
  }

  private fallbackToSvg(failedMap?: HonuaMapLike | null): void {
    if (this.useSvgFallback) return;
    this.useSvgFallback = true;
    this.mapReady = false;
    this.boundInteractiveLayers.clear();
    const target = failedMap ?? this.maplibreInstance;
    if (target) {
      try {
        target.remove?.();
      } catch {
        // ignore remove errors during fallback
      }
      if (this.maplibreInstance === target) {
        this.maplibreInstance = null;
      }
    }
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (snap) {
      this.updateStatus(snap);
      this.renderSvgMap(snap);
    }
  }

  protected override renderDisconnected(): void {
    this.ensureDom();
  }

  private resolveThemeMode(): "light" | "dark" {
    const basemap = this.getAttribute("basemap");
    if (basemap === "dark") return "dark";
    if (basemap === "light") return "light";
    const hostTheme = this.closest("[theme],[data-honua-theme]");
    const attr = hostTheme?.getAttribute("theme") ?? hostTheme?.getAttribute("data-honua-theme");
    return attr === "dark" ? "dark" : "light";
  }

  private ensureDom(): void {
    if (this.shellEl) return;
    this.innerHTML = "";

    const shell = document.createElement("div");
    shell.className = "honua-map-shell";

    const canvasHost = document.createElement("div");
    canvasHost.className = "honua-map-canvas";
    shell.appendChild(canvasHost);

    const hud = document.createElement("div");
    hud.className = "honua-map-hud";
    hud.innerHTML = `
      <button type="button" class="honua-btn" data-map-action="zoom-in" aria-label="Zoom in">${ICONS.plus}</button>
      <button type="button" class="honua-btn" data-map-action="zoom-out" aria-label="Zoom out">${ICONS.minus}</button>
      <button type="button" class="honua-btn" data-map-action="fit" aria-label="Reset view">${ICONS.fit}</button>
    `;
    hud.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-map-action]");
      if (!btn) return;
      const action = btn.dataset.mapAction;
      if (action === "zoom-in") this.zoomBy(1);
      else if (action === "zoom-out") this.zoomBy(-1);
      else if (action === "fit") this.fitToData();
    });
    shell.appendChild(hud);

    const popup = document.createElement("div");
    popup.className = "honua-map-popup";
    popup.hidden = true;
    shell.appendChild(popup);

    const tooltip = document.createElement("div");
    tooltip.className = "honua-map-tooltip";
    tooltip.hidden = true;
    shell.appendChild(tooltip);

    const status = document.createElement("div");
    status.className = "honua-map-status";
    status.textContent = "Loading map…";
    shell.appendChild(status);

    this.appendChild(shell);
    this.shellEl = shell;
    this.canvasHostEl = canvasHost;
    this.popupEl = popup;
    this.tooltipEl = tooltip;
    this.statusEl = status;
  }

  private async hydrateStandaloneSource(
    ctx: ReturnType<typeof createExplorationContext>,
    sourceName: string,
  ): Promise<void> {
    const reg = getRegisteredHonuaSource(sourceName);
    if (reg) {
      if ("query" in reg && typeof reg.query === "function") {
        await ctx.attachSource(reg);
      } else if ("features" in reg) {
        if (reg.layers) {
          for (const l of reg.layers) ctx.registerLayer(l);
        }
        ctx.setFeatures(reg.features, {
          sourceId: reg.id ?? sourceName,
          fields: reg.fields,
          capabilities: reg.capabilities,
          colorField: reg.colorField ?? this.getAttribute("color-field") ?? undefined,
        });
      }
      return;
    }

    this.standaloneClient = createHonua();
    try {
      const src = await this.standaloneClient.open(sourceName);
      await ctx.attachSource(src, { colorField: this.getAttribute("color-field") ?? undefined });
    } catch (err) {
      ctx.notify({
        severity: "error",
        title: "Map source failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async initMapRenderer(): Promise<void> {
    if (this.mapInitStarted || !this.canvasHostEl) return;
    this.mapInitStarted = true;

    if (!detectWebGLSupport()) {
      this.useSvgFallback = true;
      if (this.lastSnapshot) this.renderSvgMap(this.lastSnapshot);
      return;
    }

    try {
      const mod = await import("maplibre-gl").catch(() => null);
      const maplibre = (mod as any)?.default ?? mod;
      if (!maplibre || typeof maplibre.Map !== "function" || !this.isConnected) {
        this.useSvgFallback = true;
        if (this.lastSnapshot) this.renderSvgMap(this.lastSnapshot);
        return;
      }

      ensureMapLibreWorkerUrl(maplibre);

      const basemapAttr = this.getAttribute("basemap");
      const theme = this.resolveThemeMode();
      this.lastRenderedStyleTheme = theme;
      const style = basemapAttr && /^https?:\/\//i.test(basemapAttr) ? basemapAttr : buildLocalMapStyle(theme);
      const center = parseCenter(this.getAttribute("center")) ?? [-156.45, 20.82];
      const zoomAttr = Number(this.getAttribute("zoom"));
      const zoom = Number.isFinite(zoomAttr) && this.getAttribute("zoom") !== null ? zoomAttr : 10;

      const map: HonuaMapLike = new maplibre.Map({
        container: this.canvasHostEl,
        style,
        center,
        zoom,
        attributionControl: false,
      });

      this.maplibreInstance = map;
      map.on?.("load", () => {
        if (!this.isConnected || this.useSvgFallback) return;
        this.mapReady = true;
        if (this.lastSnapshot) {
          this.syncMapLibreLayers(this.lastSnapshot);
          if (!this.getAttribute("center")) {
            this.fitToData();
          }
        }
      });

      map.on?.("click", (ev: any) => {
        if (!ev?.lngLat) return;
        this.dispatchEvent(
          new CustomEvent("honua:map-click", {
            bubbles: true,
            composed: true,
            detail: {
              lngLat: [Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number],
              point: ev.point ? ([Number(ev.point.x), Number(ev.point.y)] as [number, number]) : undefined,
            },
          }),
        );
      });

      map.on?.("error", () => {
        if (!this.mapReady && this.isConnected) {
          this.fallbackToSvg(map);
        }
      });
    } catch {
      this.fallbackToSvg();
    }
  }

  private syncMapLibreLayers(snapshot: ExplorationSnapshot): void {
    const map = this.maplibreInstance;
    if (!map || !this.mapReady) return;
    const theme = this.resolveThemeMode();

    // 1. Sync context / overlay / zone layers first (underneath primary data)
    for (const layer of snapshot.layers) {
      if (layer.kind === "primary" || !layer.features) continue;
      const srcId = `honua-ctx-${layer.id}`;
      const indexedFeatures = layer.features.map((f, idx) => ({
        ...f,
        properties: {
          ...(f.properties ?? {}),
          __honuaLayerId: layer.id,
          __honuaLayerIndex: idx,
        },
      }));
      const fc: FeatureCollection = { type: "FeatureCollection", features: indexedFeatures };
      if (!map.getSource?.(srcId)) {
        map.addSource?.(srcId, { type: "geojson", data: fc });
        if (layer.kind === "zone") {
          map.addLayer?.({
            id: `${srcId}-fill`,
            type: "fill",
            source: srcId,
            filter: ["==", ["geometry-type"], "Polygon"],
            paint: {
              "fill-color": layer.color ?? "#f2555a",
              "fill-opacity": theme === "dark" ? 0.2 : 0.16,
            },
          });
          map.addLayer?.({
            id: `${srcId}-line`,
            type: "line",
            source: srcId,
            filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]],
            paint: {
              "line-color": layer.color ?? "#f2555a",
              "line-width": 2,
              "line-dasharray": [3, 2],
            },
          });
          map.addLayer?.({
            id: `${srcId}-point`,
            type: "circle",
            source: srcId,
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 7,
              "circle-color": layer.color ?? "#f2555a",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
        } else {
          const isOverlay = layer.kind === "overlay";
          map.addLayer?.({
            id: `${srcId}-fill`,
            type: "fill",
            source: srcId,
            filter: ["==", ["geometry-type"], "Polygon"],
            paint: {
              "fill-color": layer.color ?? (theme === "dark" ? "#152536" : "#edf2ee"),
              "fill-opacity": isOverlay ? 0.24 : 0.96,
            },
          });
          map.addLayer?.({
            id: `${srcId}-line`,
            type: "line",
            source: srcId,
            filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]],
            paint: {
              "line-color": isOverlay
                ? (layer.color ?? (theme === "dark" ? "#3b5670" : "#9db0be"))
                : theme === "dark"
                  ? "#2d4863"
                  : "#b2c5bb",
              "line-width": isOverlay ? 2.2 : 1.3,
              ...(isOverlay ? { "line-dasharray": [4, 3] } : {}),
            },
          });
          if (isOverlay) {
            map.addLayer?.({
              id: `${srcId}-point`,
              type: "circle",
              source: srcId,
              filter: ["==", ["geometry-type"], "Point"],
              paint: {
                "circle-radius": 7.5,
                "circle-color": layer.color ?? "#f59e0b",
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2,
              },
            });
          }
        }
      } else {
        map.getSource?.(srcId)?.setData?.(fc);
      }

      if (layer.interactive && !this.boundInteractiveLayers.has(layer.id)) {
        this.boundInteractiveLayers.add(layer.id);
        const layerId = layer.id;
        for (const lid of [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`]) {
          if (!map.getLayer?.(lid)) continue;
          map.on?.("click", lid, (ev: any) => {
            const hit = ev?.features?.[0];
            const idx = Number(hit?.properties?.__honuaLayerIndex);
            const currentLayer = this.lastSnapshot?.layers.find((l) => l.id === layerId);
            const original = Number.isInteger(idx) ? currentLayer?.features?.[idx] : hit;
            if (!original) return;
            this.dispatchEvent(
              new CustomEvent("honua:layer-click", {
                bubbles: true,
                composed: true,
                detail: {
                  layerId,
                  feature: original,
                  lngLat: ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined,
                },
              }),
            );
          });
          map.on?.("mousemove", lid, () => {
            const canvas = map.getCanvas?.();
            if (canvas) canvas.style.cursor = "pointer";
          });
          map.on?.("mouseleave", lid, () => {
            const canvas = map.getCanvas?.();
            if (canvas) canvas.style.cursor = "";
          });
        }
      }

      const vis = layer.visible ? "visible" : "none";
      for (const lid of [`${srcId}-fill`, `${srcId}-line`, `${srcId}-point`]) {
        if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", vis);
      }
    }

    // 2. Sync primary interactive feature layer
    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    const primaryVisible = primaryLayer ? primaryLayer.visible : true;
    const primarySrcId = "honua-primary";
    const coloredFeatures = snapshot.features.map((f, idx) => {
      const fid = getFeatureId(f, idx);
      const color = this.resolveFeatureColor(f, snapshot);
      const isSelected = snapshot.selectedFeatureId === fid;
      const isAlert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
      return {
        ...f,
        properties: {
          ...(f.properties ?? {}),
          __honuaId: fid,
          __honuaColor: color,
          __honuaSelected: isSelected ? 1 : 0,
          __honuaAlert: isAlert ? 1 : 0,
        },
      };
    });
    const primaryFc: FeatureCollection = { type: "FeatureCollection", features: coloredFeatures };

    if (!map.getSource?.(primarySrcId)) {
      map.addSource?.(primarySrcId, { type: "geojson", data: primaryFc });
      map.addLayer?.({
        id: "honua-primary-fill",
        type: "fill",
        source: primarySrcId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-color": ["get", "__honuaColor"],
          "fill-opacity": ["case", ["==", ["get", "__honuaSelected"], 1], 0.92, 0.72],
        },
      });
      map.addLayer?.({
        id: "honua-primary-outline",
        type: "line",
        source: primarySrcId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "__honuaSelected"], 1],
            theme === "dark" ? "#ffffff" : "#0b1117",
            theme === "dark" ? "#0f1a24" : "#ffffff",
          ],
          "line-width": ["case", ["==", ["get", "__honuaSelected"], 1], 3, 1.2],
        },
      });
      map.addLayer?.({
        id: "honua-primary-point-halo",
        type: "circle",
        source: primarySrcId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "__honuaAlert"], 1],
            16,
            ["==", ["get", "__honuaSelected"], 1],
            14,
            10,
          ],
          "circle-color": ["case", ["==", ["get", "__honuaAlert"], 1], "#f2555a", ["get", "__honuaColor"]],
          "circle-opacity": ["case", ["==", ["get", "__honuaAlert"], 1], 0.32, 0.22],
        },
      });
      map.addLayer?.({
        id: "honua-primary-point",
        type: "circle",
        source: primarySrcId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": ["case", ["==", ["get", "__honuaSelected"], 1], 8.5, 6.5],
          "circle-color": ["case", ["==", ["get", "__honuaAlert"], 1], "#f2555a", ["get", "__honuaColor"]],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });

      const interactiveLayers = ["honua-primary-fill", "honua-primary-point"];
      for (const lid of interactiveLayers) {
        map.on?.("click", lid, (ev: any) => {
          const hit = ev?.features?.[0];
          const fid = hit?.properties?.__honuaId;
          const original = this.findFeatureById(String(fid ?? ""));
          if (original && this.explorationContext) {
            this.explorationContext.selectFeature(original, { actorId: this.actorId, openDrawer: true });
          }
        });
        map.on?.("mousemove", lid, (ev: any) => {
          const canvas = map.getCanvas?.();
          if (canvas) canvas.style.cursor = "pointer";
          const hit = ev?.features?.[0];
          const fid = hit?.properties?.__honuaId;
          const original = this.findFeatureById(String(fid ?? ""));
          if (original && this.explorationContext) {
            this.explorationContext.hoverFeature(original, { actorId: this.actorId });
            this.showTooltip(original, ev.point?.x ?? 20, ev.point?.y ?? 20);
          }
        });
        map.on?.("mouseleave", lid, () => {
          const canvas = map.getCanvas?.();
          if (canvas) canvas.style.cursor = "";
          this.hideTooltip();
          this.explorationContext?.hoverFeature(null, { actorId: this.actorId });
        });
      }
    } else {
      map.getSource?.(primarySrcId)?.setData?.(primaryFc);
    }

    const pVis = primaryVisible ? "visible" : "none";
    for (const lid of [
      "honua-primary-fill",
      "honua-primary-outline",
      "honua-primary-point-halo",
      "honua-primary-point",
    ]) {
      if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", pVis);
    }
  }

  private renderSvgMap(snapshot: ExplorationSnapshot): void {
    if (!this.canvasHostEl) return;
    const contextFeatures = snapshot.layers
      .filter((l) => l.kind !== "primary" && l.visible && l.features)
      .flatMap((l) => l.features ?? []);
    const allForBounds = [...contextFeatures, ...snapshot.allFeatures];
    const bbox = computeBBox(allForBounds) ?? [-156.7, 20.6, -156.0, 21.0];

    const width = 800;
    const height = 520;
    const pad = 28;
    const spanX = Math.max(0.001, bbox[2] - bbox[0]);
    const spanY = Math.max(0.001, bbox[3] - bbox[1]);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY) * this.svgZoom;
    const midX = (bbox[0] + bbox[2]) / 2;
    const midY = (bbox[1] + bbox[3]) / 2;

    const project = (lng: number, lat: number): [number, number] => [
      width / 2 + (lng - midX) * scale + this.svgPanX,
      height / 2 - (lat - midY) * scale + this.svgPanY,
    ];

    const geomToPath = (geom: Geometry): string => {
      if (geom.type === "Polygon") {
        return geom.coordinates
          .map(
            (ring) =>
              `${ring
                .map(([x, y], i) => {
                  const [px, py] = project(x, y);
                  return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
                })
                .join(" ")} Z`,
          )
          .join(" ");
      }
      if (geom.type === "MultiPolygon") {
        return geom.coordinates
          .flatMap((poly) =>
            poly.map(
              (ring) =>
                `${ring
                  .map(([x, y], i) => {
                    const [px, py] = project(x, y);
                    return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
                  })
                  .join(" ")} Z`,
            ),
          )
          .join(" ");
      }
      if (geom.type === "LineString") {
        return geom.coordinates
          .map(([x, y], i) => {
            const [px, py] = project(x, y);
            return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
          })
          .join(" ");
      }
      return "";
    };

    const parts: string[] = [];
    // Subtle cartographic graticule
    for (let i = 1; i < 6; i += 1) {
      const gx = (width / 6) * i;
      const gy = (height / 6) * i;
      parts.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${height}" stroke="var(--honua-map-grid)" stroke-width="1"/>`);
      parts.push(`<line x1="0" y1="${gy}" x2="${width}" y2="${gy}" stroke="var(--honua-map-grid)" stroke-width="1"/>`);
    }

    // Context, overlay, & zone layers
    for (const layer of snapshot.layers) {
      if (layer.kind === "primary" || !layer.visible || !layer.features) continue;
      for (let fi = 0; fi < layer.features.length; fi += 1) {
        const f = layer.features[fi];
        if (!f.geometry) continue;
        const interactiveAttrs = layer.interactive
          ? ` data-layer-id="${escapeHtml(layer.id)}" data-layer-index="${fi}" style="cursor:pointer"`
          : "";
        if (f.geometry.type === "Point") {
          const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const fill = layer.color ?? (layer.kind === "zone" ? "#f2555a" : "#f59e0b");
          parts.push(
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${escapeHtml(fill)}" stroke="#ffffff" stroke-width="2"${interactiveAttrs}/>`,
          );
          continue;
        }
        const d = geomToPath(f.geometry);
        if (!d) continue;
        if (layer.kind === "zone") {
          parts.push(
            `<path d="${d}" fill="${escapeHtml(layer.color ?? "#f2555a")}" fill-opacity="0.18" stroke="${escapeHtml(layer.color ?? "#f2555a")}" stroke-width="2" stroke-dasharray="6 4"${interactiveAttrs}/>`,
          );
        } else if (layer.kind === "overlay") {
          const stroke = layer.color ?? "#0ea5e9";
          const isLine = f.geometry.type === "LineString" || f.geometry.type === "MultiLineString";
          parts.push(
            `<path d="${d}" fill="${isLine ? "none" : escapeHtml(stroke)}" fill-opacity="${isLine ? "0" : "0.24"}" stroke="${escapeHtml(stroke)}" stroke-width="2.2" stroke-dasharray="5 3"${interactiveAttrs}/>`,
          );
        } else {
          parts.push(
            `<path d="${d}" fill="var(--honua-map-land)" stroke="var(--honua-map-land-stroke)" stroke-width="1.2"${interactiveAttrs}/>`,
          );
        }
      }
    }

    // Primary features
    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    if (!primaryLayer || primaryLayer.visible) {
      for (let i = 0; i < snapshot.features.length; i += 1) {
        const f = snapshot.features[i];
        if (!f.geometry) continue;
        const fid = getFeatureId(f, i);
        const color = this.resolveFeatureColor(f, snapshot);
        const selected = snapshot.selectedFeatureId === fid;
        const isAlert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);

        if (f.geometry.type === "Point") {
          const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const fill = isAlert ? "#f2555a" : color;
          parts.push(
            `<g data-feature-id="${escapeHtml(fid)}" style="cursor:pointer"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isAlert ? 15 : selected ? 13 : 9}" fill="${escapeHtml(fill)}" opacity="0.24"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${selected ? 8 : 6}" fill="${escapeHtml(fill)}" stroke="#ffffff" stroke-width="2"/></g>`,
          );
        } else {
          const d = geomToPath(f.geometry);
          if (d) {
            parts.push(
              `<path data-feature-id="${escapeHtml(fid)}" d="${d}" fill="${escapeHtml(color)}" fill-opacity="${selected ? "0.92" : "0.72"}" stroke="${selected ? "var(--honua-ink)" : "#ffffff"}" stroke-width="${selected ? "2.5" : "1.1"}" style="cursor:pointer"/>`,
            );
          }
        }
      }
    }

    this.canvasHostEl.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;

    const svg = this.canvasHostEl.querySelector("svg");
    if (!svg) return;
    svg.onclick = (ev) => {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const sx = ((ev.clientX - rect.left) / rect.width) * width;
        const sy = ((ev.clientY - rect.top) / rect.height) * height;
        const lng = midX + (sx - width / 2 - this.svgPanX) / scale;
        const lat = midY - (sy - height / 2 - this.svgPanY) / scale;
        this.dispatchEvent(
          new CustomEvent("honua:map-click", {
            bubbles: true,
            composed: true,
            detail: { lngLat: [lng, lat] as [number, number], point: [ev.clientX - rect.left, ev.clientY - rect.top] },
          }),
        );
      }
      const layerTarget = (ev.target as Element | null)?.closest<SVGElement>("[data-layer-id]");
      if (layerTarget) {
        const lid = layerTarget.getAttribute("data-layer-id");
        const lidx = Number(layerTarget.getAttribute("data-layer-index"));
        const layer = snapshot.layers.find((l) => l.id === lid);
        const feat = Number.isInteger(lidx) ? layer?.features?.[lidx] : undefined;
        if (lid && feat) {
          this.dispatchEvent(
            new CustomEvent("honua:layer-click", {
              bubbles: true,
              composed: true,
              detail: { layerId: lid, feature: feat },
            }),
          );
          return;
        }
      }
      const target = (ev.target as Element | null)?.closest<SVGElement>("[data-feature-id]");
      const fid = target?.getAttribute("data-feature-id");
      if (!fid || !this.explorationContext) return;
      const feature = this.findFeatureById(fid);
      if (feature) {
        this.explorationContext.selectFeature(feature, { actorId: this.actorId, openDrawer: true });
      }
    };
  }

  private resolveFeatureColor(feature: Feature, snapshot: ExplorationSnapshot): string {
    const colorField = this.getAttribute("color-field") ?? snapshot.colorField;
    if (colorField) {
      const val = (feature.properties as Record<string, unknown> | null)?.[colorField];
      if (val !== undefined && val !== null && val !== "") {
        return this.explorationContext?.getCategoryColor(String(val)) ?? "#0b7285";
      }
    }
    return "#0b7285";
  }

  private findFeatureById(fid: string): Feature | undefined {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return undefined;
    return snap.features.find((f, idx) => getFeatureId(f, idx) === fid);
  }

  private updateStatus(snapshot: ExplorationSnapshot): void {
    if (!this.statusEl) return;
    const total = snapshot.allFeatures.length;
    const shown = snapshot.features.length;
    const activeFilters =
      Object.keys(snapshot.filterClauses).filter((k) => k !== "base").length + (snapshot.searchText ? 1 : 0);
    const engine = this.useSvgFallback ? "Vector" : "MapLibre GL";
    this.statusEl.innerHTML = `<span>${shown} / ${total} features</span>${activeFilters > 0 ? `<span>· ${activeFilters} active filter${activeFilters > 1 ? "s" : ""}</span>` : ""}<span>· ${engine}</span>`;
  }

  private updatePopup(snapshot: ExplorationSnapshot): void {
    if (!this.popupEl) return;
    const fieldsAttr = this.getAttribute("popup-fields");
    const feature = snapshot.selectedFeature;
    if (!fieldsAttr || !feature) {
      this.popupEl.hidden = true;
      return;
    }

    const fields = parseCsvList(fieldsAttr);
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const titleTpl = this.getAttribute("popup-title") ?? `{${fields[0] ?? "id"}}`;
    const titleHtml = interpolateFeatureTemplate(titleTpl, feature);
    const rows = fields
      .map(
        (field) =>
          `<dt>${escapeHtml(formatLabel(field))}</dt><dd>${escapeHtml(formatCellValue(props[field], field))}</dd>`,
      )
      .join("");

    this.popupEl.hidden = false;
    this.popupEl.innerHTML = `
      <div class="honua-map-popup-head">
        <span>${titleHtml}</span>
        <button type="button" class="honua-btn honua-btn-ghost" data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0">${ICONS.close}</button>
      </div>
      <dl class="honua-map-popup-body">${rows}</dl>
    `;
    this.popupEl.querySelector("[data-popup-close]")?.addEventListener("click", () => {
      this.explorationContext?.selectFeature(null, { actorId: this.actorId, openDrawer: false });
    });
  }

  private showTooltip(feature: Feature, x: number, y: number): void {
    if (!this.tooltipEl) return;
    const tpl = this.getAttribute("tooltip");
    if (!tpl) return;
    this.tooltipEl.innerHTML = interpolateFeatureTemplate(tpl, feature);
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
    this.tooltipEl.hidden = false;
  }

  private hideTooltip(): void {
    if (this.tooltipEl) this.tooltipEl.hidden = true;
  }

  private zoomBy(delta: number): void {
    if (this.maplibreInstance && this.mapReady) {
      const current = this.maplibreInstance.getZoom?.() ?? 10;
      this.maplibreInstance.easeTo?.({ zoom: current + delta, duration: 180 });
    } else {
      this.svgZoom = Math.max(0.5, Math.min(8, this.svgZoom * (delta > 0 ? 1.25 : 0.8)));
      if (this.lastSnapshot) this.renderSvgMap(this.lastSnapshot);
    }
  }

  private fitToData(): void {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    const bbox = computeBBox(snap.features.length > 0 ? snap.features : snap.allFeatures);
    if (this.maplibreInstance && this.mapReady && bbox) {
      this.maplibreInstance.fitBounds?.(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        { padding: 40, maxZoom: 14, duration: 220 },
      );
    } else {
      this.svgZoom = 1;
      this.svgPanX = 0;
      this.svgPanY = 0;
      this.renderSvgMap(snap);
    }
  }
}

export type { LayerEntry };
