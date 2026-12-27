import { FEET_PER_METER, type ThemeMode, type TransectProfile, type TransectSample } from "./terrain-config.js";
import type { HypsometryZone, PixelProbeReading } from "./transect-sampler.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const CHART_W = 860;
const CHART_H = 122;
const PAD_L = 48;
const PAD_R = 16;
const PAD_T = 12;
const PAD_B = 22;

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
  return el;
}

export function renderHypsometry(zones: readonly HypsometryZone[]): void {
  const container = document.querySelector<HTMLElement>("[data-hist-bars]");
  if (!container) return;
  container.replaceChildren();
  const maxPct = Math.max(1, ...zones.map((z) => z.percent));

  for (const zone of zones) {
    const row = document.createElement("div");
    row.className = "hist-row";

    const head = document.createElement("div");
    head.className = "hist-row-head";
    const name = document.createElement("span");
    name.className = "hist-label";
    name.textContent = `${zone.label} · ${zone.rangeLabel}`;
    const pct = document.createElement("span");
    pct.className = "hist-pct mono-num";
    pct.textContent = `${zone.percent.toFixed(1)}%`;
    head.append(name, pct);

    const track = document.createElement("span");
    track.className = "hist-track";
    const fill = document.createElement("span");
    fill.className = "hist-fill";
    fill.style.width = `${Math.max(3, Math.round((zone.percent / maxPct) * 100))}%`;
    fill.style.background = zone.color;
    track.append(fill);

    row.append(head, track);
    container.append(row);
  }
}

export function renderPixelProbe(reading: PixelProbeReading): void {
  const coordsEl = document.querySelector<HTMLElement>("[data-probe-coords]");
  const elevEl = document.querySelector<HTMLElement>("[data-probe-elev]");
  const relEl = document.querySelector<HTMLElement>("[data-probe-relief]");
  const rgbEl = document.querySelector<HTMLElement>("[data-probe-rgb]");
  const swatchEl = document.querySelector<HTMLElement>("[data-probe-swatch]");

  if (coordsEl) {
    coordsEl.textContent = `${reading.lat.toFixed(3)}°N, ${Math.abs(reading.lng).toFixed(3)}°W`;
  }
  if (elevEl) {
    if (reading.elevationMeters === null) {
      elevEl.textContent = "Sea / NoData";
    } else {
      const m = Math.round(reading.elevationMeters);
      const ft = Math.round(reading.elevationMeters * FEET_PER_METER);
      elevEl.textContent = `${m.toLocaleString()} m (${ft.toLocaleString()} ft)`;
    }
  }
  if (relEl) {
    relEl.textContent = reading.reliefIntensity !== null ? `${reading.reliefIntensity} / 255` : "—";
  }
  if (rgbEl && swatchEl) {
    if (reading.rgb) {
      const [r, g, b] = reading.rgb;
      rgbEl.textContent = `${r}, ${g}, ${b}`;
      swatchEl.style.background = `rgb(${r}, ${g}, ${b})`;
    } else {
      rgbEl.textContent = "—";
      swatchEl.style.background = "transparent";
    }
  }
}

export function renderProfileSummary(profile: TransectProfile, losMode: "on" | "off"): void {
  const titleEl = document.querySelector<HTMLElement>("[data-profile-title]");
  const subEl = document.querySelector<HTMLElement>("[data-profile-subtitle]");
  const peakEl = document.querySelector<HTMLElement>("[data-stat-peak]");
  const gainEl = document.querySelector<HTMLElement>("[data-stat-gain]");
  const gradeEl = document.querySelector<HTMLElement>("[data-stat-grade]");
  const lenEl = document.querySelector<HTMLElement>("[data-stat-length]");
  const losWrap = document.querySelector<HTMLElement>("[data-stat-los-wrap]");
  const losEl = document.querySelector<HTMLElement>("[data-stat-los]");

  if (titleEl) titleEl.textContent = profile.title;
  if (subEl) {
    subEl.textContent = `${profile.samples.length} live DEM points · ${Math.round(profile.durationMs)} ms · ${profile.startLabel} → ${profile.endLabel}`;
  }
  if (peakEl) peakEl.textContent = `${Math.round(profile.peakMeters).toLocaleString()} m`;
  if (gainEl) gainEl.textContent = `+${Math.round(profile.totalAscentMeters).toLocaleString()} m`;
  if (gradeEl) gradeEl.textContent = `${profile.maxGradePercent.toFixed(1)}%`;
  if (lenEl) lenEl.textContent = `${(profile.lengthMeters / 1000).toFixed(1)} km`;
  if (losWrap) losWrap.hidden = losMode === "off";
  if (losEl) losEl.textContent = `${Math.round(profile.visiblePercent)}%`;
}

interface ChartGeometry {
  readonly maxElev: number;
  readonly maxDist: number;
  readonly plotW: number;
  readonly plotH: number;
  readonly xFor: (dist: number) => number;
  readonly yFor: (elev: number) => number;
  readonly strokePrimary: string;
  readonly strokeOccluded: string;
  readonly fillSoft: string;
  readonly gridColor: string;
  readonly labelColor: string;
}

function buildChartGeometry(profile: TransectProfile, theme: ThemeMode): ChartGeometry {
  const maxElev = Math.max(200, Math.ceil(profile.peakMeters / 500) * 500);
  const maxDist = Math.max(1, profile.lengthMeters);
  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;
  return {
    maxElev,
    maxDist,
    plotW,
    plotH,
    xFor: (dist) => PAD_L + (dist / maxDist) * plotW,
    yFor: (elev) => PAD_T + plotH - (elev / maxElev) * plotH,
    strokePrimary: theme === "dark" ? "#34d399" : "#176b52",
    strokeOccluded: theme === "dark" ? "#fb7185" : "#b94a24",
    fillSoft: theme === "dark" ? "rgba(52, 211, 153, 0.16)" : "rgba(23, 107, 82, 0.14)",
    gridColor: theme === "dark" ? "rgba(238, 243, 240, 0.12)" : "rgba(23, 28, 25, 0.11)",
    labelColor: theme === "dark" ? "#9aa8a0" : "#5a665f",
  };
}

function appendElevationGrid(svg: SVGSVGElement, geo: ChartGeometry): void {
  for (const frac of [0, 0.5, 1]) {
    const val = Math.round(geo.maxElev * frac);
    const y = geo.yFor(val);
    svg.append(
      createSvgEl("line", { x1: PAD_L, y1: y, x2: CHART_W - PAD_R, y2: y, stroke: geo.gridColor, "stroke-width": 1 }),
    );
    const txt = createSvgEl("text", {
      x: PAD_L - 6,
      y: y + 3,
      fill: geo.labelColor,
      "font-size": 10,
      "text-anchor": "end",
    });
    txt.textContent = `${val.toLocaleString()} m`;
    svg.append(txt);
  }
}

function appendLosSegments(svg: SVGSVGElement, profile: TransectProfile, geo: ChartGeometry): void {
  const obsX = geo.xFor(profile.samples[0].distanceMeters);
  const obsY = geo.yFor(profile.samples[0].elevationMeters + 2);
  for (let i = 1; i < profile.samples.length; i += 1) {
    const a = profile.samples[i - 1];
    const b = profile.samples[i];
    const segColor = b.visible ? geo.strokePrimary : geo.strokeOccluded;
    svg.append(
      createSvgEl("line", {
        x1: geo.xFor(a.distanceMeters),
        y1: geo.yFor(a.elevationMeters),
        x2: geo.xFor(b.distanceMeters),
        y2: geo.yFor(b.elevationMeters),
        stroke: segColor,
        "stroke-width": 2.6,
        "stroke-linecap": "round",
      }),
    );
    if (i % 3 === 0 || i === profile.samples.length - 1) {
      svg.append(
        createSvgEl("line", {
          x1: obsX,
          y1: obsY,
          x2: geo.xFor(b.distanceMeters),
          y2: geo.yFor(b.elevationMeters),
          stroke: segColor,
          "stroke-width": 0.85,
          "stroke-dasharray": "3 3",
          opacity: 0.55,
        }),
      );
    }
  }
}

function appendTerrainCurve(options: {
  readonly svg: SVGSVGElement;
  readonly profile: TransectProfile;
  readonly losMode: "on" | "off";
  readonly geo: ChartGeometry;
}): void {
  const { svg, profile, losMode, geo } = options;
  const pts = profile.samples.map(
    (s) => `${geo.xFor(s.distanceMeters).toFixed(1)},${geo.yFor(s.elevationMeters).toFixed(1)}`,
  );
  const areaPoints = `${PAD_L},${PAD_T + geo.plotH} ${pts.join(" ")} ${geo.xFor(geo.maxDist).toFixed(1)},${PAD_T + geo.plotH}`;
  svg.append(createSvgEl("polygon", { points: areaPoints, fill: geo.fillSoft }));

  if (losMode === "on" && profile.samples.length > 1) {
    appendLosSegments(svg, profile, geo);
  } else {
    svg.append(
      createSvgEl("polyline", {
        points: pts.join(" "),
        fill: "none",
        stroke: geo.strokePrimary,
        "stroke-width": 2.4,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      }),
    );
  }

  const startTxt = createSvgEl("text", { x: PAD_L, y: CHART_H - 5, fill: geo.labelColor, "font-size": 10 });
  startTxt.textContent = `0 km · ${profile.startLabel}`;
  const endTxt = createSvgEl("text", {
    x: CHART_W - PAD_R,
    y: CHART_H - 5,
    fill: geo.labelColor,
    "font-size": 10,
    "text-anchor": "end",
  });
  endTxt.textContent = `${(geo.maxDist / 1000).toFixed(1)} km · ${profile.endLabel}`;
  svg.append(startTxt, endTxt);
}

function appendHoverCursor(svg: SVGSVGElement, geo: ChartGeometry, theme: ThemeMode) {
  const cursorLine = createSvgEl("line", {
    x1: PAD_L,
    y1: PAD_T,
    x2: PAD_L,
    y2: PAD_T + geo.plotH,
    stroke: geo.strokePrimary,
    "stroke-width": 1.2,
    "stroke-dasharray": "2 2",
    visibility: "hidden",
  });
  const cursorDot = createSvgEl("circle", {
    cx: PAD_L,
    cy: PAD_T + geo.plotH,
    r: 4.5,
    fill: geo.strokePrimary,
    stroke: theme === "dark" ? "#0d1110" : "#ffffff",
    "stroke-width": 1.8,
    visibility: "hidden",
  });
  svg.append(cursorLine, cursorDot);
  return { cursorLine, cursorDot };
}

function formatHoverReadout(sample: TransectSample, losMode: "on" | "off"): string {
  const ft = Math.round(sample.elevationMeters * FEET_PER_METER);
  const losTag = losMode === "on" ? (sample.visible ? " · Sightline Visible" : " · Ridge Occluded") : "";
  const sign = sample.gradePercent >= 0 ? "+" : "";
  return `${(sample.distanceMeters / 1000).toFixed(2)} km · ${Math.round(sample.elevationMeters).toLocaleString()} m (${ft.toLocaleString()} ft) · Grade ${sign}${sample.gradePercent.toFixed(1)}%${losTag}`;
}

function sampleAtPointer(options: {
  readonly svg: SVGSVGElement;
  readonly profile: TransectProfile;
  readonly geo: ChartGeometry;
  readonly clientX: number;
}): TransectSample | undefined {
  const { svg, profile, geo, clientX } = options;
  const rect = svg.getBoundingClientRect();
  const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * CHART_W;
  const clamped = Math.max(PAD_L, Math.min(CHART_W - PAD_R, relX));
  const idx = Math.round(((clamped - PAD_L) / geo.plotW) * (profile.samples.length - 1));
  return profile.samples[Math.max(0, Math.min(profile.samples.length - 1, idx))];
}

function wireChartHover(options: {
  readonly svg: SVGSVGElement;
  readonly profile: TransectProfile;
  readonly losMode: "on" | "off";
  readonly theme: ThemeMode;
  readonly geo: ChartGeometry;
  readonly onHoverSample: (sample: TransectSample | null) => void;
}): void {
  const { svg, profile, losMode, theme, geo, onHoverSample } = options;
  const hoverEl = document.querySelector<HTMLElement>("[data-hover-readout]");
  const { cursorLine, cursorDot } = appendHoverCursor(svg, geo, theme);

  svg.addEventListener("pointermove", (ev) => {
    const sample = sampleAtPointer({ svg, profile, geo, clientX: ev.clientX });
    if (!sample) return;
    const sx = geo.xFor(sample.distanceMeters);
    cursorLine.setAttribute("x1", String(sx));
    cursorLine.setAttribute("x2", String(sx));
    cursorLine.setAttribute("visibility", "visible");
    cursorDot.setAttribute("cx", String(sx));
    cursorDot.setAttribute("cy", String(geo.yFor(sample.elevationMeters)));
    cursorDot.setAttribute("fill", losMode === "on" && !sample.visible ? geo.strokeOccluded : geo.strokePrimary);
    cursorDot.setAttribute("visibility", "visible");
    if (hoverEl) hoverEl.textContent = formatHoverReadout(sample, losMode);
    onHoverSample(sample);
  });

  svg.addEventListener("pointerleave", () => {
    cursorLine.setAttribute("visibility", "hidden");
    cursorDot.setAttribute("visibility", "hidden");
    if (hoverEl)
      hoverEl.textContent = "Hover across the elevation profile to inspect local grade and track position on the map.";
    onHoverSample(null);
  });
}

export function renderProfileChart(options: {
  readonly profile: TransectProfile;
  readonly losMode: "on" | "off";
  readonly theme: ThemeMode;
  readonly onHoverSample: (sample: TransectSample | null) => void;
}): void {
  const wrap = document.querySelector<HTMLElement>("[data-profile-svg-wrap]");
  if (!wrap) return;
  const geo = buildChartGeometry(options.profile, options.theme);
  const svg = createSvgEl("svg", {
    viewBox: `0 0 ${CHART_W} ${CHART_H}`,
    class: "profile-svg",
    role: "img",
    "aria-label": `Elevation profile for ${options.profile.title}`,
  });
  appendElevationGrid(svg, geo);
  appendTerrainCurve({ svg, profile: options.profile, losMode: options.losMode, geo });
  wireChartHover({ ...options, svg, geo });
  wrap.replaceChildren(svg);
}
