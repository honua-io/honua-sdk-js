/**
 * `@honua/sdk-js/zarr` - experimental Honua Server Zarr datacube tile handoff
 * and direct chunk reader.
 *
 * Data-plane tile requests target `/api/v1/datacubes` and flow through an
 * existing `HonuaClient` so authentication, cancellation, retry, timeout, and
 * request interceptors remain active. Control-plane store registration
 * (`/api/v1/admin/zarr-stores`) lives on `@honua/sdk-js/admin` via
 * `createAdminZarrStoresClient`; legacy registration methods on
 * `HonuaZarrClient` remain as deprecated delegates.
 * `HonuaZarrClient` does not read object stores. `openDirectZarrStore` is a
 * separate bounded reader for reviewed static HTTP and object-store layouts.
 *
 * @experimental
 * @module
 */

export {
  DEFAULT_RASTER_PROMOTION_PROCESS_ID,
  HonuaRasterBudgetError,
  isHonuaRasterBudgetError,
} from "../raster/budget-error.js";
export type { HonuaRasterBudgetErrorOptions, HonuaRasterPromotionHint } from "../raster/budget-error.js";
export { createZarrClient, HonuaZarrClient } from "./client.js";
export {
  DirectZarrSession,
  ZARR_DIRECT_CAPABILITY,
  ZARR_DIRECT_DEFAULT_LIMITS,
  ZARR_DIRECT_LIMIT_CEILINGS,
  normalizeZarrDirectLimits,
  openDirectZarrStore,
  zarrCogDataType,
} from "./direct-session.js";
export { HonuaZarrError, HonuaZarrServiceError, type HonuaZarrErrorCode } from "./errors.js";
export type * from "./direct-types.js";
export type * from "./types.js";
