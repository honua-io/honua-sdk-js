/**
 * Cloud Optimized GeoTIFF: statistics, rendering and map tiles.
 * @packageDocumentation
 */

export {
  computeRasterStats,
  createCogSource,
  registerCogProtocol,
  renderRasterToRgba,
  tileToMercatorBBox,
  validateTiffHeader,
} from "../cog.js";
export type {
  CogColorMapName,
  CogHeaderInfo,
  CogProtocolOptions,
  MapLibreProtocolHost,
  RasterHistogramBin,
  RasterStats,
  RasterStatsOptions,
  RasterValueArray,
  RenderRasterOptions,
} from "../cog.js";
