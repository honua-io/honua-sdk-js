/**
 * Coordinate reference systems and the transforms between them that
 * coordinate conversion may use. Nothing is guessed: a system is either
 * listed here or registered by the host, and a conversion runs only along
 * transforms that are listed or registered, never across an unregistered
 * datum change.
 *
 * Positions are `{ x, y }` with `x` the easting or longitude and `y` the
 * northing or latitude, whatever the system's axis order; axis order only
 * decides how text is read and written.
 *
 * @module
 */

/** How a system orders its two axes in text. */
export type HonuaCoordinateAxisOrder = "lon-lat" | "lat-lon" | "east-north" | "north-east";

export interface HonuaCoordinatePosition {
  readonly x: number;
  readonly y: number;
}

export interface HonuaCoordinateBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface HonuaCoordinateReferenceSystem {
  /** Canonical identifier, for example `EPSG:4326`. */
  readonly id: string;
  readonly label: string;
  readonly kind: "geographic" | "projected";
  /** Geodetic datum name; a conversion between two datums needs a registered datum transform. */
  readonly datum: string;
  readonly axisOrder: HonuaCoordinateAxisOrder;
  /** Valid input, in `x`/`y` terms; a position outside is refused, never wrapped. */
  readonly bounds: HonuaCoordinateBounds;
  /** Other identifiers that name exactly this system. */
  readonly aliases?: readonly string[];
}

/** One step between two systems, in `x`/`y` terms. */
export interface HonuaCoordinateTransform {
  readonly from: string;
  readonly to: string;
  /** Human-readable method, shown in diagnostics. */
  readonly method: string;
  /** Worst-case positional error the step adds, in metres; `0` for an exact conversion. */
  readonly accuracyMeters: number;
  /** True when the step moves between datums; a datum change without it is refused. */
  readonly datumShift?: boolean;
  forward(position: HonuaCoordinatePosition): HonuaCoordinatePosition;
  /** The reverse step, when it exists, so one registration serves both directions. */
  inverse?(position: HonuaCoordinatePosition): HonuaCoordinatePosition;
}

const EARTH_RADIUS_METERS = 6378137;
const HALF_WORLD_METERS = Math.PI * EARTH_RADIUS_METERS;
const DEGREES_PER_RADIAN = 180 / Math.PI;
/** Latitude where Web Mercator's northing reaches the half-world extent. */
const WEB_MERCATOR_MAX_LATITUDE = Math.atan(Math.sinh(Math.PI)) * DEGREES_PER_RADIAN;
const WORLD_DEGREES: HonuaCoordinateBounds = { minX: -180, minY: -90, maxX: 180, maxY: 90 };

export const CRS84 = "CRS:84";
export const EPSG_4326 = "EPSG:4326";
export const EPSG_3857 = "EPSG:3857";

/** The systems every conversion knows without registration. */
export const HONUA_BUILT_IN_COORDINATE_SYSTEMS: readonly HonuaCoordinateReferenceSystem[] = Object.freeze([
  {
    id: CRS84,
    label: "WGS 84 longitude, latitude",
    kind: "geographic",
    datum: "WGS84",
    axisOrder: "lon-lat",
    bounds: WORLD_DEGREES,
    aliases: ["OGC:CRS84", "URN:OGC:DEF:CRS:OGC:1.3:CRS84"],
  },
  {
    id: EPSG_4326,
    label: "WGS 84 latitude, longitude",
    kind: "geographic",
    datum: "WGS84",
    axisOrder: "lat-lon",
    bounds: WORLD_DEGREES,
    aliases: ["URN:OGC:DEF:CRS:EPSG::4326"],
  },
  {
    id: EPSG_3857,
    label: "Web Mercator",
    kind: "projected",
    datum: "WGS84",
    axisOrder: "east-north",
    bounds: { minX: -HALF_WORLD_METERS, minY: -HALF_WORLD_METERS, maxX: HALF_WORLD_METERS, maxY: HALF_WORLD_METERS },
    aliases: ["EPSG:900913", "EPSG:3785", "EPSG:102100", "EPSG:102113", "URN:OGC:DEF:CRS:EPSG::3857"],
  },
]);

function webMercatorForward({ x, y }: HonuaCoordinatePosition): HonuaCoordinatePosition {
  if (Math.abs(y) > WEB_MERCATOR_MAX_LATITUDE) {
    throw new RangeError(
      `Latitude ${y} is outside Web Mercator, which stops at ±${WEB_MERCATOR_MAX_LATITUDE.toFixed(8)}°.`,
    );
  }
  const latitude = y / DEGREES_PER_RADIAN;
  return {
    x: (x / 180) * HALF_WORLD_METERS,
    y: EARTH_RADIUS_METERS * Math.log(Math.tan(Math.PI / 4 + latitude / 2)),
  };
}

function webMercatorInverse({ x, y }: HonuaCoordinatePosition): HonuaCoordinatePosition {
  return {
    x: (x / HALF_WORLD_METERS) * 180,
    y: (Math.PI / 2 - 2 * Math.atan(Math.exp(-y / EARTH_RADIUS_METERS))) * DEGREES_PER_RADIAN,
  };
}

const identity = (position: HonuaCoordinatePosition): HonuaCoordinatePosition => position;

/** The exact conversions among the built-in systems, all through `CRS:84`. */
export const HONUA_BUILT_IN_COORDINATE_TRANSFORMS: readonly HonuaCoordinateTransform[] = Object.freeze([
  { from: EPSG_4326, to: CRS84, method: "axis order swap", accuracyMeters: 0, forward: identity, inverse: identity },
  {
    from: CRS84,
    to: EPSG_3857,
    method: "Popular Visualisation Pseudo-Mercator (EPSG method 1024)",
    accuracyMeters: 0,
    forward: webMercatorForward,
    inverse: webMercatorInverse,
  },
]);

/** Canonical form of an identifier: trimmed and upper-cased, as the alias lists are written. */
export function normalizeCoordinateSystemId(id: string): string {
  return id.trim().toUpperCase();
}
