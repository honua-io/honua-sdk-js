/**
 * Geometry-appropriate default MapLibre paint helpers shared by source
 * adapters and React hooks without pulling in feature-service conversion code.
 *
 * @module
 */

/** Coarse geometry classification used to pick MapLibre layer types. */
export type MapLibreGeometryKind = "point" | "line" | "polygon";

/** Geometry-appropriate default paint shared by the source adapters. */
export function defaultPaint(kind: MapLibreGeometryKind): Readonly<Record<string, unknown>> {
  if (kind === "point") {
    return {
      "circle-color": "#16735b",
      "circle-radius": 6,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
    };
  }
  if (kind === "line") return { "line-color": "#16735b", "line-width": 2.5 };
  return { "fill-color": "#37a887", "fill-opacity": 0.55, "fill-outline-color": "#0e5643" };
}

/** Default paint for the dedicated polygon outline layer. */
export function defaultPolygonOutlinePaint(): Readonly<Record<string, unknown>> {
  return { "line-color": "#0e5643", "line-width": 1.5 };
}
