/**
 * Coordinate conversion with explicit coordinate systems and precision.
 *
 * @module
 */

export {
  type CreateHonuaCoordinateSystemsOptions,
  type HonuaCoordinateConversion,
  type HonuaCoordinateConversionRequest,
  type HonuaCoordinateConversionResult,
  type HonuaCoordinateRefusal,
  type HonuaCoordinateRefusalCode,
  type HonuaCoordinateSystems,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "./conversion.js";
export { type HonuaCoordinateTextFormat, HonuaCoordinateTextError } from "./coordinate-text.js";
export {
  CRS84,
  EPSG_3857,
  EPSG_4326,
  HONUA_BUILT_IN_COORDINATE_SYSTEMS,
  type HonuaCoordinateAxisOrder,
  type HonuaCoordinateBounds,
  type HonuaCoordinatePosition,
  type HonuaCoordinateReferenceSystem,
  type HonuaCoordinateTransform,
} from "./reference-systems.js";
