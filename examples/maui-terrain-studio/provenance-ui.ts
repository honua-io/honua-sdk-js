import type { LoadedRasterLayer, RasterDoorReceipt } from "./raster-client.js";
import type { DoorId, Tone } from "./terrain-config.js";

export function setDoorReceipt(options: {
  readonly id: DoorId;
  readonly receipt: RasterDoorReceipt;
  readonly badgeOverride?: string;
  readonly toneOverride?: Tone;
}): void {
  const { id, receipt, badgeOverride, toneOverride } = options;
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${id}"]`);
  const tone: Tone = toneOverride ?? (receipt.ok ? "ok" : "error");
  if (badgeEl) {
    badgeEl.textContent = badgeOverride ?? (receipt.ok ? "Live" : "Error");
    badgeEl.dataset.tone = tone;
  }
  if (!metricsEl) return;
  metricsEl.replaceChildren();
  const main = document.createElement("span");
  main.className = "door-metrics-main";
  main.textContent = receipt.detail;
  const sub = document.createElement("span");
  sub.className = "door-metrics-sub";
  sub.textContent = receipt.ok ? `${Math.round(receipt.durationMs).toLocaleString()} ms` : "Failed";
  metricsEl.append(main, sub);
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

export function showDualError(message: string): void {
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  document.body.dataset.state = "error";
  if (loadingOverlay) loadingOverlay.hidden = true;
  if (errorOverlay) errorOverlay.hidden = false;
  if (errorDetail) errorDetail.textContent = message;
  setVerificationState("error", "Both OGC API Maps and GeoServices ImageServer failed.", "Offline");
}

export function updateRasterProvenance(options: {
  readonly primary: LoadedRasterLayer;
  readonly lensLabel: string;
  readonly splitMode: "on" | "off";
}): void {
  const { primary, lensLabel, splitMode } = options;
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  const isFallback = !primary.ogcReceipt.ok && primary.imageServerReceipt.ok;

  setDoorReceipt({ id: "ogc", receipt: primary.ogcReceipt });
  setDoorReceipt({
    id: "imageserver",
    receipt: primary.imageServerReceipt,
    badgeOverride: isFallback ? "Fallback" : undefined,
    toneOverride: isFallback ? "warn" : undefined,
  });
  if (isFallback) {
    setVerificationState("warn", "OGC API Maps unreachable — rendering live via GeoServices ImageServer.", "Fallback");
    if (fallbackToast && fallbackText) {
      fallbackText.textContent = `OGC API Maps failed (${primary.ogcReceipt.detail}) — rendering live ${lensLabel} from GeoServices ImageServer.`;
      fallbackToast.hidden = false;
    }
  } else if (primary.ogcReceipt.ok && primary.imageServerReceipt.ok) {
    setVerificationState("ok", "Verified: OGC API Maps & GeoServices ImageServer responded live.", "Verified");
    if (fallbackToast) fallbackToast.hidden = true;
  } else {
    setVerificationState("warn", `Rendered via ${primary.usedProtocol}; secondary door unavailable.`, "Partial");
  }
  if (noteEl) {
    noteEl.textContent = `Active raster: ${lensLabel} (${primary.usedProtocol}). Split compare: ${splitMode === "on" ? "active vs 20 m Satellite" : "off"}.`;
    noteEl.hidden = false;
  }
}
