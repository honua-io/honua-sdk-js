/**
 * Internal lazy-load boundary for map-package fetching and runtime loading
 * from `<honua-map>` and `HonuaMapLibreRenderer`.
 *
 * Keeping this module exclusively dynamically imported prevents static
 * imports of `src/runtime/load-package.ts` from pulling the full runtime /
 * contract / raster-registry graph into light web-component entrypoints while
 * avoiding `[INEFFECTIVE_DYNAMIC_IMPORT]` bundler warnings.
 *
 * @module
 */

export { loadMapDocument } from "../runtime/load-package.js";
export { fetchMapDocument } from "../runtime/map-package-fetch.js";
