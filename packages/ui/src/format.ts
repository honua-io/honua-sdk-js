import {
  ICONS,
  btnHtml,
  emptyHtml,
  formatCellValue,
  formatLabel,
  formatMetricValue,
  interpolateFeatureTemplate,
  metaHtml,
  parseCsvList,
  renderPanelHtml,
  renderScopePill,
  swatchHtml,
} from "@honua/sdk/carto";
import { computeGeometryCentroid } from "@honua/sdk/geometry";

export {
  ICONS,
  btnHtml,
  computeGeometryCentroid,
  emptyHtml,
  formatCellValue,
  formatLabel,
  formatMetricValue,
  interpolateFeatureTemplate,
  metaHtml,
  parseCsvList,
  renderScopePill,
  swatchHtml,
};

export function panelHtml(titleHtml: string, bodyHtml: string, rightHtml = "", bodyCls = "", headCls = ""): string {
  return renderPanelHtml(titleHtml, bodyHtml, { rightHtml, bodyCls, headCls });
}

export function downloadHref(href: string, name: string): void {
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return;
  try {
    Object.assign(document.createElement("a"), { href, download: name }).click();
  } catch {}
}

export function downloadBlob(payload: string, mime: string, name: string): void {
  if (typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function") {
    const href = URL.createObjectURL(new Blob([payload], { type: mime }));
    downloadHref(href, name);
    setTimeout(() => URL.revokeObjectURL(href), 1e3);
  }
}
