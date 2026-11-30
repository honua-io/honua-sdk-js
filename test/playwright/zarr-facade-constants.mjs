/**
 * The Zarr server facade the packed-consumer lane talks to, shared by the Node
 * routes and the browser lane. Free of Node built-ins so both sides import it.
 *
 * @module
 */

export const ZARR_CREDENTIALS = Object.freeze({ valid: "fixture-zarr-key-5c1d", expired: "fixture-zarr-key-expired" });

export const ZARR_LAYER_ID = 7;

/**
 * Registration ids: the tileable store the layer serves, three the server contract cannot tile, another
 * tenant's store, and a second tileable store on the same layer that the server does not serve.
 */
export const ZARR_REGISTRATIONS = Object.freeze({
  ready: 41,
  blosc: 42,
  bigEndian: 43,
  sharded: 44,
  otherTenant: 45,
  shadowed: 46,
});

export const ZARR_TILE = Object.freeze({
  tileMatrixSetId: "WorldCRS84Quad",
  z: 2,
  x: 1,
  y: 1,
  storageExtent: Object.freeze([-180, -90, 180, 90]),
  tileMatrixSrid: 4326,
});

/** The zoom at which the facade answers with a tile larger than the lane's byte ceiling. */
export const ZARR_OVERSIZED_ZOOM = 9;
export const ZARR_TILE_CEILING_BYTES = 4_096;
