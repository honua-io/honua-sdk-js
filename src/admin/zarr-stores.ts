import type { AdminOperationRequest, AdminOperationResult } from "../control-plane/admin-client.js";
import { HonuaZarrError, HonuaZarrServiceError } from "../zarr/errors.js";
import {
  DEFAULT_ZARR_METADATA_BYTES,
  boundedZarrFetch,
  invalidResponse,
  nonNegativeInteger,
  normalizeZarrRegistration,
  positiveByteLimit,
  positiveInteger,
  translateZarrError,
  validateZarrRegistrationRequest,
  versionedZarrPath,
} from "../zarr/http.js";
import type { RegisterZarrStoreRequest, ZarrHonuaClient, ZarrStoreRegistration } from "../zarr/types.js";

type ZarrStoreAdminOperationId =
  | "registerZarrStore"
  | "listZarrStores"
  | "getZarrStore"
  | "refreshZarrStore"
  | "unregisterZarrStore";

/** Structural subset of `HonuaAdminClient` used for Zarr store registration calls. */
export interface AdminZarrOperationCaller {
  call<Id extends ZarrStoreAdminOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>>;
}

/** Client accepted by {@link createAdminZarrStoresClient}: `HonuaAdminClient` or `HonuaClient`. */
export type AdminZarrStoresClientTarget = AdminZarrOperationCaller | ZarrHonuaClient;

/** Options for {@link HonuaAdminZarrStoresClient}. */
export interface AdminZarrStoresClientOptions {
  /** Versioned admin base path when backed by a `HonuaClient`. Defaults to `/api/v1/admin/zarr-stores`. */
  readonly adminBasePath?: string;
  /** Registration/metadata response ceiling in bytes when backed by a `HonuaClient`. Defaults to 2 MiB. */
  readonly maxMetadataResponseBytes?: number;
}

/** Control-plane client for `/api/v1/admin/zarr-stores` registration and metadata scanning. */
export class HonuaAdminZarrStoresClient {
  private readonly adminBasePath: string;
  private readonly maxMetadataResponseBytes: number;

  public constructor(
    private readonly target: AdminZarrStoresClientTarget,
    options: AdminZarrStoresClientOptions = {},
  ) {
    this.adminBasePath = versionedZarrPath(options.adminBasePath ?? "/api/v1/admin/zarr-stores", "adminBasePath");
    this.maxMetadataResponseBytes = positiveByteLimit(options.maxMetadataResponseBytes ?? DEFAULT_ZARR_METADATA_BYTES);
  }

  public async register(request: RegisterZarrStoreRequest, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    validateZarrRegistrationRequest(request);
    if (isAdminOperationCaller(this.target)) {
      const result = await this.invokeAdmin("registerZarrStore", { body: request, signal });
      return normalizeZarrRegistration(result.data);
    }
    return this.registrationJson(this.target, { method: "POST", path: this.adminBasePath, body: request, signal });
  }

  public async list(layerId: number, signal?: AbortSignal): Promise<readonly ZarrStoreRegistration[]> {
    const id = nonNegativeInteger(layerId, "layerId");
    const value = isAdminOperationCaller(this.target)
      ? (await this.invokeAdmin("listZarrStores", { query: { layerId: id }, signal })).data
      : await this.json(this.target, { method: "GET", path: `${this.adminBasePath}?layerId=${id}`, signal });
    if (!Array.isArray(value)) invalidResponse("Zarr list response must be an array.");
    return Object.freeze(value.map((entry) => normalizeZarrRegistration(entry)));
  }

  public async get(id: number, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    const storeId = positiveInteger(id, "id");
    if (isAdminOperationCaller(this.target)) {
      const result = await this.invokeAdmin("getZarrStore", { path: { id: storeId }, signal });
      return normalizeZarrRegistration(result.data);
    }
    return this.registrationJson(this.target, { method: "GET", path: `${this.adminBasePath}/${storeId}`, signal });
  }

  public async refresh(id: number, signal?: AbortSignal): Promise<ZarrStoreRegistration> {
    const storeId = positiveInteger(id, "id");
    if (isAdminOperationCaller(this.target)) {
      const result = await this.invokeAdmin("refreshZarrStore", { path: { id: storeId }, signal });
      return normalizeZarrRegistration(result.data);
    }
    return this.registrationJson(this.target, {
      method: "POST",
      path: `${this.adminBasePath}/${storeId}/refresh`,
      signal,
    });
  }

  public async unregister(id: number, signal?: AbortSignal): Promise<void> {
    const storeId = positiveInteger(id, "id");
    if (isAdminOperationCaller(this.target)) {
      await this.invokeAdmin("unregisterZarrStore", { path: { id: storeId }, signal });
      return;
    }
    try {
      await boundedZarrFetch(this.target, {
        method: "DELETE",
        path: `${this.adminBasePath}/${storeId}`,
        accept: "application/json",
        maxResponseBytes: this.maxMetadataResponseBytes,
        signal,
      });
    } catch (error) {
      throw translateZarrError(error);
    }
  }

  private async invokeAdmin<Id extends ZarrStoreAdminOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>> {
    try {
      return await (this.target as AdminZarrOperationCaller).call(operationId, request);
    } catch (error) {
      throw translateAdminZarrError(error);
    }
  }

  private async registrationJson(
    client: ZarrHonuaClient,
    request: ZarrAdminJsonRequest,
  ): Promise<ZarrStoreRegistration> {
    return normalizeZarrRegistration(await this.json(client, request));
  }

  private async json(client: ZarrHonuaClient, request: ZarrAdminJsonRequest): Promise<unknown> {
    try {
      const response = await boundedZarrFetch(client, {
        method: request.method,
        path: request.path,
        body: request.body,
        accept: "application/json",
        maxResponseBytes: this.maxMetadataResponseBytes,
        signal: request.signal,
      });
      return parseZarrJsonPayload(response, request.path);
    } catch (error) {
      throw translateZarrError(error);
    }
  }
}

interface ZarrAdminJsonRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: RegisterZarrStoreRequest;
  readonly signal?: AbortSignal;
}

export function createAdminZarrStoresClient(
  target: AdminZarrStoresClientTarget,
  options: AdminZarrStoresClientOptions = {},
): HonuaAdminZarrStoresClient {
  return new HonuaAdminZarrStoresClient(target, options);
}

function isAdminOperationCaller(target: AdminZarrStoresClientTarget): target is AdminZarrOperationCaller {
  return "call" in target && typeof target.call === "function";
}

function translateAdminZarrError(error: unknown): unknown {
  if (
    error instanceof Error &&
    error.name === "HonuaAdminApiError" &&
    "statusCode" in error &&
    typeof (error as { statusCode: unknown }).statusCode === "number"
  ) {
    const statusCode = (error as { statusCode: number }).statusCode;
    const body = "body" in error ? (error as { body: unknown }).body : undefined;
    return new HonuaZarrServiceError(statusCode, error.message, body, { cause: error });
  }
  return translateZarrError(error);
}

async function parseZarrJsonPayload(response: Response, path: string): Promise<unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(await response.arrayBuffer())) as unknown;
  } catch (error) {
    throw new HonuaZarrError("invalid-response", "Zarr endpoint returned invalid JSON.", { path }, { cause: error });
  }
}
