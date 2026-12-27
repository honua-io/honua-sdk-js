import type { BBox, Geometry, Position } from "geojson";
import { HonuaValidationError } from "../errors.js";
import { filter } from "../filter.js";
import type { FilterExpr, HonuaQuery } from "../types.js";

const EARTH_RADIUS_METERS = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_CIRCLE_SEGMENTS = 32;
const FULL_CIRCLE_RAD = Math.PI * 2;
const MAX_LAT = 90;
const MAX_LON = 180;

function toUtcIso(value: string | Date, label: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new HonuaValidationError(`${label} must be a valid Date or ISO-8601 date string`);
  }
  return date.toISOString();
}

/** Match rows whose date field is strictly before `value` (normalized to UTC ISO-8601). */
export function dateBefore(field: string, value: string | Date): FilterExpr {
  return filter.lt(field, toUtcIso(value, "dateBefore"));
}

/** Match rows whose date field is strictly after `value` (normalized to UTC ISO-8601). */
export function dateAfter(field: string, value: string | Date): FilterExpr {
  return filter.gt(field, toUtcIso(value, "dateAfter"));
}

/** Match rows whose date field lies between `start` and `end`, both inclusive (UTC ISO-8601). */
export function dateDuring(field: string, start: string | Date, end: string | Date): FilterExpr {
  const from = toUtcIso(start, "dateDuring start");
  const to = toUtcIso(end, "dateDuring end");
  if (from > to) throw new HonuaValidationError("dateDuring start must not be after end");
  return filter.between(field, from, to);
}

/** Build a closed GeoJSON polygon approximating a circle around `[lon, lat]` at `radiusMeters`. */
export function circleWithinDistance(
  center: Position,
  radiusMeters: number,
  segments = DEFAULT_CIRCLE_SEGMENTS,
): Geometry {
  const [lon, lat] = center;
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > MAX_LON || Math.abs(lat) > MAX_LAT) {
    throw new HonuaValidationError("center must be a finite [lon, lat] coordinate");
  }
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new HonuaValidationError("radiusMeters must be a positive finite number");
  }
  if (!Number.isInteger(segments) || segments < 3 || segments > 4096) {
    throw new HonuaValidationError("segments must be an integer between 3 and 4096");
  }
  const angular = radiusMeters / EARTH_RADIUS_METERS;
  const latRad = lat * DEG_TO_RAD;
  const lonRad = lon * DEG_TO_RAD;
  const ring: Position[] = [];
  for (let i = 0; i < segments; i += 1) {
    const bearing = (i / segments) * FULL_CIRCLE_RAD;
    const sinLat = Math.max(
      -1,
      Math.min(1, Math.sin(latRad) * Math.cos(angular) + Math.cos(latRad) * Math.sin(angular) * Math.cos(bearing)),
    );
    const destLat = Math.asin(sinLat);
    const destLon =
      lonRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(latRad),
        Math.cos(angular) - Math.sin(latRad) * Math.sin(destLat),
      );
    ring.push([destLon * RAD_TO_DEG, destLat * RAD_TO_DEG]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return { type: "Polygon", coordinates: [ring] };
}

/** Build a `HonuaQuery` matching features intersecting a bounding box. */
export function intersectsBBoxQuery(bbox: BBox, extra: Omit<HonuaQuery, "bbox"> = {}): HonuaQuery {
  return { ...extra, bbox };
}

/** Build a `HonuaQuery` matching features within `radiusMeters` of a `[lon, lat]` point. */
export function withinDistanceQuery(
  center: Position,
  radiusMeters: number,
  extra: Omit<HonuaQuery, "intersects"> = {},
): HonuaQuery {
  return { ...extra, intersects: circleWithinDistance(center, radiusMeters) };
}
