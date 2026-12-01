/**
 * The packed SDK's Zarr server facade client in a browser, against the
 * loopback facade: one bounded tile for a scanned store, and fail-closed
 * outcomes for unsupported layouts, an expired key, another tenant's store,
 * a store the layer does not serve and an oversized tile.
 *
 * @module
 */

import { registerLane } from "./cesium-scene-evidence-page.mjs";
import {
  ZARR_CREDENTIALS,
  ZARR_OVERSIZED_ZOOM,
  ZARR_REGISTRATIONS,
  ZARR_TILE,
  ZARR_TILE_CEILING_BYTES,
} from "./zarr-facade-constants.mjs";

async function outcome(action) {
  try {
    const result = await action();
    return { resolved: true, status: result.status, byteLength: result.bytes.byteLength, contentType: result.contentType };
  } catch (error) {
    return { resolved: false, name: error?.name, code: error?.reason ?? error?.code, statusCode: error?.statusCode, detail: error?.detail };
  }
}

async function runZarrFacade() {
  const [zarr, sdk] = await Promise.all([import("/sdk/dist/src/zarr/index.js"), import("/sdk/dist/src/index.js")]);
  const facade = (apiKey) => zarr.createZarrClient(new sdk.HonuaClient({ baseUrl: location.origin, apiKey }));
  const signedIn = facade(ZARR_CREDENTIALS.valid);
  const ready = await signedIn.get(ZARR_REGISTRATIONS.ready);
  const unsupported = {};
  for (const name of ["blosc", "bigEndian", "sharded"]) {
    const registration = await signedIn.get(ZARR_REGISTRATIONS[name]);
    unsupported[name] = await outcome(() => signedIn.tileForRegistration(registration, ZARR_TILE));
  }
  return {
    tile: await outcome(() => signedIn.tileForRegistration(ready, ZARR_TILE)),
    unsupported,
    expired: await outcome(() => facade(ZARR_CREDENTIALS.expired).tileForRegistration(ready, ZARR_TILE)),
    otherTenant: await outcome(() => signedIn.get(ZARR_REGISTRATIONS.otherTenant)),
    shadowed: await outcome(async () => signedIn.tileForRegistration(await signedIn.get(ZARR_REGISTRATIONS.shadowed), ZARR_TILE)),
    oversized: await outcome(() =>
      signedIn.tileForRegistration(ready, { ...ZARR_TILE, z: ZARR_OVERSIZED_ZOOM, maxResponseBytes: ZARR_TILE_CEILING_BYTES }),
    ),
  };
}

registerLane("zarrFacade", { run: runZarrFacade });
