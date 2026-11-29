/**
 * A Honua Zarr server facade on loopback: registration reads, the layer's
 * registration list (in the order the server picks the tiled store) and bounded PNG
 * tiles behind an API key, with an expired key, another tenant's registration
 * and an oversized tile. Every request is recorded for the spec.
 *
 * @module
 */

import {
  ZARR_CREDENTIALS,
  ZARR_LAYER_ID,
  ZARR_OVERSIZED_ZOOM,
  ZARR_REGISTRATIONS,
  ZARR_TILE_CEILING_BYTES,
} from "./zarr-facade-constants.mjs";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const REGISTRATION_PATH = /^\/api\/v1\/admin\/zarr-stores\/(\d+)$/;
const TILE_PREFIX = `/api/v1/datacubes/${ZARR_LAYER_ID}/tiles/`;

function variable(change = {}) {
  return {
    name: "temperature",
    shape: [12, 256, 256],
    chunks: [1, 64, 64],
    dataType: "<f4",
    compressor: "gzip",
    dimensionNames: ["time", "y", "x"],
    ...change,
  };
}

function registration(id, change = {}, zarrFormat = 3) {
  return {
    id,
    layerId: ZARR_LAYER_ID,
    name: `store-${id}`,
    description: null,
    provider: "AwsS3",
    bucket: "coverage-data",
    rootPath: `stores/${id}.zarr`,
    zarrFormat,
    srid: 4326,
    variableCount: 1,
    primaryVariable: "temperature",
    variables: [variable(change)],
    metadataScannedAt: "2026-11-01T00:00:00Z",
    createdAt: "2026-10-31T00:00:00Z",
  };
}

const REGISTRATIONS = new Map([
  [ZARR_REGISTRATIONS.ready, registration(ZARR_REGISTRATIONS.ready)],
  [ZARR_REGISTRATIONS.blosc, registration(ZARR_REGISTRATIONS.blosc, { compressor: "blosc" })],
  [ZARR_REGISTRATIONS.bigEndian, registration(ZARR_REGISTRATIONS.bigEndian, { dataType: ">f4", compressor: null }, 2)],
  [ZARR_REGISTRATIONS.sharded, registration(ZARR_REGISTRATIONS.sharded, { compressor: "sharding_indexed" })],
  [ZARR_REGISTRATIONS.shadowed, registration(ZARR_REGISTRATIONS.shadowed)],
]);

const LIST_PATH = "/api/v1/admin/zarr-stores";

function problem(exchange, status, title) {
  exchange.send(status, Buffer.from(JSON.stringify({ status, title })), "application/problem+json");
}

function tileBytes(pathname) {
  const zoom = Number(pathname.slice(TILE_PREFIX.length).split("/")[1]);
  const size = zoom === ZARR_OVERSIZED_ZOOM ? ZARR_TILE_CEILING_BYTES * 16 : 64;
  return Buffer.concat([PNG_SIGNATURE, Buffer.alloc(size - PNG_SIGNATURE.length)]);
}

function answer(exchange) {
  const { pathname } = exchange.url;
  if (pathname === LIST_PATH) return exchange.sendJson(200, [...REGISTRATIONS.values()]);
  const match = REGISTRATION_PATH.exec(pathname);
  if (match && Number(match[1]) === ZARR_REGISTRATIONS.otherTenant) return problem(exchange, 403, "Registration belongs to another tenant");
  if (match) {
    const found = REGISTRATIONS.get(Number(match[1]));
    return found ? exchange.sendJson(200, found) : problem(exchange, 404, "Not found");
  }
  return exchange.send(200, tileBytes(pathname), "image/png");
}

export function createZarrFacadeRoutes() {
  const calls = [];
  return {
    calls,
    handle(exchange) {
      const { pathname } = exchange.url;
      if (pathname !== LIST_PATH && !REGISTRATION_PATH.test(pathname) && !pathname.startsWith(TILE_PREFIX)) return false;
      const key = exchange.request.headers["x-api-key"];
      calls.push({ method: exchange.request.method, pathname, key });
      if (key === ZARR_CREDENTIALS.expired) problem(exchange, 401, "Credential expired");
      else if (key !== ZARR_CREDENTIALS.valid) problem(exchange, 401, "Credential required");
      else answer(exchange);
      return true;
    },
  };
}
