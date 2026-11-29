import type { HonuaExtent } from "./types.js";

/** `[xmin, ymin, xmax, ymax]`. */
export type HonuaBbox = readonly [number, number, number, number];

export function extentFromBbox(bbox: HonuaBbox): HonuaExtent {
  return { xmin: bbox[0], ymin: bbox[1], xmax: bbox[2], ymax: bbox[3] };
}

export function bboxFromExtent(extent: HonuaExtent): HonuaBbox {
  return [extent.xmin, extent.ymin, extent.xmax, extent.ymax];
}
