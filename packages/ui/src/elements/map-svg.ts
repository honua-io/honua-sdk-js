import { escapeHtml } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";
import { clampLayerOpacity } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import type { Geometry } from "geojson";
import { getFeatureId } from "../context.js";
import type { ExplorationSnapshot, LayerEntry } from "../types.js";

export type SvgGeomRenderer = (
  g: Geometry | null | undefined,
  spec: { readonly r: number; readonly pt: string; readonly poly?: string },
) => string;

export type SvgStyleBuilder = (f: string, s: string, ex?: string) => string;

export interface SvgPrimaryRenderContext {
  readonly dark: boolean;
  readonly viz: VisualizationPreset | null;
  readonly followFilters: boolean;
  readonly dimGhosts: boolean;
  readonly ghosts: readonly QueryFeature[];
  readonly featureColor: (f: QueryFeature) => string;
  readonly featureRadius: (f: QueryFeature) => number;
  readonly renderGeom: SvgGeomRenderer;
  readonly st: SvgStyleBuilder;
}

export interface SvgOverlayRenderContext {
  readonly sw: ExplorationSnapshot["swipe"];
  readonly land: string;
  readonly stroke: string;
  readonly renderGeom: SvgGeomRenderer;
  readonly st: SvgStyleBuilder;
}

function renderSvgFeature(
  f: QueryFeature,
  index: number,
  opts: { readonly selectedId: string | null; readonly ctx: SvgPrimaryRenderContext },
): string {
  const { ctx } = opts;
  const fid = getFeatureId(f, index);
  const col = escapeHtml(ctx.featureColor(f));
  const sel = opts.selectedId === fid;
  const alert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
  const isH = ctx.viz?.kind === "heatmap";
  const r = isH ? 22 : ctx.viz?.kind === "proportional-symbol" ? ctx.featureRadius(f) : sel ? 8 : 6;
  const idA = `data-feature-id="${escapeHtml(fid)}" style="cursor:pointer"`;
  return ctx.renderGeom(f.geometry, {
    r,
    pt: ctx.st(
      `${isH ? "#e69f00" : alert ? "#f2555a" : col}|${isH ? ".28" : ".94"}`,
      `#fff|${sel ? "2.4" : "1.6"}`,
      idA,
    ),
    poly: ctx.st(`${col}|${sel ? ".92" : ".78"}`, `${sel ? "var(--honua-ink)" : "#fff"}|${sel ? "2.5" : "1.1"}`, idA),
  });
}

export function renderSvgPrimaryGroup(
  snapshot: ExplorationSnapshot,
  ctx: SvgPrimaryRenderContext,
  pLayer?: Pick<LayerEntry, "id" | "visible" | "opacity">,
): string[] {
  const sw = snapshot.swipe?.active ? snapshot.swipe : null;
  const isSw = Boolean(sw && pLayer && (pLayer.id === sw.beforeLayerId || pLayer.id === sw.afterLayerId));
  if (pLayer && !pLayer.visible && !isSw) return [];
  const pOp = clampLayerOpacity(pLayer?.opacity ?? 1);
  const clip =
    isSw && sw && pLayer ? ` clip-path="url(#honua-clip-${pLayer.id === sw.beforeLayerId ? "before" : "after"})"` : "";
  const lAttr = pLayer ? ` data-honua-layer="${escapeHtml(pLayer.id)}"` : "";
  const out = [`<g data-honua-primary-group="1"${lAttr}${pOp < 1 ? ` opacity="${pOp}"` : ""}${clip}>`];
  if (ctx.dimGhosts) {
    const gs = ctx.dark ? "#475569" : "#94a3b8";
    for (let i = 0; i < ctx.ghosts.length; i += 1) {
      const gAttr = `data-ghost="true" data-ghost-id="${escapeHtml(getFeatureId(ctx.ghosts[i], i))}" fill="${gs}" fill-opacity="0.16" stroke="${gs}" stroke-opacity="0.32"`;
      const el = ctx.renderGeom(ctx.ghosts[i].geometry, { r: 4.5, pt: gAttr });
      if (el) out.push(el);
    }
  }
  const feats = ctx.followFilters ? snapshot.features : snapshot.allFeatures;
  const fOpts = { selectedId: snapshot.selectedFeatureId, ctx };
  for (let i = 0; i < feats.length; i += 1) {
    const el = renderSvgFeature(feats[i], i, fOpts);
    if (el) out.push(el);
  }
  out.push("</g>");
  return out;
}

export function renderSvgOverlayGroup(layer: LayerEntry, ctx: SvgOverlayRenderContext): string[] {
  const isSw = Boolean(ctx.sw && (layer.id === ctx.sw.beforeLayerId || layer.id === ctx.sw.afterLayerId));
  if ((!layer.visible && !isSw) || !layer.features) return [];
  const [isZ, isO] = [layer.kind === "zone", layer.kind === "overlay"];
  const col = escapeHtml(layer.color ?? (isZ ? "#f2555a" : isO ? "#0ea5e9" : ctx.land));
  const op = clampLayerOpacity(layer.opacity ?? 1);
  const clip =
    isSw && ctx.sw ? ` clip-path="url(#honua-clip-${layer.id === ctx.sw.beforeLayerId ? "before" : "after"})"` : "";
  const out = [`<g data-honua-layer="${escapeHtml(layer.id)}"${op < 1 ? ` opacity="${op}"` : ""}${clip}>`];
  for (let fi = 0; fi < layer.features.length; fi += 1) {
    const f = layer.features[fi];
    const ia = layer.interactive
      ? `data-layer-id="${escapeHtml(layer.id)}" data-layer-index="${fi}" style="cursor:pointer"`
      : "";
    const el = ctx.renderGeom(f.geometry, {
      r: 7,
      pt: ctx.st(`${escapeHtml(layer.color ?? (isZ ? "#f2555a" : "#f59e0b"))}|1`, "#fff|2", ia),
      poly: ctx.st(
        `${isO && f.geometry?.type.includes("Line") ? "none" : col}|${isZ ? ".18" : isO ? ".28" : "1"}`,
        `${layer.kind === "context" ? escapeHtml(ctx.stroke) : col}|${layer.kind === "context" ? "1.2" : "2"}`,
        ia,
      ),
    });
    if (el) out.push(el);
  }
  out.push("</g>");
  return out;
}
