/**
 * Sun and shadow study on a MapLibre scene. MapLibre's style light only shades extrusion faces; the renderer
 * casts no shadows. The study therefore points the light at the computed sun and draws ground shadows as a
 * fill layer of projected footprint polygons ({@link buildingShadows}). Below the horizon it dims the light,
 * draws a night tint over the map and no shadows.
 *
 * @module
 */

import { type SunLocation, type SunPosition, computeSunPosition } from "./sun-position.js";
import { type BuildingShadowOptions, type ShadowBuildingCollection, buildingShadows } from "./sun-shadows.js";

/** `"shadows"` draws ground shadows; `"light-only"` only moves the light, for slower devices. */
export type SunStudyQuality = "shadows" | "light-only";

export interface MapLibreSunLight {
  readonly anchor: "map";
  /** `[radial, azimuth degrees clockwise from north, polar degrees from straight overhead]`. */
  readonly position: [number, number, number];
  readonly color: string;
  readonly intensity: number;
}

/** The parts of a MapLibre map the study uses. */
export interface MapLibreSunStudyTarget {
  setLight(light: MapLibreSunLight): unknown;
  getSource(id: string): unknown;
  addSource(id: string, source: { type: "geojson"; data: unknown }): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  removeSource(id: string): unknown;
}

export interface SunStudyOptions extends BuildingShadowOptions {
  /** The instant to study. */
  readonly date: Date;
  /** Where the scene is; the sun position is computed for this place. */
  readonly location: SunLocation;
  /** Buildings with heights; without them only the light moves. */
  readonly buildings?: ShadowBuildingCollection;
  /** @default "shadows" */
  readonly quality?: SunStudyQuality;
  /** Draw shadows below this layer, normally the building extrusion layer. */
  readonly beforeLayerId?: string;
  /** Prefix of the source and layer ids the study adds. @default "honua-sun-study" */
  readonly idPrefix?: string;
}

export interface SunStudyResult {
  readonly sun: SunPosition;
  readonly phase: "day" | "night";
  /** Shadow polygons drawn; zero at night, with `"light-only"` quality, or without buildings. */
  readonly shadowCount: number;
}

const LIGHT_RADIAL = 1.5;
const RIGHT_ANGLE = 90;
const DAY_LIGHT = { color: "#ffffff", intensity: 0.5 };
const LOW_SUN_LIGHT = { color: "#ffd2a1", intensity: 0.45 };
const LOW_SUN_ALTITUDE_DEGREES = 10;
const NIGHT_LIGHT = { color: "#3b4a7a", intensity: 0.15 };
const SHADOW_PAINT = { "fill-color": "#1f2933", "fill-opacity": 0.35 };
const NIGHT_PAINT = { "fill-color": "#0b1630", "fill-opacity": 0.45 };
const WHOLE_WORLD = {
  type: "Feature",
  properties: {},
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-180, -85],
        [180, -85],
        [180, 85],
        [-180, 85],
        [-180, -85],
      ],
    ],
  },
};

/** Point the scene light at the sun for `options.date` and draw building shadows, or night, on the ground. */
export function applyMapLibreSunStudy(target: MapLibreSunStudyTarget, options: SunStudyOptions): SunStudyResult {
  const sun = computeSunPosition(options.date, options.location);
  const prefix = options.idPrefix ?? "honua-sun-study";
  target.setLight(sunLight(sun));
  const night = sun.aboveHorizon ? undefined : { type: "FeatureCollection", features: [WHOLE_WORLD] };
  showFill(target, { id: `${prefix}-night`, data: night, paint: NIGHT_PAINT });
  const shadows =
    options.buildings && options.quality !== "light-only"
      ? buildingShadows(options.buildings, sun, options)
      : undefined;
  const shadowData = shadows && shadows.features.length > 0 ? shadows : undefined;
  showFill(target, {
    id: `${prefix}-shadows`,
    data: shadowData,
    paint: SHADOW_PAINT,
    ...(options.beforeLayerId ? { beforeId: options.beforeLayerId } : {}),
  });
  return { sun, phase: sun.aboveHorizon ? "day" : "night", shadowCount: shadowData?.features.length ?? 0 };
}

/** Remove everything {@link applyMapLibreSunStudy} added. The light is left where the study put it. */
export function clearMapLibreSunStudy(target: MapLibreSunStudyTarget, idPrefix = "honua-sun-study"): void {
  for (const id of [`${idPrefix}-night`, `${idPrefix}-shadows`]) removeFill(target, id);
}

/** The MapLibre light for a sun position: azimuth as given, polar angle measured from overhead. */
export function sunLight(sun: SunPosition): MapLibreSunLight {
  const polar = Math.min(RIGHT_ANGLE, Math.max(0, RIGHT_ANGLE - sun.altitudeDegrees));
  const tone = !sun.aboveHorizon
    ? NIGHT_LIGHT
    : sun.altitudeDegrees < LOW_SUN_ALTITUDE_DEGREES
      ? LOW_SUN_LIGHT
      : DAY_LIGHT;
  return { anchor: "map", position: [LIGHT_RADIAL, sun.azimuthDegrees, polar], ...tone };
}

interface FillOverlay {
  readonly id: string;
  readonly data: unknown;
  readonly paint: Readonly<Record<string, unknown>>;
  readonly beforeId?: string;
}

function showFill(target: MapLibreSunStudyTarget, { id, data, paint, beforeId }: FillOverlay): void {
  if (data === undefined) {
    removeFill(target, id);
    return;
  }
  const source = target.getSource(id) as { setData?: (data: unknown) => unknown } | undefined;
  if (source?.setData) source.setData(data);
  else target.addSource(id, { type: "geojson", data });
  if (!target.getLayer(id)) target.addLayer({ id, type: "fill", source: id, paint }, beforeId);
}

function removeFill(target: MapLibreSunStudyTarget, id: string): void {
  if (target.getLayer(id)) target.removeLayer(id);
  if (target.getSource(id)) target.removeSource(id);
}
