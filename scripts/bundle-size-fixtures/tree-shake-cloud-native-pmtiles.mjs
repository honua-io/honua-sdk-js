/**
 * Tree-shaking regression fixture for `/cloud-native` consumers importing a
 * single cloud-native format surface (`createHonuaPmtilesLifecycle`).
 *
 * Ensures unrelated cloud-native subsystems (COG, Zarr, Raster, GeoParquet,
 * Coverages) and optional peers (geotiff, MapLibre, Cesium) are dropped.
 */
import { createHonuaPmtilesLifecycle } from "../../dist/src/cloud-native/index.js";

export { createHonuaPmtilesLifecycle };
