/**
 * Pictures of a map with its title, legend, scale and attribution.
 * @packageDocumentation
 */

import type { MapTheme } from "../cartography/color.js";
import { type LegendModel, type LegendModelInput, buildLegendModel } from "../cartography/legend-model.js";
import { resolveMutedBasemapPalette } from "../style.js";
import type { QueryFeature } from "../types.js";

export interface SnapshotLegendItem {
  readonly label: string;
  readonly color: string;
  readonly count?: string;
  readonly nodata?: boolean;
  readonly radius?: number;
}

export interface SnapshotLegend {
  readonly title?: string;
  readonly items?: readonly SnapshotLegendItem[];
  readonly ramp?: { readonly stops: readonly string[]; readonly labels: readonly string[] };
}

export interface CartoucheTextStyle {
  readonly px: number;
  readonly fill: string;
  readonly align?: CanvasTextAlign;
  readonly weight?: string;
  readonly baseline?: CanvasTextBaseline;
}

export interface SnapshotLegendLayout {
  readonly width: number;
  readonly height: number;
  readonly barHeight: number;
  readonly theme?: MapTheme;
  readonly position?: string;
}

const C_FONT = "px system-ui,sans-serif";

export function legendModelToSnapshot(model: LegendModel, title?: string | null): SnapshotLegend | null {
  const items: SnapshotLegendItem[] = [
    ...model.items.map((i) => ({
      label: i.label,
      color: i.color,
      count: String(i.count),
      nodata: i.kind === "nodata",
    })),
    ...(model.dots ?? []).map((d) => ({ label: d.lbl, color: d.c, radius: Math.max(3, Math.min(9, d.d / 2)) })),
    ...(model.dotsNoData
      ? [{ label: "No data", color: model.dotsNoData.color, count: String(model.dotsNoData.count), nodata: true }]
      : []),
    ...model.overlays.map((o) => ({
      label: o.label,
      color: o.color,
      count: o.count > 0 ? String(o.count) : undefined,
    })),
  ];
  if (!items.length && !model.ramp) return null;
  return { title: [title, model.subtitle].filter(Boolean).join(" · ") || undefined, items, ramp: model.ramp };
}

export class SnapshotPainter {
  readonly #ctx: CanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D) {
    this.#ctx = ctx;
  }

  measureTextWidth(text: string, px: number, weight = ""): number {
    this.#ctx.font = `${weight}${px}${C_FONT}`;
    return this.#ctx.measureText?.(text)?.width ?? text.length * px * 0.6;
  }

  drawText(text: string, pos: readonly [number, number], style: CartoucheTextStyle): void {
    this.#ctx.fillStyle = style.fill;
    this.#ctx.font = `${style.weight ?? ""}${style.px}${C_FONT}`;
    this.#ctx.textAlign = style.align ?? "left";
    this.#ctx.textBaseline = style.baseline ?? "middle";
    this.#ctx.fillText(text, pos[0], pos[1]);
  }

  drawCartoucheBar(size: readonly [number, number], title: string, right: string): number {
    const barH = title || right ? 32 : 0;
    if (!barH) return 0;
    const [w, h] = size;
    this.#ctx.fillStyle = "rgba(15,27,38,0.82)";
    this.#ctx.fillRect(0, h - barH, w, barH);
    if (title) this.drawText(title, [14, h - 16], { px: 12, fill: "#f8fafc", weight: "600 " });
    if (right) this.drawText(right, [w - 14, h - 16], { px: 11, fill: "#f8fafc", align: "right" });
    return barH;
  }

  #drawRamp(
    ramp: NonNullable<SnapshotLegend["ramp"]>,
    box: { readonly x: number; readonly y: number; readonly w: number },
    muted: string,
  ): void {
    const [rx, rw] = [box.x + 12, box.w - 24];
    const g = this.#ctx.createLinearGradient?.(rx, box.y, rx + rw, box.y);
    if (g) {
      ramp.stops.forEach((col, i) => g.addColorStop(i / Math.max(1, ramp.stops.length - 1), col));
      this.#ctx.fillStyle = g;
    } else this.#ctx.fillStyle = ramp.stops[0];
    this.#ctx.fillRect(rx, box.y + 2, rw, 10);
    const aligns = ["left", "center", "right"] as const;
    ramp.labels.slice(0, 3).forEach((l, i) => {
      if (l)
        this.drawText(l, [rx + (rw * i) / 2, box.y + 16], { px: 10, fill: muted, align: aligns[i], baseline: "top" });
    });
  }

  #drawLegendItem(
    it: SnapshotLegendItem,
    row: { readonly x: number; readonly y: number; readonly w: number },
    colors: { readonly ink: string; readonly muted: string; readonly stroke: string },
  ): void {
    const [my, sx] = [row.y + 10, row.x + 12];
    this.#ctx.fillStyle = it.color;
    if (it.radius) {
      this.#ctx.beginPath?.();
      this.#ctx.arc?.(sx + 7, my, Math.min(8, it.radius), 0, Math.PI * 2);
      this.#ctx.fill?.();
      this.#ctx.strokeStyle = colors.stroke;
      this.#ctx.stroke?.();
    } else {
      this.#ctx.fillRect(sx, my - 6, 12, 12);
      if (it.nodata) {
        this.#ctx.strokeStyle = colors.muted;
        this.#ctx.beginPath?.();
        this.#ctx.moveTo?.(sx, my + 4);
        this.#ctx.lineTo?.(sx + 10, my - 6);
        this.#ctx.moveTo?.(sx + 4, my + 6);
        this.#ctx.lineTo?.(sx + 12, my - 2);
        this.#ctx.stroke?.();
      }
      this.#ctx.strokeStyle = colors.stroke;
      this.#ctx.strokeRect?.(sx + 0.5, my - 5.5, 11, 11);
    }
    this.drawText(it.label, [sx + 19, my], { px: 11, fill: colors.ink });
    if (it.count) this.drawText(it.count, [row.x + row.w - 12, my], { px: 10, fill: colors.muted, align: "right" });
  }

  #measureLegendBox(
    legend: SnapshotLegend,
    items: readonly SnapshotLegendItem[],
    layout: SnapshotLegendLayout,
  ): { x: number; y: number; w: number; h: number } {
    const maxW = Math.max(
      legend.title ? this.measureTextWidth(legend.title, 11.5, "600 ") + 4 : 0,
      ...items.map(
        (it) => this.measureTextWidth(it.label, 11) + (it.count ? this.measureTextWidth(it.count, 10) + 16 : 0) + 22,
      ),
      legend.ramp ? 164 : 0,
    );
    const w = Math.min(Math.max(180, Math.ceil(maxW + 30)), Math.max(180, layout.width - 32));
    const h = 24 + (legend.title ? 24 : 0) + items.length * 20 + (legend.ramp ? 34 : 0);
    const pos = layout.position ?? "bottom-right";
    const x = pos.endsWith("left") ? 16 : layout.width - w - 16;
    const y = pos.startsWith("top") ? 16 : Math.max(12, layout.height - layout.barHeight - h - 14);
    return { x, y, w, h };
  }

  drawLegend(legend: SnapshotLegend, layout: SnapshotLegendLayout): void {
    const items = legend.items ?? [];
    if (!items.length && !legend.ramp) return;
    const colors =
      layout.theme === "dark"
        ? { ink: "#f1f5f9", muted: "#94a3b8", stroke: "rgba(248,250,252,0.2)", bg: "rgba(15,27,38,0.88)" }
        : { ink: "#1c252c", muted: "#5a646e", stroke: "rgba(28,37,44,0.2)", bg: "rgba(250,247,240,0.94)" };
    const { x, y, w, h } = this.#measureLegendBox(legend, items, layout);
    this.#ctx.fillStyle = colors.bg;
    this.#ctx.fillRect(x, y, w, h);
    this.#ctx.strokeStyle = colors.stroke;
    this.#ctx.lineWidth = 1;
    this.#ctx.strokeRect?.(x + 0.5, y + 0.5, w - 1, h - 1);

    let cy = y + 12;
    if (legend.title) {
      this.drawText(legend.title, [x + 12, cy + 6], { px: 11, fill: colors.ink, weight: "600 " });
      this.#ctx.fillStyle = colors.stroke;
      this.#ctx.fillRect(x + 12, cy + 17, w - 24, 1);
      cy += 24;
    }
    if (legend.ramp) {
      this.#drawRamp(legend.ramp, { x, y: cy, w }, colors.muted);
      cy += 34;
    }
    for (const it of items) {
      this.#drawLegendItem(it, { x, y: cy, w }, colors);
      cy += 20;
    }
  }
}

export interface MapSnapshotOptions {
  readonly title?: string;
  readonly scaleText?: string;
  readonly attribution?: string;
  readonly legend?: SnapshotLegend | false;
  readonly legendPosition?: "top-right" | "bottom-right" | "bottom-left" | "top-left";
  readonly snapshot?: LegendModelInput & { readonly basemap?: string; readonly features: readonly QueryFeature[] };
  readonly scopeFeatures?: readonly QueryFeature[];
  readonly dark?: boolean;
}

function resolveSnapshotLegend(
  mapEl: Element | null,
  snap: MapSnapshotOptions["snapshot"],
  options?: MapSnapshotOptions,
): { readonly legend: SnapshotLegend; readonly position: string } | null {
  if (options?.legend === false) return null;
  const lEl = (mapEl?.closest("honua-exploration") ?? document).querySelector("honua-legend");
  const legend =
    options?.legend ??
    (snap
      ? legendModelToSnapshot(
          buildLegendModel(snap, options?.scopeFeatures ?? snap.features, {
            field: lEl?.getAttribute("field"),
            unit: lEl?.getAttribute("unit"),
          }),
          lEl?.getAttribute("title"),
        )
      : null);
  if (!legend) return null;
  let pos = options?.legendPosition as string | undefined;
  if (!pos && lEl && mapEl) {
    const [lr, mr] = [lEl.getBoundingClientRect(), mapEl.getBoundingClientRect()];
    if (lr.width > 0 && mr.width > 0) {
      pos = `${lr.top + lr.height / 2 < mr.top + mr.height / 2 ? "top" : "bottom"}-${lr.left + lr.width / 2 < mr.left + mr.width / 2 ? "left" : "right"}`;
    }
  }
  return { legend, position: pos ?? "bottom-right" };
}

function paintSnapshotChrome(
  ctx: CanvasRenderingContext2D,
  mapEl: Element | null,
  meta: {
    readonly w: number;
    readonly h: number;
    readonly d: boolean;
    readonly s?: MapSnapshotOptions["snapshot"];
    readonly o?: MapSnapshotOptions;
  },
): void {
  const painter = new SnapshotPainter(ctx);
  const qt = (sel: string) => mapEl?.querySelector(sel)?.textContent?.trim() || "";
  const title = meta.o?.title?.trim() ?? "";
  const right = [
    meta.o?.scaleText?.trim() || qt(".maplibregl-ctrl-scale"),
    meta.o?.attribution?.trim() || qt(".maplibregl-ctrl-attrib") || "Honua",
  ]
    .filter(Boolean)
    .join("  ·  ");
  const barH = painter.drawCartoucheBar([meta.w, meta.h], title, right);
  const res = resolveSnapshotLegend(mapEl, meta.s, meta.o);
  if (res) {
    painter.drawLegend(res.legend, {
      width: meta.w,
      height: meta.h,
      barHeight: barH,
      theme: meta.d ? "dark" : "light",
      position: res.position,
    });
  }
}

function resolveSnapshotMeta(mapEl: Element | null, options?: MapSnapshotOptions) {
  const snap =
    options?.snapshot ??
    (mapEl as { cx?: { getSnapshot?: () => MapSnapshotOptions["snapshot"] } } | null)?.cx?.getSnapshot?.() ??
    (
      mapEl?.closest("honua-exploration") as { context?: { getSnapshot?: () => MapSnapshotOptions["snapshot"] } } | null
    )?.context?.getSnapshot?.();
  const explicitBasemap =
    snap && "hasChosenBasemap" in snap && snap.hasChosenBasemap === false ? undefined : snap?.basemap;
  const basemap = explicitBasemap || mapEl?.getAttribute("basemap") || "";
  const themed = mapEl?.closest?.("[theme],[data-honua-theme]");
  const themeDark = (themed?.getAttribute("theme") ?? themed?.getAttribute("data-honua-theme")) === "dark";
  const dark = options?.dark ?? (basemap ? resolveMutedBasemapPalette(basemap.toLowerCase()).dark : themeDark);
  return { snap, dark };
}

export function captureMapSnapshot(
  mapEl: Element | null,
  options?: MapSnapshotOptions,
): { readonly dataUrl: string; readonly width: number; readonly height: number } | null {
  if (typeof document === "undefined") return null;
  const mapObj = (mapEl as { map?: { getCanvas?: () => HTMLCanvasElement; triggerRepaint?: () => void } } | null)?.map;
  mapObj?.triggerRepaint?.();
  const src = mapObj?.getCanvas?.() ?? mapEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
  const [w, h] = [src?.width || 800, src?.height || 520];
  const out = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = out.getContext?.("2d");
  if (!c) {
    const raw = src?.toDataURL?.("image/png");
    return raw ? { dataUrl: raw, width: w, height: h } : null;
  }
  const { snap, dark } = resolveSnapshotMeta(mapEl, options);
  c.fillStyle = dark ? "#0f1b26" : "#f3efe6";
  c.fillRect(0, 0, w, h);
  if (src?.width && src.height) {
    try {
      c.drawImage(src, 0, 0, w, h);
    } catch {}
  }
  const cw = (mapEl as HTMLElement | null)?.clientWidth ?? 0;
  const dpr = cw > 0 && w > cw ? Math.min(3, w / cw) : 1;
  c.save?.();
  if (dpr !== 1) c.scale?.(dpr, dpr);
  paintSnapshotChrome(c, mapEl, { w: w / dpr, h: h / dpr, d: dark, s: snap, o: options });
  c.restore?.();
  try {
    return { dataUrl: out.toDataURL("image/png"), width: w, height: h };
  } catch {
    return null;
  }
}
