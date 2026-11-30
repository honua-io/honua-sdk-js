import { type HonuaAdminZarrStoresClient, createAdminZarrStoresClient } from "../admin/zarr-stores.js";
import { HonuaHttpError } from "../core/errors.js";
import { HonuaRasterBudgetError, parseRasterBudgetErrorFromHttpError } from "../raster/budget-error.js";
import { HonuaZarrError } from "./errors.js";
import {
  DEFAULT_ZARR_TILE_BYTES,
  V3_DATA_TYPE_BY_SERVER_DESCRIPTOR,
  boundedZarrFetch,
  nonNegativeInteger,
  positiveByteLimit,
  requiredText,
  translateZarrError,
  versionedZarrPath,
} from "./http.js";
import type {
  RegisterZarrStoreRequest,
  ZarrClientOptions,
  ZarrHonuaClient,
  ZarrMaturityAssessment,
  ZarrMaturityFailure,
  ZarrReadinessOptions,
  ZarrRegisteredTileRequest,
  ZarrStoreRegistration,
  ZarrTileRequest,
  ZarrTileResult,
  ZarrVariableMetadata,
} from "./types.js";

const SUPPORTED_V3_DATA_TYPES = new Set(V3_DATA_TYPE_BY_SERVER_DESCRIPTOR.values());

/** SRIDs of the registered tile matrix sets whose CRS is fixed by their identifier. */
const TILE_MATRIX_SET_SRIDS: ReadonlyMap<string, number> = new Map([
  ["WebMercatorQuad", 3857],
  ["WorldCRS84Quad", 4326],
  ["WorldMercatorWGS84Quad", 3395],
]);

/** Experimental data-plane client for Honua Server's versioned Zarr datacube tile contract. */
export class HonuaZarrClient {
  private readonly adminStores: HonuaAdminZarrStoresClient;
  private readonly datacubeBasePath: string;
  private readonly maxTileResponseBytes: number;

  public constructor(
    private readonly client: ZarrHonuaClient,
    options: ZarrClientOptions = {},
  ) {
    this.adminStores = createAdminZarrStoresClient(client, {
      adminBasePath: options.adminBasePath,
      maxMetadataResponseBytes: options.maxMetadataResponseBytes,
    });
    this.datacubeBasePath = versionedZarrPath(options.datacubeBasePath ?? "/api/v1/datacubes", "datacubeBasePath");
    this.maxTileResponseBytes = positiveByteLimit(options.maxTileResponseBytes ?? DEFAULT_ZARR_TILE_BYTES);
  }

  /** @deprecated Use `createAdminZarrStoresClient(...).register()` from `@honua/sdk-js/admin`. */
  public register(request: RegisterZarrStoreRequest, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    return this.adminStores.register(request, signal);
  }

  /** @deprecated Use `createAdminZarrStoresClient(...).list()` from `@honua/sdk-js/admin`. */
  public list(layerId: number, signal?: AbortSignal): Promise<readonly ZarrStoreRegistration[]> {
    return this.adminStores.list(layerId, signal);
  }

  /** @deprecated Use `createAdminZarrStoresClient(...).get()` from `@honua/sdk-js/admin`. */
  public get(id: number, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    return this.adminStores.get(id, signal);
  }

  /** @deprecated Use `createAdminZarrStoresClient(...).refresh()` from `@honua/sdk-js/admin`. */
  public refresh(id: number, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    return this.adminStores.refresh(id, signal);
  }

  /** @deprecated Use `createAdminZarrStoresClient(...).unregister()` from `@honua/sdk-js/admin`. */
  public unregister(id: number, signal?: AbortSignal): Promise<void> {
    return this.adminStores.unregister(id, signal);
  }

  /**
   * Reports whether scanned metadata can be handed to Honua Server's bounded tile operation.
   * It does not claim that this SDK can decode chunks directly from object storage.
   */
  public assess(registration: ZarrStoreRegistration, options: ZarrReadinessOptions): ZarrMaturityAssessment {
    const failures = collectReadinessFailures(registration, options);
    return Object.freeze({
      maturity: "experimental" as const,
      metadata: failures.some((failure) => failure.code === "metadata-pending") ? "pending" : "ready",
      serverTileHandoff: failures.length === 0 ? "ready" : "unavailable",
      directObjectStoreRead: "unavailable" as const,
      failures: Object.freeze(failures),
    });
  }

  /** Fail with a stable code when scanned metadata is not ready for the server tile operation. */
  public assertTileReady(registration: ZarrStoreRegistration, options: ZarrReadinessOptions): void {
    const failure = this.assess(registration, options).failures[0];
    if (failure) {
      throw new HonuaZarrError(failure.code, failure.message, {
        ...(failure.variable ? { variable: failure.variable } : {}),
      });
    }
  }

  /** Fetch one bounded PNG tile through the server; direct chunk reads are not performed. */
  public async tile(request: ZarrTileRequest): Promise<ZarrTileResult> {
    const path = this.tilePath(request);
    const maxBytes = positiveByteLimit(request.maxResponseBytes ?? this.maxTileResponseBytes);
    try {
      const response = await boundedZarrFetch(this.client, {
        method: "GET",
        path,
        accept: "image/png",
        maxResponseBytes: maxBytes,
        signal: request.signal,
      });
      return await toTileResult(response, resolveUrl(this.client.serverBaseUrl, path));
    } catch (error) {
      throw translateZarrTileError(error);
    }
  }

  /**
   * Fetch one tile for a scanned registration. Readiness is assessed first, so an unsupported codec,
   * dtype, layout, version or spatial reference fails with its stable code before any tile request.
   * The server tiles the first scanned store on a layer, so the layer's registrations are read next:
   * when that store is not this registration, or its current metadata is not ready, the call
   * refuses instead of returning another store's pixels.
   */
  public async tileForRegistration(
    registration: ZarrStoreRegistration,
    request: ZarrRegisteredTileRequest,
  ): Promise<ZarrTileResult> {
    const { storageExtent, tileMatrixSrid, ...tileRequest } = request;
    assertKnownTileMatrixSrid(request.tileMatrixSetId, tileMatrixSrid);
    const readiness = {
      storageExtent,
      tileMatrixSrid,
      ...(request.variable !== undefined ? { variable: request.variable } : {}),
    };
    this.assertTileReady(registration, readiness);
    const served = (await this.adminStores.list(registration.layerId, request.signal)).find(isScanned);
    if (served?.id !== registration.id) {
      throw new HonuaZarrError(
        "registration-not-served",
        `Layer ${registration.layerId} tiles registration ${String(served?.id ?? "none")}, not ${registration.id}.`,
        { layerId: registration.layerId, registrationId: registration.id, servedRegistrationId: served?.id ?? null },
      );
    }
    this.assertTileReady(served, readiness);
    return this.tile({ ...tileRequest, layerId: registration.layerId });
  }

  /** Build the same bounded server tile handoff URL without issuing a request. */
  public tileUrl(request: Omit<ZarrTileRequest, "maxResponseBytes" | "signal">): string {
    return resolveUrl(this.client.serverBaseUrl, this.tilePath(request));
  }

  private tilePath(request: Omit<ZarrTileRequest, "maxResponseBytes" | "signal">): string {
    const layerId = nonNegativeInteger(request.layerId, "layerId");
    const matrix = requiredText(request.tileMatrixSetId, "tileMatrixSetId");
    const z = nonNegativeInteger(request.z, "z");
    const x = nonNegativeInteger(request.x, "x");
    const y = nonNegativeInteger(request.y, "y");
    const params = new URLSearchParams();
    append(params, "variable", request.variable);
    append(params, "datetime", request.datetime);
    if (request.elevation !== undefined)
      params.set("elevation", String(nonNegativeInteger(request.elevation, "elevation")));
    const query = params.size === 0 ? "" : `?${params.toString()}`;
    return `${this.datacubeBasePath}/${layerId}/tiles/${encodeURIComponent(matrix)}/${z}/${x}/${y}${query}`;
  }
}

export function createZarrClient(client: ZarrHonuaClient, options: ZarrClientOptions = {}): HonuaZarrClient {
  return new HonuaZarrClient(client, options);
}

async function toTileResult(response: Response, requestUrl: string): Promise<ZarrTileResult> {
  if (response.status === 204) {
    return { bytes: new Uint8Array(), contentType: null, status: 204, requestUrl };
  }
  if (response.status !== 200) {
    throw new HonuaZarrError("invalid-response", "Zarr tile endpoint returned an unexpected success status.", {
      status: response.status,
    });
  }
  const contentType = response.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "image/png") {
    throw new HonuaZarrError("invalid-response", "Zarr tile endpoint did not return image/png.", {
      contentType: contentType ?? null,
    });
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: "image/png",
    status: 200,
    requestUrl,
  };
}

function collectReadinessFailures(
  registration: ZarrStoreRegistration,
  options: ZarrReadinessOptions,
): ZarrMaturityFailure[] {
  const failures: ZarrMaturityFailure[] = [];
  if (registration.variables === null || registration.zarrFormat === null) {
    failures.push({ code: "metadata-pending", message: "Refresh the registration before requesting a tile." });
    return failures;
  }
  if (registration.zarrFormat !== 2 && registration.zarrFormat !== 3) {
    failures.push({
      code: "unsupported-version",
      message: `Zarr v${String(registration.zarrFormat)} is outside the versioned server contract.`,
    });
  }
  const sridFailure = spatialReferenceFailure(registration, options);
  if (sridFailure) failures.push(sridFailure);
  if (!isUsableSpatialExtent(options?.storageExtent)) {
    failures.push({
      code: "missing-spatial-extent",
      message: "Tile readiness requires a finite, non-degenerate storage extent from advertised or scanned metadata.",
    });
  }
  const variable = selectTileVariable(registration, options?.variable);
  if (!variable) {
    failures.push({
      code: "no-tileable-variable",
      message:
        options?.variable === undefined
          ? "The completed Zarr metadata scan did not discover a primary variable for the tile operation."
          : `The completed Zarr metadata scan did not discover variable "${options.variable}" for the tile operation.`,
    });
  } else {
    failures.push(...variableReadinessFailures(variable, registration.zarrFormat));
  }
  return failures;
}

function spatialReferenceFailure(
  registration: ZarrStoreRegistration,
  options: ZarrReadinessOptions,
): ZarrMaturityFailure | undefined {
  if (registration.srid === null || registration.srid <= 0) {
    return {
      code: "missing-spatial-reference",
      message: "Tile rendering requires a positive storage SRID that can match the requested tile matrix set.",
    };
  }
  if (!Number.isSafeInteger(options?.tileMatrixSrid) || options.tileMatrixSrid <= 0) {
    return {
      code: "missing-spatial-reference",
      message: "Tile readiness requires the positive SRID of the requested tile matrix set.",
    };
  }
  if (registration.srid !== options.tileMatrixSrid) {
    return {
      code: "spatial-reference-mismatch",
      message: `Coverage EPSG:${registration.srid} cannot be handed to tile matrix EPSG:${options.tileMatrixSrid} without reprojection.`,
    };
  }
  return undefined;
}

function variableReadinessFailures(variable: ZarrVariableMetadata, zarrFormat: number): ZarrMaturityFailure[] {
  const failures: ZarrMaturityFailure[] = [];
  if (!hasTileableSpatialAxes(variable)) {
    failures.push({
      code: "no-tileable-variable",
      variable: variable.name,
      message: `Variable "${variable.name}" does not expose non-empty dimensions with X and Y axes for tile rendering.`,
    });
  }
  const codec = variable.compressor?.toLowerCase() ?? null;
  if (!isTileCodec(codec, zarrFormat)) {
    failures.push({
      code: "unsupported-codec",
      variable: variable.name,
      message: `Variable "${variable.name}" uses unsupported codec "${variable.compressor}" for Zarr v${zarrFormat}; the server contract permits uncompressed or version-specific gzip/zlib chunks.`,
    });
  }
  if (!isTileDtype(variable.dataType, zarrFormat)) {
    failures.push({
      code: "unsupported-dtype",
      variable: variable.name,
      message: `Variable "${variable.name}" uses unsupported dtype "${variable.dataType}"; use a little-endian numeric or boolean dtype.`,
    });
  }
  if (!hasConsistentDimensions(variable)) {
    failures.push({
      code: "ambiguous-dimensions",
      variable: variable.name,
      message: `Variable "${variable.name}" does not expose one named dimension and chunk extent per shape axis.`,
    });
  }
  return failures;
}

function hasTileableSpatialAxes(variable: ZarrVariableMetadata): boolean {
  const spatialAxes = variable.dimensionNames.map((name) => name.toLowerCase());
  const xIndex = spatialAxes.findIndex((name) => name === "x" || name === "lon" || name === "longitude");
  const yIndex = spatialAxes.findIndex((name) => name === "y" || name === "lat" || name === "latitude");
  return (
    xIndex >= 0 &&
    yIndex >= 0 &&
    xIndex < variable.shape.length &&
    yIndex < variable.shape.length &&
    !variable.shape.some((extent) => extent === 0)
  );
}

function hasConsistentDimensions(variable: ZarrVariableMetadata): boolean {
  return (
    variable.shape.length > 0 &&
    variable.shape.length === variable.chunks.length &&
    variable.dimensionNames.length === variable.shape.length
  );
}

function assertKnownTileMatrixSrid(tileMatrixSetId: string, tileMatrixSrid: number): void {
  const known = TILE_MATRIX_SET_SRIDS.get(tileMatrixSetId);
  if (known !== undefined && known !== tileMatrixSrid) {
    throw new HonuaZarrError(
      "spatial-reference-mismatch",
      `Tile matrix set ${tileMatrixSetId} is EPSG:${known}, not EPSG:${tileMatrixSrid}.`,
      { tileMatrixSetId, tileMatrixSrid, expectedSrid: known },
    );
  }
}

function isScanned(registration: ZarrStoreRegistration): boolean {
  return registration.zarrFormat !== null && registration.variables !== null;
}

function selectTileVariable(
  registration: ZarrStoreRegistration,
  variableName: string | undefined,
): ZarrVariableMetadata | undefined {
  const variables = registration.variables ?? [];
  const selected = variableName ?? registration.primaryVariable ?? variables[0]?.name;
  return selected === undefined ? undefined : variables.find((variable) => variable.name === selected);
}

function isTileDtype(dataType: string, zarrFormat: number): boolean {
  if (zarrFormat === 3) return SUPPORTED_V3_DATA_TYPES.has(dataType);
  if (zarrFormat !== 2) return false;
  const match = /^([<|=])([fiub])(1|2|4|8)$/.exec(dataType);
  if (!match) return false;
  const [, byteOrder, kind, width] = match;
  if (byteOrder === "|" && width !== "1") return false;
  if (kind === "f") return width === "4" || width === "8";
  if (kind === "b") return width === "1";
  return true;
}

function isTileCodec(codec: string | null, zarrFormat: number): boolean {
  if (codec === null) return zarrFormat === 2 || zarrFormat === 3;
  return zarrFormat === 2 ? codec === "zlib" : zarrFormat === 3 && codec === "gzip";
}

function isUsableSpatialExtent(value: unknown): value is readonly [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4 || value.some((coordinate) => !Number.isFinite(coordinate))) {
    return false;
  }
  const [minX, minY, maxX, maxY] = value as [number, number, number, number];
  return maxX > minX && maxY > minY;
}

function translateZarrTileError(error: unknown): unknown {
  if (error instanceof HonuaRasterBudgetError) return error;
  if (error instanceof HonuaHttpError) {
    const budgetError = parseRasterBudgetErrorFromHttpError(error, "zarr");
    if (budgetError) return budgetError;
  }
  return translateZarrError(error);
}

function resolveUrl(baseUrl: string, path: string): string {
  return `${baseUrl}${path}`;
}

function append(params: URLSearchParams, key: string, value: string | undefined): void {
  if (value !== undefined) params.set(key, requiredText(value, key));
}
