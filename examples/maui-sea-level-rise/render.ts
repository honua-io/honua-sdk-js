import { filter } from "@honua/sdk";
import type { HonuaExplorationElement } from "@honua/ui";
import type { ElevationProbeResult } from "./protocol.js";
import {
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  type ScaleTier,
  type SectorSpec,
  TIER_FILTER_OWNER,
  type Tone,
} from "./sectors.js";

export interface DoorStatusUpdate {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

export function setDoorState(update: DoorStatusUpdate): void {
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${update.id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${update.id}"]`);
  if (badgeEl) {
    badgeEl.textContent = update.badge;
    badgeEl.dataset.tone = update.tone;
  }
  if (!metricsEl) return;
  metricsEl.replaceChildren();
  if (update.sub) {
    const main = document.createElement("span");
    main.className = "door-metrics-main";
    main.textContent = update.metrics;
    const detail = document.createElement("span");
    detail.className = "door-metrics-sub";
    detail.textContent = update.sub;
    metricsEl.append(main, detail);
  } else {
    metricsEl.textContent = update.metrics;
  }
}

export function setVerificationState(tone: Tone, text: string, pillLabel?: string): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const dot = document.querySelector<HTMLElement>("[data-overall-dot]");
  const pill = document.querySelector<HTMLElement>("[data-provenance-label]");
  if (banner) banner.dataset.tone = tone;
  if (label) label.textContent = text;
  if (dot) dot.dataset.tone = tone;
  if (pill && pillLabel) pill.textContent = pillLabel;
}

export function setLoadingDetail(title: string, detail: string): void {
  const titleEl = document.querySelector<HTMLElement>("[data-loading-title]");
  const detailEl = document.querySelector<HTMLElement>("[data-loading-detail]");
  if (titleEl) titleEl.textContent = title;
  if (detailEl) detailEl.textContent = detail;
}

export function formatDoorMetrics(result: DoorLoadResult): readonly [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countText =
    result.totalCount !== null && result.totalCount !== result.features.length
      ? `${loaded} of ${result.totalCount.toLocaleString()} zones`
      : `${loaded} zones`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countText, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

export function syncServerLinks(server: string, doors: readonly DoorSpec[]): void {
  const host = new URL(server).host;
  const serverLink = document.querySelector<HTMLAnchorElement>("[data-server-link]");
  if (serverLink) {
    serverLink.href = server;
    serverLink.textContent = host;
  }
  for (const door of doors) {
    const link = document.querySelector<HTMLAnchorElement>(`[data-door-link="${door.id}"]`);
    if (link) link.href = door.inspectUrl;
  }
  const errorLink = document.querySelector<HTMLAnchorElement>("[data-error-link]");
  if (errorLink) errorLink.href = doors[0].inspectUrl;
}

export function setActiveSectorHeader(sector: SectorSpec | null, customTitle?: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-sector-btn]")) {
    btn.setAttribute("aria-pressed", String(sector !== null && btn.dataset.sectorBtn === sector.id));
  }
  const titleEl = document.querySelector<HTMLElement>("[data-sector-title]");
  const noteEl = document.querySelector<HTMLElement>("[data-sector-note]");
  if (titleEl) titleEl.textContent = customTitle ?? sector?.label ?? "Current Viewport";
  if (noteEl) {
    noteEl.textContent =
      sector?.note ?? "Showing live 3.2 ft sea-level-rise exposure zones intersecting the active map viewport.";
  }
}

export function renderDataNote(options: {
  readonly loaded: number;
  readonly totalCount: number | null;
  readonly nullGeomCount: number;
  readonly capped: boolean;
}): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [`${options.loaded.toLocaleString()} mapped exposure zones rendered in this coastal sector.`];
  if (options.capped) {
    const total = options.totalCount !== null ? ` of ${options.totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${options.loaded.toLocaleString()}${total} zones.`);
  }
  if (options.nullGeomCount > 0) {
    parts.push(`${options.nullGeomCount.toLocaleString()} records had empty geometry and were omitted.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

export function renderCountyTotal(total: number | null): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const detailEl = document.querySelector<HTMLElement>("[data-county-detail]");
  if (total === null) {
    if (totalEl) totalEl.textContent = "Unavailable";
    return;
  }
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} zones`;
  if (detailEl) {
    detailEl.textContent = `Maui Nui 3.2 ft sea-level-rise exposure layer spans ${total.toLocaleString()} MultiPolygon zones across Maui, Molokaʻi, and Lānaʻi.`;
  }
}

export function renderProbePending(title: string, acresText: string, coords: readonly [number, number]): void {
  const emptyEl = document.querySelector<HTMLElement>("[data-probe-empty]");
  const readoutEl = document.querySelector<HTMLElement>("[data-probe-readout]");
  const nameEl = document.querySelector<HTMLElement>("[data-probe-name]");
  const badgeEl = document.querySelector<HTMLElement>("[data-probe-margin-badge]");
  const elevEl = document.querySelector<HTMLElement>("[data-probe-elev]");
  const marginEl = document.querySelector<HTMLElement>("[data-probe-margin]");
  const acresEl = document.querySelector<HTMLElement>("[data-probe-acres]");
  const coordsEl = document.querySelector<HTMLElement>("[data-probe-coords]");

  if (emptyEl) emptyEl.hidden = true;
  if (readoutEl) readoutEl.hidden = false;
  if (nameEl) nameEl.textContent = title;
  if (badgeEl) {
    badgeEl.textContent = "Sampling DEM…";
    badgeEl.dataset.tone = "pending";
  }
  if (elevEl) elevEl.textContent = "Querying…";
  if (marginEl) marginEl.textContent = "—";
  if (acresEl) acresEl.textContent = acresText;
  if (coordsEl) coordsEl.textContent = `${coords[1].toFixed(4)}°N, ${Math.abs(coords[0]).toFixed(4)}°W`;
}

export function renderProbeResult(result: ElevationProbeResult): void {
  const badgeEl = document.querySelector<HTMLElement>("[data-probe-margin-badge]");
  const elevEl = document.querySelector<HTMLElement>("[data-probe-elev]");
  const marginEl = document.querySelector<HTMLElement>("[data-probe-margin]");

  if (!result.hasData || result.feet === null || result.meters === null || result.marginFeet === null) {
    if (badgeEl) {
      badgeEl.textContent = result.statusLabel;
      badgeEl.dataset.tone = "warn";
    }
    if (elevEl) elevEl.textContent = "Sea level / offshore";
    if (marginEl) marginEl.textContent = "At marine datum";
    return;
  }

  const belowDatum = result.marginFeet <= 0;
  if (badgeEl) {
    badgeEl.textContent = result.statusLabel;
    badgeEl.dataset.tone = belowDatum ? "error" : result.marginFeet <= 3 ? "warn" : "ok";
  }
  if (elevEl) elevEl.textContent = `${result.feet.toFixed(1)} ft (${result.meters.toFixed(1)} m)`;
  if (marginEl) {
    marginEl.textContent = belowDatum
      ? `${Math.abs(result.marginFeet).toFixed(1)} ft below 3.2 ft SLR`
      : `+${result.marginFeet.toFixed(1)} ft above 3.2 ft SLR`;
  }
}

export function setLoadingChrome(title: string, mode: "loading" | "idle", host: string): void {
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");
  const queryBtn = document.querySelector<HTMLButtonElement>("[data-query-extent-btn]");
  if (mode === "loading") {
    document.body.dataset.state = "loading";
    if (loadingOverlay) loadingOverlay.hidden = false;
    if (errorOverlay) errorOverlay.hidden = true;
    if (fallbackToast) fallbackToast.hidden = true;
    setLoadingDetail(`Loading ${title}…`, `Querying OGC API Features and GeoServices REST on ${host}`);
    setVerificationState("pending", `Reading ${title} via both protocols…`, "Syncing");
    setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
    setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  }
  if (refreshBtn) refreshBtn.disabled = mode === "loading";
  if (queryBtn) queryBtn.disabled = mode === "loading";
}

export function applyTierFilter(exploration: HonuaExplorationElement, tier: ScaleTier | null): void {
  exploration.context.setFilter(
    TIER_FILTER_OWNER,
    tier ? filter.eq("scale_tier", tier) : null,
    tier ? { label: tier } : undefined,
  );
}
