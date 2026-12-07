/** Map scale denominator at MapLibre zoom 0 (512 px tiles, 96 DPI, equator). */
const ZOOM_0_SCALE = 295828763.8;

/** MapLibre zoom for a map scale denominator, to two decimals; 0 for a non-positive scale. */
export function scaleToZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 0;
  return Math.max(0, Math.round(Math.log2(ZOOM_0_SCALE / scale) * 100) / 100);
}

/** Scale-dependent visibility; 0 or absent means no limit on that side. */
export interface ScaleRange {
  /** Most zoomed-out scale at which the layer draws. */
  readonly minScale?: number;
  /** Most zoomed-in scale at which the layer draws. */
  readonly maxScale?: number;
}

/** MapLibre `minzoom`/`maxzoom` for a scale range, omitting each side without a limit. */
export function scaleRangeToZoomRange(range: ScaleRange): { minzoom?: number; maxzoom?: number } {
  const hasLimit = (scale: number | undefined): scale is number =>
    typeof scale === "number" && Number.isFinite(scale) && scale > 0;
  return {
    ...(hasLimit(range.minScale) ? { minzoom: scaleToZoom(range.minScale) } : {}),
    ...(hasLimit(range.maxScale) ? { maxzoom: scaleToZoom(range.maxScale) } : {}),
  };
}
