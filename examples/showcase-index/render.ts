import { type DemoSpec, SHOWCASE_DEMOS, buildDoorUrls, buildLaunchHref } from "./catalog.js";
import type { DemoProbeResult, DoorTone, ProtocolCheck } from "./live.js";

export type ThemeMode = "light" | "dark";

export interface DirectoryView {
  readonly demos: readonly DemoSpec[];
  readonly activeId: string;
  readonly theme: ThemeMode;
  readonly probes: ReadonlyMap<string, DemoProbeResult>;
}

export interface PlateView {
  readonly demo: DemoSpec;
  readonly theme: ThemeMode;
  readonly server: string;
  readonly probe?: DemoProbeResult;
}

export function colorsFor(demo: DemoSpec, theme: ThemeMode): Readonly<Record<string, string>> {
  return theme === "dark" ? demo.categoriesDark : demo.categoriesLight;
}

function formatProtocolCell(probe: DemoProbeResult | undefined, check: ProtocolCheck | undefined): string {
  if (!probe || !check) return "…";
  return check.ok ? `${check.count?.toLocaleString() ?? "—"} · ${check.durationMs}ms` : "Error";
}

function renderLegend(demo: DemoSpec, theme: ThemeMode): void {
  const legendEl = document.querySelector<HTMLElement>("[data-plate-legend]");
  if (!legendEl) return;
  legendEl.replaceChildren();
  for (const [label, color] of Object.entries(colorsFor(demo, theme)).slice(0, 5)) {
    const item = document.createElement("span");
    item.className = "plate-swatch";
    const dot = document.createElement("span");
    dot.className = "plate-swatch-dot";
    dot.style.backgroundColor = color;
    const text = document.createElement("span");
    text.textContent = label;
    item.append(dot, text);
    legendEl.append(item);
  }
}

export function renderPlateTelemetry(probe: DemoProbeResult | undefined): void {
  const telemetryEl = document.querySelector<HTMLElement>("[data-plate-telemetry]");
  if (!telemetryEl) return;
  if (!probe) {
    telemetryEl.dataset.tone = "pending";
    telemetryEl.textContent = "Verifying OGC API Features & GeoServices REST…";
    return;
  }
  telemetryEl.dataset.tone = probe.tone;
  if (probe.tone === "error") {
    telemetryEl.textContent = "Live endpoints unavailable · Retry or launch app directly";
    return;
  }
  const ogcText = probe.ogc.ok
    ? `OGC ${probe.ogc.count?.toLocaleString() ?? "—"} (${probe.ogc.durationMs}ms)`
    : "OGC offline";
  const geoText = probe.geoservices.ok
    ? `GeoServices ${probe.geoservices.count?.toLocaleString() ?? "—"} (${probe.geoservices.durationMs}ms)`
    : "GeoServices offline";
  telemetryEl.textContent = `${probe.summary} · ${ogcText} · ${geoText}`;
}

export function renderCuratorialPlate(view: PlateView): void {
  const doors = buildDoorUrls(view.server, view.demo);
  const accent = view.theme === "dark" ? view.demo.accentDark : view.demo.accentLight;
  const titleEl = document.querySelector<HTMLElement>("[data-plate-title]");
  const techEl = document.querySelector<HTMLElement>("[data-plate-technique]");
  const storyEl = document.querySelector<HTMLElement>("[data-plate-story]");
  const launchEl = document.querySelector<HTMLAnchorElement>("[data-plate-launch]");
  const ogcEl = document.querySelector<HTMLAnchorElement>("[data-plate-ogc]");
  const geoEl = document.querySelector<HTMLAnchorElement>("[data-plate-geo]");

  if (titleEl) titleEl.textContent = view.demo.title;
  if (techEl) {
    techEl.textContent = view.demo.techniqueLabel;
    techEl.style.setProperty("--tech-color", accent);
  }
  if (storyEl) storyEl.textContent = view.demo.story;
  if (launchEl) {
    launchEl.href = buildLaunchHref(view.demo, view.server);
    launchEl.textContent = `Open ${view.demo.title}`;
  }
  if (ogcEl) ogcEl.href = doors.ogcInspectUrl;
  if (geoEl) geoEl.href = doors.geoInspectUrl;

  renderLegend(view.demo, view.theme);
  renderPlateTelemetry(view.probe);
}

function buildDirectoryRow(demo: DemoSpec, view: DirectoryView): HTMLLIElement {
  const li = document.createElement("li");
  const probe = view.probes.get(demo.id);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "atlas-row";
  btn.dataset.demoId = demo.id;
  btn.setAttribute("aria-current", demo.id === view.activeId ? "true" : "false");

  const lead = document.createElement("span");
  lead.className = "atlas-row-dot";
  lead.style.backgroundColor = view.theme === "dark" ? demo.accentDark : demo.accentLight;
  lead.setAttribute("aria-hidden", "true");

  const copy = document.createElement("span");
  copy.className = "atlas-row-copy";
  const title = document.createElement("span");
  title.className = "atlas-row-title";
  title.textContent = demo.title;
  const hook = document.createElement("span");
  hook.className = "atlas-row-hook";
  hook.textContent = demo.hook;
  copy.append(title, hook);

  const meta = document.createElement("span");
  meta.className = "atlas-row-meta";
  const count = document.createElement("span");
  count.className = "atlas-row-count";
  count.textContent = probe?.matchedCount != null ? probe.matchedCount.toLocaleString() : "—";
  const region = document.createElement("span");
  region.className = "atlas-row-region";
  region.textContent = demo.regionLabel;
  meta.append(count, region);

  btn.append(lead, copy, meta);
  li.append(btn);
  return li;
}

export function renderDirectory(view: DirectoryView): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-atlas-list]");
  if (!listEl) return;
  listEl.replaceChildren(...view.demos.map((demo) => buildDirectoryRow(demo, view)));
}

export function updateMastheadStatus(probes: ReadonlyMap<string, DemoProbeResult>): void {
  const dot = document.querySelector<HTMLElement>("[data-overall-dot]");
  const label = document.querySelector<HTMLElement>("[data-provenance-label]");
  const settled = [...probes.values()];
  const total = SHOWCASE_DEMOS.length;
  const verified = settled.filter((p) => p.tone === "ok").length;
  const reachable = settled.filter((p) => p.tone === "ok" || p.tone === "warn").length;

  let tone: DoorTone = "pending";
  let text = `Checking ${settled.length}/${total}`;
  if (settled.length === total) {
    tone = verified === total ? "ok" : reachable > 0 ? "warn" : "error";
    text =
      verified === total
        ? `Live · ${verified}/${total}`
        : reachable > 0
          ? `Partial · ${reachable}/${total}`
          : "Offline";
  }
  if (dot) dot.dataset.tone = tone;
  if (label) label.textContent = text;
}

export function renderProvenanceTable(probes: ReadonlyMap<string, DemoProbeResult>): void {
  const tbody = document.querySelector<HTMLTableSectionElement>("[data-provenance-rows]");
  if (!tbody) return;
  tbody.replaceChildren();
  for (const demo of SHOWCASE_DEMOS) {
    const tr = document.createElement("tr");
    const probe = probes.get(demo.id);

    const nameCell = document.createElement("td");
    nameCell.className = "prov-name";
    nameCell.textContent = demo.title;

    const ogcCell = document.createElement("td");
    ogcCell.className = "prov-num";
    ogcCell.textContent = formatProtocolCell(probe, probe?.ogc);

    const geoCell = document.createElement("td");
    geoCell.className = "prov-num";
    geoCell.textContent = formatProtocolCell(probe, probe?.geoservices);

    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "prov-badge";
    badge.dataset.tone = probe?.tone ?? "pending";
    badge.textContent = probe?.summary ?? "Pending";
    statusCell.append(badge);

    tr.append(nameCell, ogcCell, geoCell, statusCell);
    tbody.append(tr);
  }
}

export function setPreviewPill(tone: DoorTone, region: string, detail: string): void {
  const dot = document.querySelector<HTMLElement>("[data-preview-dot]");
  const regionEl = document.querySelector<HTMLElement>("[data-preview-region]");
  const detailEl = document.querySelector<HTMLElement>("[data-preview-detail]");
  if (dot) dot.dataset.tone = tone;
  if (regionEl) regionEl.textContent = region;
  if (detailEl) detailEl.textContent = detail;
}

export function setBannerNotice(message: string | null): void {
  const banner = document.querySelector<HTMLElement>("[data-stage-notice]");
  const text = document.querySelector<HTMLElement>("[data-stage-notice-text]");
  if (!banner || !text) return;
  if (!message) {
    banner.hidden = true;
    return;
  }
  text.textContent = message;
  banner.hidden = false;
}
