import type { CartoTheme } from "./color.js";
import type { LegendModel } from "./legend-model.js";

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
  readonly theme?: CartoTheme;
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
