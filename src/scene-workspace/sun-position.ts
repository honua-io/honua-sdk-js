/**
 * Sun position for a date, time and place, from the NOAA solar position equations (after Meeus,
 * "Astronomical Algorithms"). Accurate to well under a degree between 1901 and 2099; the altitude includes
 * the standard atmospheric refraction approximation, so it is the apparent altitude an observer sees.
 *
 * @module
 */

/** A WGS84 place on the ground. */
export interface SunLocation {
  readonly longitude: number;
  readonly latitude: number;
}

/** Where the sun is, seen from a place on the ground. */
export interface SunPosition {
  /** Degrees clockwise from true north, 0 to 360. */
  readonly azimuthDegrees: number;
  /** Apparent degrees above the horizon; negative below it. */
  readonly altitudeDegrees: number;
  /** True when the sun's apparent altitude is above the horizon (day). */
  readonly aboveHorizon: boolean;
}

const MILLISECONDS_PER_DAY = 86_400_000;
const UNIX_EPOCH_JULIAN_DAY = 2_440_587.5;
const J2000_JULIAN_DAY = 2_451_545;
const DAYS_PER_JULIAN_CENTURY = 36_525;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_DEGREE_OF_LONGITUDE = 4;
const FULL_TURN = 360;
const HALF_TURN = 180;
const RIGHT_ANGLE = 90;

const radians = (degrees: number) => (degrees * Math.PI) / HALF_TURN;
const degrees = (value: number) => (value * HALF_TURN) / Math.PI;
const normalizedDegrees = (value: number) => ((value % FULL_TURN) + FULL_TURN) % FULL_TURN;
const clampedUnit = (value: number) => Math.min(1, Math.max(-1, value));

interface SolarGeometry {
  readonly declination: number;
  readonly equationOfTimeMinutes: number;
}

/** Compute the sun's azimuth and apparent altitude at `date` (an instant) seen from `location`. */
export function computeSunPosition(date: Date, location: SunLocation): SunPosition {
  const time = date.getTime();
  if (!Number.isFinite(time)) throw new RangeError("Sun position needs a valid date.");
  if (!Number.isFinite(location.latitude) || Math.abs(location.latitude) > RIGHT_ANGLE) {
    throw new RangeError("Sun position needs a latitude between -90 and 90.");
  }
  if (!Number.isFinite(location.longitude)) throw new RangeError("Sun position needs a finite longitude.");
  const julianCentury =
    (time / MILLISECONDS_PER_DAY + UNIX_EPOCH_JULIAN_DAY - J2000_JULIAN_DAY) / DAYS_PER_JULIAN_CENTURY;
  const { declination, equationOfTimeMinutes } = solarGeometry(julianCentury);
  const minutesOfDay =
    (((time % MILLISECONDS_PER_DAY) + MILLISECONDS_PER_DAY) % MILLISECONDS_PER_DAY) /
    (MILLISECONDS_PER_DAY / MINUTES_PER_DAY);
  const trueSolarMinutes =
    (((minutesOfDay + equationOfTimeMinutes + MINUTES_PER_DEGREE_OF_LONGITUDE * location.longitude) % MINUTES_PER_DAY) +
      MINUTES_PER_DAY) %
    MINUTES_PER_DAY;
  const hourAngle = trueSolarMinutes / MINUTES_PER_DEGREE_OF_LONGITUDE - HALF_TURN;
  const latitude = radians(location.latitude);
  const zenith = Math.acos(
    clampedUnit(
      Math.sin(latitude) * Math.sin(declination) +
        Math.cos(latitude) * Math.cos(declination) * Math.cos(radians(hourAngle)),
    ),
  );
  const altitudeDegrees = RIGHT_ANGLE - degrees(zenith) + refractionDegrees(RIGHT_ANGLE - degrees(zenith));
  return {
    azimuthDegrees: azimuth(latitude, declination, { zenith, hourAngle }),
    altitudeDegrees,
    aboveHorizon: altitudeDegrees > 0,
  };
}

function solarGeometry(julianCentury: number): SolarGeometry {
  const t = julianCentury;
  const meanLongitude = radians(normalizedDegrees(280.46646 + t * (36000.76983 + t * 0.0003032)));
  const meanAnomaly = radians(357.52911 + t * (35999.05029 - 0.0001537 * t));
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const equationOfCenter =
    Math.sin(meanAnomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * meanAnomaly) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * meanAnomaly) * 0.000289;
  const omega = radians(125.04 - 1934.136 * t);
  const apparentLongitude = radians(degrees(meanLongitude) + equationOfCenter - 0.00569 - 0.00478 * Math.sin(omega));
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = radians(meanObliquity + 0.00256 * Math.cos(omega));
  const y = Math.tan(obliquity / 2) ** 2;
  const equationOfTime =
    y * Math.sin(2 * meanLongitude) -
    2 * eccentricity * Math.sin(meanAnomaly) +
    4 * eccentricity * y * Math.sin(meanAnomaly) * Math.cos(2 * meanLongitude) -
    0.5 * y * y * Math.sin(4 * meanLongitude) -
    1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly);
  return {
    declination: Math.asin(Math.sin(obliquity) * Math.sin(apparentLongitude)),
    equationOfTimeMinutes: MINUTES_PER_DEGREE_OF_LONGITUDE * degrees(equationOfTime),
  };
}

function azimuth(latitude: number, declination: number, { zenith, hourAngle }: { zenith: number; hourAngle: number }) {
  const denominator = Math.cos(latitude) * Math.sin(zenith);
  if (Math.abs(denominator) < Number.EPSILON) return latitude > 0 ? HALF_TURN : 0;
  const fromNorth = degrees(
    Math.acos(clampedUnit((Math.sin(latitude) * Math.cos(zenith) - Math.sin(declination)) / denominator)),
  );
  return hourAngle > 0 ? normalizedDegrees(fromNorth + HALF_TURN) : normalizedDegrees(3 * HALF_TURN - fromNorth);
}

/** The NOAA approximation of atmospheric refraction, in degrees, for a true elevation in degrees. */
function refractionDegrees(elevation: number): number {
  const ARCSECONDS_PER_DEGREE = 3600;
  if (elevation > 85) return 0;
  const tangent = Math.tan(radians(elevation));
  if (elevation > 5) return (58.1 / tangent - 0.07 / tangent ** 3 + 0.000086 / tangent ** 5) / ARCSECONDS_PER_DEGREE;
  if (elevation > -0.575) {
    return (
      (1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)))) /
      ARCSECONDS_PER_DEGREE
    );
  }
  return -20.772 / tangent / ARCSECONDS_PER_DEGREE;
}
