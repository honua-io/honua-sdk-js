/** WGS84 bounds shared by the panels that accept user coordinates. */

export const MAX_LONGITUDE = 180;
export const MAX_LATITUDE = 90;
export const FULL_TURN_DEGREES = 360;

/** True for `[longitude, latitude, ...]` with finite values inside WGS84 bounds. */
export function isWgs84Position(value: unknown): value is readonly [number, number, ...number[]] {
  if (!Array.isArray(value) || value.length < 2) return false;
  const [longitude, latitude] = value;
  return (
    typeof longitude === "number" &&
    typeof latitude === "number" &&
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= MAX_LONGITUDE &&
    Math.abs(latitude) <= MAX_LATITUDE
  );
}
