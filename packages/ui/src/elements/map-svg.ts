import { escapeHtml } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";
import {
  clampLayerOpacity,
  fitPresetToRows,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
} from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import type { BBox, Geometry } from "geojson";
import { resolveBasemapPalette } from "../cartography.js";
import { getFeatureId } from "../context.js";
import type { ExplorationSnapshot, LayerEntry } from "../types.js";
import type { MapGlHost } from "./map.js";

const [WIDTH, HEIGHT, PADDING] = [800, 520, 28];

type Shape = Geometry | null | undefined;
type Look = { readonly r: number; readonly pt: string; readonly poly?: string };
type DrawShape = (shape: Shape, look: Look) => string;

const fixed = (value: number) => value.toFixed(1);

/** The attributes of a shape, from `color|opacity` and `color|width`. */
const paintOf = (fill: string, stroke: string, extra = ""): string => {
  const [fillColor, fillOpacity] = fill.split("|");
  const [strokeColor, strokeWidth] = stroke.split("|");
  return `${extra} fill="${fillColor}" fill-opacity="${fillOpacity}" stroke="${strokeColor}" stroke-width="${strokeWidth}"`;
};

/** Where a place is in the picture, and which place a point of the picture shows. */
function projectionOf(bbox: BBox) {
  const safe: BBox = bbox.every(Number.isFinite) ? bbox : [-180, -90, 180, 90];
  const scale = Math.min(
    (WIDTH - PADDING * 2) / Math.max(0.001, safe[2] - safe[0]),
    (HEIGHT - PADDING * 2) / Math.max(0.001, safe[3] - safe[1]),
  );
  const [midX, midY] = [(safe[0] + safe[2]) / 2, (safe[1] + safe[3]) / 2];
  return {
    toPicture: (x: number, y: number): [number, number] => [
      WIDTH / 2 + (x - midX) * scale,
      HEIGHT / 2 - (y - midY) * scale,
    ],
    toPlace: (x: number, y: number): [number, number] => [
      midX + (x - WIDTH / 2) / scale,
      midY - (y - HEIGHT / 2) / scale,
    ],
  };
}

const isFinitePos = (pos: readonly number[] | undefined): pos is readonly [number, number, ...number[]] =>
  Array.isArray(pos) && Number.isFinite(pos[0]) && Number.isFinite(pos[1]);

function drawShapesAt(toPicture: (x: number, y: number) => [number, number]): DrawShape {
  const line = (positions: readonly number[][]) => {
    const valid = positions.filter(isFinitePos);
    return valid.length
      ? valid.map(([x, y], i) => `${i ? "L" : "M"}${toPicture(x, y).map(fixed).join(",")}`).join(" ")
      : "";
  };
  const rings = (polygon: readonly number[][][]) =>
    polygon
      .map(line)
      .filter(Boolean)
      .map((d) => `${d} Z`)
      .join(" ");
  const pathOf = (shape: Geometry): string => {
    if (shape.type === "Polygon") return rings(shape.coordinates);
    if (shape.type === "MultiPolygon") return shape.coordinates.map(rings).filter(Boolean).join(" ");
    return shape.type === "LineString" ? line(shape.coordinates) : "";
  };
  return (shape, look) => {
    if (!shape) return "";
    if (shape.type === "Point") {
      if (!isFinitePos(shape.coordinates)) return "";
      const [x, y] = toPicture(shape.coordinates[0], shape.coordinates[1]);
      return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(look.r)}" ${look.pt}/>`;
    }
    const path = pathOf(shape);
    return path ? `<path d="${path}" ${look.poly ?? look.pt}/>` : "";
  };
}

interface Picture {
  readonly host: MapGlHost;
  readonly snapshot: ExplorationSnapshot;
  readonly swipe: ExplorationSnapshot["swipe"];
  readonly palette: ReturnType<typeof resolveBasemapPalette>;
  readonly viz: VisualizationPreset | null;
  readonly draw: DrawShape;
}

function summarizeSkipped(geometries: readonly Shape[]): string {
  let noGeometry = 0;
  const byType = new Map<string, number>();
  for (const geometry of geometries) {
    if (!geometry) noGeometry += 1;
    else byType.set(geometry.type, (byType.get(geometry.type) ?? 0) + 1);
  }
  const parts: string[] = [];
  if (noGeometry > 0) parts.push(`${noGeometry} row${noGeometry === 1 ? " has" : "s have"} no geometry`);
  for (const [type, count] of byType) {
    parts.push(`${count} ${type} row${count === 1 ? "" : "s"} cannot be drawn without WebGL`);
  }
  return parts.join("; ");
}

const isSwiped = ({ swipe }: Picture, id?: string): boolean =>
  Boolean(swipe && id && (id === swipe.beforeLayerId || id === swipe.afterLayerId));

function groupTag(picture: Picture, layer?: Pick<LayerEntry, "id" | "opacity">): string {
  const opacity = clampLayerOpacity(layer?.opacity ?? 1);
  const side = layer?.id === picture.swipe?.beforeLayerId ? "before" : "after";
  const name = layer ? ` data-honua-layer="${escapeHtml(layer.id)}"` : "";
  const faded = opacity < 1 ? ` opacity="${opacity}"` : "";
  return `${name}${faded}${isSwiped(picture, layer?.id) ? ` clip-path="url(#honua-clip-${side})"` : ""}`;
}

/** The colors and sizes that the rows of the primary layer have on a map with WebGL as well. */
function rowStyles({ host, snapshot, viz, palette }: Picture) {
  const { allFeatures, features, categoryColors } = snapshot;
  const colorField = host.ga("color-field") ?? snapshot.colorField;
  const catMap = resolveFeatureCategoryMap(allFeatures, features, { viz, fallbackField: colorField, categoryColors });
  const { cx } = host;
  const getCategoryColor = cx ? (category: string) => cx.getCategoryColor(category) : undefined;
  const theme = palette.dark ? "dark" : "light";
  const options = { viz, theme, colorField, catMap, getCategoryColor } as const;
  return {
    colorOf: (row: QueryFeature) => resolveFeatureFillColor(row, allFeatures, options),
    radiusOf: (row: QueryFeature) => resolveFeatureSymbolRadius(row, allFeatures, viz),
  };
}

function drawRow(
  picture: Picture,
  row: QueryFeature,
  styles: ReturnType<typeof rowStyles>,
): { readonly markup: string; readonly skipped?: Shape } {
  const { viz, snapshot, draw } = picture;
  const id = getFeatureId(row);
  const color = escapeHtml(styles.colorOf(row));
  const isSelected = snapshot.selectedFeatureId === id;
  const isHeat = viz?.kind === "heatmap";
  const size = viz?.kind === "proportional-symbol" ? styles.radiusOf(row) : isSelected ? 8 : 6;
  const target = `data-feature-id="${escapeHtml(id)}" style="cursor:pointer"`;
  const markup = draw(row.geometry, {
    r: isHeat ? 22 : size,
    pt: paintOf(isHeat ? "#e69f00|.28" : `${color}|.94`, `#fff|${isSelected ? "2.4" : "1.6"}`, target),
    poly: paintOf(`${color}|${isSelected ? ".92" : ".78"}`, isSelected ? "var(--honua-ink)|2.5" : "#fff|1.1", target),
  });
  return markup ? { markup } : { markup: "", skipped: row.geometry };
}

function drawPrimaryLayer(
  picture: Picture,
  layer?: LayerEntry,
): { readonly markup: string; readonly skipped: readonly Shape[] } {
  if (layer && !layer.visible && !isSwiped(picture, layer.id)) return { markup: "", skipped: [] };
  const { host, snapshot, viz, palette, draw } = picture;
  const gray = palette.dark ? "#475569" : "#94a3b8";
  const ghosts = host.glBridge.ghosts(snapshot, viz).map((ghost) =>
    draw(ghost.geometry, {
      r: 4.5,
      pt: `data-ghost="true" data-ghost-id="${escapeHtml(getFeatureId(ghost))}" fill="${gray}" fill-opacity="0.16" stroke="${gray}" stroke-opacity="0.32"`,
    }),
  );
  const styles = rowStyles(picture);
  const drawn = (host.followsSlice("filters") ? snapshot.features : snapshot.allFeatures).map((row) =>
    drawRow(picture, row, styles),
  );
  const rows = drawn.map((entry) => entry.markup);
  const skipped = drawn.filter((entry) => !entry.markup).map((entry) => entry.skipped);
  return {
    markup: `<g data-honua-primary-group="1"${groupTag(picture, layer)}>${[...ghosts, ...rows].join("")}</g>`,
    skipped,
  };
}

const POINT_COLORS: Readonly<Record<string, string>> = { zone: "#f2555a" };
const AREA_COLORS: Readonly<Record<string, string>> = { zone: "#f2555a", overlay: "#0ea5e9" };
const AREA_OPACITY: Readonly<Record<string, string>> = { zone: ".18", overlay: ".28" };

function drawOverlay(picture: Picture, layer: LayerEntry): string {
  if ((!layer.visible && !isSwiped(picture, layer.id)) || !layer.features) return "";
  const { id, kind, features, interactive } = layer;
  const area = escapeHtml(layer.color ?? AREA_COLORS[kind ?? ""] ?? picture.palette.land);
  const point = escapeHtml(layer.color ?? POINT_COLORS[kind ?? ""] ?? "#f59e0b");
  const border = kind === "context" ? `${escapeHtml(picture.palette.stroke)}|1.2` : `${area}|2`;
  const shapes = features.map(({ geometry }, index) => {
    const target = interactive
      ? `data-layer-id="${escapeHtml(id)}" data-layer-index="${index}" style="cursor:pointer"`
      : "";
    const fill = kind === "overlay" && geometry?.type.includes("Line") ? "none" : area;
    return picture.draw(geometry, {
      r: 7,
      pt: paintOf(`${point}|1`, "#fff|2", target),
      poly: paintOf(`${fill}|${AREA_OPACITY[kind ?? ""] ?? "1"}`, border, target),
    });
  });
  return `<g${groupTag(picture, layer)}>${shapes.join("")}</g>`;
}

function drawSwipeClips({ swipe }: Picture): string {
  if (!swipe) return "";
  const split = (WIDTH * swipe.position) / 100;
  return `<defs><clipPath id="honua-clip-before"><rect width="${fixed(split)}" height="${HEIGHT}"/></clipPath><clipPath id="honua-clip-after"><rect x="${fixed(split)}" width="${fixed(WIDTH - split)}" height="${HEIGHT}"/></clipPath></defs>`;
}

function drawSketch({ host, draw }: Picture): string {
  const sketch = host.glBridge.dGeom();
  const fill = sketch?.type === "Polygon" ? "#0b6e8c|.2" : "none|.2";
  return draw(sketch, { r: 0, pt: paintOf(fill, "#0b6e8c|2.4", 'data-draw-geom="true" stroke-dasharray="5 3"') });
}

function drawLayers(picture: Picture): { readonly markup: string; readonly skipped: readonly Shape[] } {
  const layers = [...picture.snapshot.layers].reverse();
  const primaryResults: { readonly markup: string; readonly skipped: readonly Shape[] }[] = [];
  const drawn = layers.map((layer) => {
    if (layer.kind !== "primary") return drawOverlay(picture, layer);
    const result = drawPrimaryLayer(picture, layer);
    primaryResults.push(result);
    return result.markup;
  });
  if (!layers.some(({ kind }) => kind === "primary")) {
    const result = drawPrimaryLayer(picture);
    primaryResults.push(result);
    drawn.push(result.markup);
  }
  return { markup: drawn.join(""), skipped: primaryResults.flatMap((result) => result.skipped) };
}

/** Do what a click on a shape asks for. */
function chooseShape(host: MapGlHost, snapshot: ExplorationSnapshot, target: Element | null): void {
  const overlay = target?.closest<SVGElement>("[data-layer-id]")?.dataset;
  const feature = snapshot.layers.find(({ id }) => id === overlay?.layerId)?.features?.[Number(overlay?.layerIndex)];
  if (feature) {
    host.emit("honua:layer-click", { layerId: overlay?.layerId, feature });
    return;
  }
  const id = target?.closest<SVGElement>("[data-feature-id]")?.dataset.featureId;
  const row = id ? host.glBridge.sn()?.features.find((one) => getFeatureId(one) === id) : undefined;
  if (row) host.glBridge.onSel(row);
}

/** Draw the map as one picture, for a browser without WebGL. */
export function drawSvgMap(host: MapGlHost, snapshot: ExplorationSnapshot, bbox: BBox): void {
  const container = host.glDom.cv;
  if (!container) return;
  const { glBridge } = host;
  const { toPicture, toPlace } = projectionOf(bbox);
  const palette = resolveBasemapPalette(glBridge.bmK(snapshot));
  const viz = fitPresetToRows(glBridge.gViz(snapshot), snapshot.allFeatures);
  const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
  const picture: Picture = { host, snapshot, swipe, palette, viz, draw: drawShapesAt(toPicture) };
  const background = `<rect width="${WIDTH}" height="${HEIGHT}" fill="${escapeHtml(palette.bg)}"/>`;
  const layers = drawLayers(picture);
  const content = `${background}${drawSwipeClips(picture)}${layers.markup}${drawSketch(picture)}`;
  const skipNote = summarizeSkipped(layers.skipped);
  const notice = skipNote
    ? `<div class="honua-map-status" data-svg-skipped="1" role="status" style="bottom:auto;top:10px">${escapeHtml(skipNote)}</div>`
    : "";
  container.innerHTML = `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${content}</svg>${notice}`;
  const svg = container.querySelector("svg")!;
  svg.ondblclick = (event) => glBridge.onDbl(event);
  svg.onclick = (event) => {
    const { left, top, width, height } = svg.getBoundingClientRect();
    const isDrawing = glBridge.isDrw();
    const [x, y] = [event.clientX - left, event.clientY - top];
    if (width > 0 && height > 0) glBridge.onPt(toPlace((x / width) * WIDTH, (y / height) * HEIGHT), [x, y]);
    if (!isDrawing && !glBridge.noCk()) chooseShape(host, snapshot, event.target as Element | null);
  };
}
