import { escapeHtml, filter } from "@honua/sdk";
import { aggregateMetric, formatLabel, formatMetricValue } from "@honua/sdk/cartography";
import type { Feature } from "geojson";
import type { ExplorationContext } from "../context.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";

export interface TimeseriesRenderHost {
  readonly el: HTMLElement;
  readonly cx: ExplorationContext | null;
  readonly snap: ExplorationSnapshot;
  readonly field: string;
  readonly valueField?: string;
  readonly stat: MetricStat;
  readonly bins: number;
  readonly label: string;
  readonly format: string;
  readonly owner: string;
  readonly actorId: string;
  readonly crossFilter: boolean;
  readonly followExtent: boolean;
  readonly ignoreFilters: boolean;
  readonly vis: readonly Feature[];
  readonly paint: (body: string, act: string) => void;
}

const pTime = (r: unknown): number =>
  typeof r === "number" ? (Number.isFinite(r) ? r : Number.NaN) : Date.parse(String(r ?? ""));

export function renderTimeseriesChart(h: TimeseriesRenderHost): void {
  const tl = formatLabel(h.field);
  const fm = (n: number, f: string) => formatMetricValue(n, { format: f });
  const fc = (n: number) => fm(n, "compact");
  const agg = h.cx?.aggregateWidget({
    kind: "timeseries",
    field: h.field,
    valueField: h.valueField,
    stat: h.stat,
    bins: h.bins,
    followExtent: h.followExtent,
    ignoreFilters: h.ignoreFilters,
    excludeOwnerId: h.owner,
  });

  let raw0: unknown;
  let pts: [number, number, string?][] = [];
  if (agg?.points?.length) {
    pts = agg.points.map((p): [number, number, string?] => [p.time, p.value, p.label]).sort((a, b) => a[0] - b[0]);
  } else {
    const rows = h.vis
      .map((f) => [pTime((f.properties as Record<string, unknown> | null)?.[h.field]), f] as const)
      .filter(([t]) => Number.isFinite(t))
      .sort((a, b) => a[0] - b[0]);
    if (rows.length) {
      raw0 = (rows[0][1].properties as Record<string, unknown> | null)?.[h.field];
      const t0 = rows[0][0];
      const step = new Set(rows.map(([t]) => t)).size > h.bins ? (rows.at(-1)![0] - t0) / h.bins || 1 : 0;
      const m = new Map<number, Feature[]>();
      for (const [t, f] of rows) {
        const k = step ? t0 + (Math.min(h.bins - 1, Math.floor((t - t0) / step)) + 0.5) * step : t;
        (m.get(k) ?? m.set(k, []).get(k)!).push(f);
      }
      pts = [...m].map(([t, fs]) => [t, aggregateMetric(fs, h.stat, h.valueField)]);
    }
  }

  if (!pts.length) {
    h.paint(
      `<div class="honua-empty">No time values for ${escapeHtml(tl)}.</div>`,
      '<span class="honua-panel-meta">0 pts</span>',
    );
    return;
  }

  const [minT, maxT] = [pts[0][0], pts.at(-1)![0]];
  const spanT = maxT - minT || 1;
  const minV = Math.min(0, ...pts.map((p) => p[1]));
  const maxV = Math.max(...pts.map((p) => p[1]));
  const spanV = maxV - minV || 1;
  const toX = (t: number) => +(36 + ((t - minT) / spanT) * 194).toFixed(1);
  const toY = (v: number) => +(104 - ((v - minV) / spanV) * 94).toFixed(1);
  const isNum = typeof raw0 === "number";
  const fmtT = (t: number) =>
    isNum && Math.abs(maxT) < 1e9 ? `${Math.round(t)}` : new Date(t).toISOString().slice(0, 10);

  const coords = pts.map((p) => [toX(p[0]), toY(p[1]), p] as const);
  const lineD = coords.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
  const ac = h.ignoreFilters ? undefined : h.snap.filterClauses[h.owner];
  let [curLo, curHi] = [minT, maxT];
  if (ac?.expr.op === "and") {
    for (const e of ac.expr.exprs) {
      const v = "value" in e ? pTime(e.value) : Number.NaN;
      if (Number.isFinite(v)) {
        if (e.op === "gte") curLo = v;
        else if (e.op === "lte") curHi = v;
      }
    }
  }

  const [bx0, bx1] = [toX(Math.max(minT, curLo)), toX(Math.min(maxT, curHi))];
  const [lp, hp] = [((curLo - minT) / spanT) * 100, ((curHi - minT) / spanT) * 100];
  const dis = h.crossFilter ? "" : " disabled";
  const stepAttr = Math.max(1, Math.round(spanT / 100));
  const svg = `<svg class="honua-scatter honua-ts-svg" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(h.label)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${escapeHtml(fc(maxV))}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${escapeHtml(fc(minV))}</text><text class="honua-scatter-tick" x="36" y="117">${escapeHtml(pts[0][2] ?? fmtT(minT))}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${escapeHtml(pts.at(-1)![2] ?? fmtT(maxT))}</text><g style="color:var(--honua-accent)" fill="currentColor" stroke="currentColor"><path class="honua-ts-area" d="${lineD} L${coords.at(-1)![0]} 104 L${coords[0][0]} 104 Z" fill-opacity=".18" stroke="none"/><path class="honua-ts-line" d="${lineD}" fill="none" stroke-width="1.8"/><rect class="honua-ts-brush" x="${bx0}" y="10" width="${ac ? Math.max(2, bx1 - bx0) : 0}" height="94" fill-opacity=".22"/>${coords.map(([x, y, p]) => `<circle class="honua-ts-pt" cx="${x}" cy="${y}" r="2.8" stroke="none"><title>${escapeHtml(`${p[2] ?? fmtT(p[0])}: ${fm(p[1], h.format)}`)}</title></circle>`).join("")}</g></svg>`;
  const sl =
    maxT > minT
      ? `<div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill" style="left:${lp.toFixed(1)}%;width:${Math.max(0, hp - lp).toFixed(1)}%"></span></span><input type="range" class="honua-range-in" data-ts-thumb="min" min="${minT}" max="${maxT}" step="${stepAttr}" value="${curLo}" aria-label="Minimum ${escapeHtml(tl)}"${dis}/><input type="range" class="honua-range-in" data-ts-thumb="max" min="${minT}" max="${maxT}" step="${stepAttr}" value="${curHi}" aria-label="Maximum ${escapeHtml(tl)}"${dis}/></div>`
      : "";
  const rst = '<button type="button" class="honua-btn honua-btn-ghost honua-btn-sm" data-chart-reset>Clear</button>';
  h.paint(`${svg}${sl}`, ac ? rst : `<span class="honua-panel-meta">${pts.length} pts</span>`);

  if (!h.crossFilter || maxT <= minT) return;
  const enc = (t: number) =>
    isNum ? t : new Date(t).toISOString().slice(0, typeof raw0 === "string" && raw0.length === 10 ? 10 : 24);
  const apply = (a: number, b: number) => {
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    h.cx?.setFilter(
      h.owner,
      lo <= minT && hi >= maxT ? null : filter.and(filter.gte(h.field, enc(lo)), filter.lte(h.field, enc(hi))),
      { actorId: h.actorId, label: `${tl}: ${fmtT(lo)}–${fmtT(hi)}` },
    );
  };

  for (const inp of h.el.querySelectorAll<HTMLInputElement>("input[data-ts-thumb]")) {
    inp.addEventListener("change", () => {
      const loEl = h.el.querySelector<HTMLInputElement>('input[data-ts-thumb="min"]');
      const hiEl = h.el.querySelector<HTMLInputElement>('input[data-ts-thumb="max"]');
      if (loEl && hiEl) apply(Number(loEl.value), Number(hiEl.value));
    });
  }

  const svgEl = h.el.querySelector<SVGSVGElement>(".honua-ts-svg");
  const rectEl = svgEl?.querySelector<SVGRectElement>(".honua-ts-brush");
  if (svgEl && rectEl) {
    let sx: number | null = null;
    let pid: number | null = null;
    const toSvgX = (ev: PointerEvent) => {
      const r = svgEl.getBoundingClientRect();
      return Math.max(36, Math.min(230, r.width > 0 ? ((ev.clientX - r.left) / r.width) * 240 : ev.clientX));
    };
    const end = () => {
      if (pid !== null) {
        try {
          if (svgEl.hasPointerCapture?.(pid)) svgEl.releasePointerCapture?.(pid);
        } catch {}
        pid = null;
      }
      for (const t of ["pointermove", "pointerup", "pointercancel"] as const) window.removeEventListener(t, onWin);
    };
    const onWin = (ev: PointerEvent) => {
      if (sx === null || !svgEl.isConnected) {
        sx = null;
        return end();
      }
      if (ev.type === "pointercancel") {
        sx = null;
        rectEl.setAttribute("x", String(bx0));
        rectEl.setAttribute("width", String(ac ? Math.max(2, bx1 - bx0) : 0));
        return end();
      }
      const x = toSvgX(ev);
      rectEl.setAttribute("x", String(Math.min(sx, x)));
      rectEl.setAttribute("width", String(Math.abs(x - sx)));
      if (ev.type === "pointerup") {
        const s = sx;
        sx = null;
        end();
        if (Math.abs(x - s) >= 3) apply(minT + ((s - 36) / 194) * spanT, minT + ((x - 36) / 194) * spanT);
      }
    };
    svgEl.addEventListener("pointerdown", (ev) => {
      sx = toSvgX(ev);
      if (typeof ev.pointerId === "number") {
        try {
          svgEl.setPointerCapture?.(ev.pointerId);
          pid = ev.pointerId;
        } catch {}
      }
      rectEl.setAttribute("x", String(sx));
      rectEl.setAttribute("width", "0");
      for (const t of ["pointermove", "pointerup", "pointercancel"] as const) window.addEventListener(t, onWin);
    });
  }
}
