import { honuaCacheValidatorFromHeaders } from "../core/cache-state.js";
import type { HonuaClient } from "../core/client.js";
import { isHonuaError } from "../core/errors.js";
import { isRecord } from "../core/internal-guards.js";
import { trimTrailingSlashes } from "../core/path-utils.js";
import type { QueryMethod } from "../core/types.js";
import type { HonuaMapDocument } from "../runtime/index.js";
import { type StudioCapabilityManifest, assertStudioCapabilityManifest } from "../studio/capability-manifest.js";
import { assertHonuaImportLoadMode, toHonuaImportTargetExistsError } from "./import-errors.js";
import {
  HONUA_CAPABILITY_MANIFEST_PATH,
  HONUA_CONTROL_PLANE_BASE_PATH,
  type HonuaApiKey,
  type HonuaApiKeyCreateRequest,
  type HonuaCapabilityManifestOptions,
  type HonuaConnectionSummary,
  type HonuaControlPlaneCapability,
  type HonuaControlPlaneJob,
  type HonuaControlPlaneJobStatus,
  type HonuaControlPlaneLinks,
  type HonuaControlPlaneListOptions,
  type HonuaControlPlanePage,
  type HonuaControlPlaneRawRequest,
  type HonuaControlPlaneRequestOptions,
  type HonuaControlPlaneResult,
  type HonuaCreateMapRequest,
  type HonuaFolderSummary,
  type HonuaImportCreateRequest,
  type HonuaMap,
  type HonuaMapDocumentSummary,
  type HonuaMapSummary,
  type HonuaProblemDetails,
  type HonuaPublishMapDocumentRequest,
  type HonuaPublishMapDocumentResponse,
  type HonuaShareRequest,
  type HonuaShareResponse,
  type HonuaUpdateMapRequest,
} from "./types.js";

export interface HonuaControlPlaneClientOptions {
  readonly client: HonuaClient;
  readonly basePath?: string;
}

export function createHonuaControlPlane(options: HonuaControlPlaneClientOptions): HonuaControlPlaneClient {
  return new HonuaControlPlaneClient(options);
}

export class HonuaControlPlaneClient {
  readonly #client: HonuaClient;
  readonly #basePath: string;

  public readonly maps: HonuaMapsClient;
  public readonly mapDocuments: HonuaMapDocumentsClient;
  public readonly imports: HonuaImportsClient;
  public readonly apiKeys: HonuaApiKeysClient;
  public readonly folders: HonuaFoldersClient;
  public readonly connections: HonuaConnectionsClient;
  public readonly sharing: HonuaSharingClient;

  public constructor(options: HonuaControlPlaneClientOptions) {
    this.#client = options.client;
    this.#basePath = normalizeBasePath(options.basePath ?? HONUA_CONTROL_PLANE_BASE_PATH);
    this.maps = new HonuaMapsClient(this);
    this.mapDocuments = new HonuaMapDocumentsClient(this);
    this.imports = new HonuaImportsClient(this);
    this.apiKeys = new HonuaApiKeysClient(this);
    this.folders = new HonuaFoldersClient(this);
    this.connections = new HonuaConnectionsClient(this);
    this.sharing = new HonuaSharingClient(this);
  }

  public get basePath(): string {
    return this.#basePath;
  }

  public async raw<T = unknown>(request: HonuaControlPlaneRawRequest): Promise<HonuaControlPlaneResult<T>> {
    return this.requestJson<T>("raw", request.method ?? "GET", request.path, request.body, {
      signal: request.signal,
      headers: request.headers,
      idempotencyKey: request.idempotencyKey,
      ifMatch: request.ifMatch,
      okStatuses: request.okStatuses,
    });
  }

  /**
   * Fetch the server capability manifest (`honua.capability_manifest.v1`) from
   * `GET /api/v1/capabilities/manifest`, optionally scoped to an `environment`
   * and/or `workspaceId`. Lets a client gate UI and tool exposure on what the
   * connected server actually supports. Returns an unsupported result when the
   * deployment predates the manifest endpoint (404/501). Mirrors the
   * honua-sdk-dotnet `HonuaCapabilityManifestClient.GetManifestAsync`.
   */
  public async getCapabilityManifest(
    options: HonuaCapabilityManifestOptions = {},
  ): Promise<HonuaControlPlaneResult<StudioCapabilityManifest>> {
    const { environment, workspaceId, ...requestOptions } = options;
    const result = await this.requestJson<StudioCapabilityManifest>(
      "capabilities",
      "GET",
      withManifestQuery(HONUA_CAPABILITY_MANIFEST_PATH, environment, workspaceId),
      undefined,
      requestOptions,
    );
    if (result.supported) assertStudioCapabilityManifest(result.value);
    return result;
  }

  public async requestJson<T>(
    capability: HonuaControlPlaneCapability,
    method: QueryMethod,
    path: string,
    body?: unknown,
    options: HonuaControlPlaneRequestOptions & { okStatuses?: readonly number[] } = {},
  ): Promise<HonuaControlPlaneResult<T>> {
    try {
      const response = await this.#client.pipelineFetch(
        method,
        this.resolvePath(path),
        {
          headers: jsonHeaders(options),
          body: body === undefined ? null : JSON.stringify(body),
        },
        options.signal,
        options.okStatuses ? { okStatuses: options.okStatuses } : {},
      );
      if (response.status === 204) return supported(undefined as T);
      const value = (await readJson(response)) as T;
      return supported(value);
    } catch (error) {
      return unsupportedFromError(capability, error);
    }
  }

  public async requestPage<T>(
    capability: HonuaControlPlaneCapability,
    path: string,
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<T>>> {
    try {
      const hasValidator = Boolean(options.validator?.etag || options.validator?.lastModified);
      const response = await this.#client.pipelineFetch(
        "GET",
        this.resolvePath(withListQuery(path, options)),
        { headers: listHeaders(options) },
        options.signal,
        { okStatuses: hasValidator ? [304, 404, 501] : [404, 501] },
      );
      if (response.status === 404 || response.status === 501) {
        return unsupportedFromStatus(capability, response.status, await readJson(response));
      }
      const value = normalizePage<T>(response.status === 304 ? undefined : await readJson(response), response, {
        fallbackValidator: options.validator,
      });
      return supported(value);
    } catch (error) {
      return unsupportedFromError(capability, error);
    }
  }

  public resolvePath(path: string): string {
    if (path.startsWith("http://") || path.startsWith("https://")) return path;
    const normalized = path.startsWith("/") ? path : `/${path}`;
    if (normalized === this.#basePath || normalized.startsWith(`${this.#basePath}/`)) return normalized;
    // Server-wide, already-rooted API paths (e.g. the capability manifest at
    // /api/v1/capabilities/manifest) are used verbatim rather than nested under
    // the admin base path.
    if (normalized.startsWith("/api/")) return normalized;
    return `${this.#basePath}${normalized}`;
  }
}

export class HonuaMapsClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public list(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaMapSummary>>> {
    return this.#controlPlane.requestPage("hosted-maps", "/maps", options);
  }

  public get(mapId: string, options: HonuaControlPlaneRequestOptions = {}): Promise<HonuaControlPlaneResult<HonuaMap>> {
    return this.#controlPlane.requestJson(
      "hosted-maps",
      "GET",
      `/maps/${encodeURIComponent(mapId)}`,
      undefined,
      options,
    );
  }

  public create(
    request: HonuaCreateMapRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaMap>> {
    return this.#controlPlane.requestJson("hosted-maps", "POST", "/maps", request, options);
  }

  public update(
    mapId: string,
    request: HonuaUpdateMapRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaMap>> {
    const { ifMatch, ...body } = request;
    return this.#controlPlane.requestJson("hosted-maps", "PATCH", `/maps/${encodeURIComponent(mapId)}`, body, {
      ...options,
      headers: withIfMatch(options.headers, ifMatch),
    });
  }

  public async getMapDocument(
    mapId: string,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaMapDocument>> {
    return this.#controlPlane.requestJson(
      "map-packages",
      "GET",
      `/maps/${encodeURIComponent(mapId)}/package`,
      undefined,
      options,
    );
  }

  public async getMapDocumentLocator(
    mapId: string,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<{ readonly path: string }>> {
    const result = await this.get(mapId, options);
    if (!result.supported) return result;
    const href = result.value.links?.mapPackage;
    return supported({ path: href ?? this.#controlPlane.resolvePath(`/maps/${encodeURIComponent(mapId)}/package`) });
  }
}

export class HonuaMapDocumentsClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public list(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaMapDocumentSummary>>> {
    return this.#controlPlane.requestPage("map-packages", "/packages", options);
  }

  public get(
    packageId: string,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaMapDocument>> {
    return this.#controlPlane.requestJson(
      "map-packages",
      "GET",
      `/packages/${encodeURIComponent(packageId)}`,
      undefined,
      options,
    );
  }

  public publish(
    request: HonuaPublishMapDocumentRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaPublishMapDocumentResponse>> {
    const { ifMatch, ...body } = request;
    return this.#controlPlane.requestJson("map-packages", "POST", "/packages", body, {
      ...options,
      headers: withIfMatch(options.headers, ifMatch),
    });
  }

  public locator(packageId: string): { readonly path: string } {
    return { path: this.#controlPlane.resolvePath(`/packages/${encodeURIComponent(packageId)}`) };
  }
}

export class HonuaImportsClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public listJobs(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaControlPlaneJob>>> {
    return this.#controlPlane.requestPage<HonuaImportJobResponse>("imports", "/import/jobs", options).then((result) =>
      result.supported
        ? {
            supported: true,
            value: {
              ...result.value,
              items: result.value.items.map(normalizeImportJob),
            },
          }
        : result,
    );
  }

  public async create(
    request: HonuaImportCreateRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlaneJob>> {
    assertUrlImportRequest(request);
    const body = buildUrlImportBody(request);
    try {
      const result = await this.#controlPlane.requestJson<HonuaImportJobResponse>(
        "imports",
        "POST",
        "/import/upload-url",
        body,
        options,
      );
      return result.supported ? { supported: true, value: normalizeImportJob(result.value) } : result;
    } catch (error) {
      const conflict = toHonuaImportTargetExistsError(error, {
        tableName: body.tableName,
        targetSchema: body.targetSchema,
      });
      if (conflict) throw conflict;
      throw error;
    }
  }

  public getJob(
    jobId: string,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlaneJob>> {
    return this.#controlPlane
      .requestJson<HonuaImportJobResponse>(
        "imports",
        "GET",
        `/import/jobs/${encodeURIComponent(jobId)}`,
        undefined,
        options,
      )
      .then((result) => (result.supported ? { supported: true, value: normalizeImportJob(result.value) } : result));
  }

  public job(jobId: string): HonuaControlPlaneJobHandle {
    return new HonuaControlPlaneJobHandle(this.#controlPlane, "imports", `/import/jobs/${encodeURIComponent(jobId)}`);
  }
}

interface HonuaImportJobResponse {
  readonly jobId?: string;
  readonly statusUrl?: string;
  readonly cancelUrl?: string;
  readonly id?: string;
  readonly status?: string | number;
  readonly links?: HonuaControlPlaneLinks;
  readonly [extra: string]: unknown;
}

function normalizeImportJob(value: HonuaImportJobResponse): HonuaControlPlaneJob {
  const id = value.id ?? value.jobId;
  if (!id) throw new Error("Import response did not contain a job identifier.");
  return {
    ...value,
    id,
    type: "import",
    status: normalizeImportJobStatus(value.status),
    links: {
      ...(value.links ?? {}),
      ...(value.statusUrl ? { self: value.statusUrl } : {}),
      ...(value.cancelUrl ? { cancel: value.cancelUrl } : {}),
    },
  };
}

function normalizeImportJobStatus(status: string | number | undefined): HonuaControlPlaneJobStatus {
  // ImportProgress uses the canonical ImportStatus enum on the live server.
  // Its numeric JSON representation is distinct from the string job states
  // returned by older deployments and must never turn an unknown value into success.
  if (typeof status === "number") {
    switch (status) {
      case 0:
        return "queued";
      case 1:
        return "running";
      case 2:
        return "succeeded";
      case 3:
        return "failed";
      case 4:
        return "cancelled";
      default:
        throw new TypeError(`Unknown numeric import job status: ${status}`);
    }
  }
  switch (status?.toLowerCase()) {
    case "processing":
    case "running":
      return "running";
    case "completed":
    case "succeeded":
    case "success":
      return "succeeded";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "failed":
      return "failed";
    case "queued":
      return "queued";
    default:
      return (status ?? "queued").toLowerCase() as HonuaControlPlaneJobStatus;
  }
}

function assertUrlImportRequest(request: HonuaImportCreateRequest): asserts request is HonuaImportCreateRequest & {
  readonly sourceUrl: string;
} {
  if (!request.sourceUrl?.trim()) {
    throw new TypeError(
      "Stored-connection imports are not supported by /import/upload-url; provide a sourceUrl for a URL import.",
    );
  }
  if (request.connectionId) {
    throw new TypeError("connectionId cannot be sent to /import/upload-url; provide only sourceUrl.");
  }
}

function resolveImportLoadMode(request: HonuaImportCreateRequest) {
  const optionLoadMode = request.options?.loadMode;
  if (request.loadMode !== undefined && optionLoadMode !== undefined && request.loadMode !== optionLoadMode) {
    throw new TypeError("Conflicting loadMode values supplied in request.loadMode and request.options.loadMode.");
  }
  const rawLoadMode = request.loadMode ?? optionLoadMode;
  return rawLoadMode !== undefined ? assertHonuaImportLoadMode(rawLoadMode) : undefined;
}

function buildUrlImportBody(request: HonuaImportCreateRequest & { readonly sourceUrl: string }) {
  const fileName = stringOption(request.options, "fileName") ?? fileNameFromUrl(request.sourceUrl);
  const tableName = stringOption(request.options, "tableName") ?? slug(request.title ?? fileName ?? "imported_data");
  const loadMode = resolveImportLoadMode(request);
  const optionalFields = compactRecord({
    targetSchema: stringOption(request.options, "targetSchema"),
    sourceSrid: numberOption(request.options, "sourceSrid"),
    datumTransformationWkid: numberOption(request.options, "datumTransformationWkid"),
    datumTransformationName: stringOption(request.options, "datumTransformationName"),
    coordinateEpoch: numberOption(request.options, "coordinateEpoch"),
    targetSrid: numberOption(request.options, "targetSrid"),
    loadMode,
  });
  return {
    sourceUrl: request.sourceUrl,
    fileName: fileName ?? "import.geojson",
    tableName,
    ...optionalFields,
    forceBackground: booleanOption(request.options, "forceBackground") ?? true,
    trackProgress: booleanOption(request.options, "trackProgress") ?? true,
  };
}

function compactRecord<T extends Record<string, unknown>>(record: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) result[key] = value;
  }
  return result as Partial<T>;
}

function stringOption(options: Record<string, unknown> | undefined, key: string): string | undefined {
  return typeof options?.[key] === "string" ? (options[key] as string) : undefined;
}

function numberOption(options: Record<string, unknown> | undefined, key: string): number | undefined {
  return typeof options?.[key] === "number" ? (options[key] as number) : undefined;
}

function booleanOption(options: Record<string, unknown> | undefined, key: string): boolean | undefined {
  return typeof options?.[key] === "boolean" ? (options[key] as boolean) : undefined;
}

function fileNameFromUrl(sourceUrl: string | undefined): string | undefined {
  if (!sourceUrl) return undefined;
  try {
    const name = new URL(sourceUrl).pathname.split("/").pop();
    return name || undefined;
  } catch {
    return undefined;
  }
}

function slug(value: string): string {
  const normalized = Array.from(value.trim(), (character) => {
    const code = character.charCodeAt(0);
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95
      ? character
      : "_";
  }).join("");
  let start = 0;
  while (start < normalized.length && normalized[start] === "_") start += 1;
  let end = normalized.length;
  while (end > start && normalized[end - 1] === "_") end -= 1;
  return normalized.slice(start, end) || "imported_data";
}

export class HonuaApiKeysClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public list(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaApiKey>>> {
    return this.#controlPlane.requestPage<HonuaApiKey>("api-tokens", "/tokens", options).then(redactPageResult);
  }

  public create(
    request: HonuaApiKeyCreateRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaApiKey>> {
    return this.#controlPlane
      .requestJson<HonuaApiKey>("api-tokens", "POST", "/tokens", request, options)
      .then(redactTokenResult);
  }

  public revoke(
    tokenId: string,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<void>> {
    return this.#controlPlane.requestJson(
      "api-tokens",
      "DELETE",
      `/tokens/${encodeURIComponent(tokenId)}`,
      undefined,
      options,
    );
  }
}

export class HonuaFoldersClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public list(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaFolderSummary>>> {
    return this.#controlPlane.requestPage("workspaces", "/workspaces", options);
  }
}

export class HonuaConnectionsClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public list(
    options: HonuaControlPlaneListOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaControlPlanePage<HonuaConnectionSummary>>> {
    return this.#controlPlane
      .requestPage<HonuaConnectionSummary>("connections", "/connections", options)
      .then(redactPageResult);
  }
}

export class HonuaSharingClient {
  readonly #controlPlane: HonuaControlPlaneClient;

  public constructor(controlPlane: HonuaControlPlaneClient) {
    this.#controlPlane = controlPlane;
  }

  public updateMapSharing(
    mapId: string,
    request: HonuaShareRequest,
    options: HonuaControlPlaneRequestOptions = {},
  ): Promise<HonuaControlPlaneResult<HonuaShareResponse>> {
    const { ifMatch, ...body } = request;
    return this.#controlPlane.requestJson("sharing", "PUT", `/maps/${encodeURIComponent(mapId)}/sharing`, body, {
      ...options,
      headers: withIfMatch(options.headers, ifMatch),
    });
  }
}

export class HonuaControlPlaneJobHandle {
  readonly #controlPlane: HonuaControlPlaneClient;
  readonly #capability: HonuaControlPlaneCapability;
  readonly #path: string;

  public constructor(controlPlane: HonuaControlPlaneClient, capability: HonuaControlPlaneCapability, path: string) {
    this.#controlPlane = controlPlane;
    this.#capability = capability;
    this.#path = path;
  }

  public poll(options: HonuaControlPlaneRequestOptions = {}): Promise<HonuaControlPlaneResult<HonuaControlPlaneJob>> {
    return this.#controlPlane
      .requestJson<HonuaControlPlaneJob>(this.#capability, "GET", this.#path, undefined, options)
      .then((result) =>
        this.#capability === "imports" && result.supported
          ? { supported: true, value: normalizeImportJob(result.value) }
          : result,
      );
  }
}

function supported<T>(value: T): HonuaControlPlaneResult<T> {
  return { supported: true, value };
}

function unsupportedFromError<T>(capability: HonuaControlPlaneCapability, error: unknown): HonuaControlPlaneResult<T> {
  // Split packages carry separate copies of the SDK error constructors.
  if (
    isHonuaError(error) &&
    (error.code === "core.http.rejected" || error.code === "core.http.transient") &&
    "statusCode" in error &&
    (error.statusCode === 404 || error.statusCode === 501)
  ) {
    return unsupportedFromStatus(capability, error.statusCode, "body" in error ? error.body : undefined);
  }
  throw error;
}

function unsupportedFromStatus<T>(
  capability: HonuaControlPlaneCapability,
  statusCode: number,
  body: unknown,
): HonuaControlPlaneResult<T> {
  const problem = toProblemDetails(body);
  return {
    supported: false,
    capability,
    statusCode,
    reason:
      problem?.detail ??
      problem?.title ??
      `Control-plane capability "${capability}" is not exposed by this deployment.`,
    ...(problem ? { problem } : {}),
  };
}

function normalizeBasePath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return trimTrailingSlashes(normalized);
}

function withListQuery(path: string, options: HonuaControlPlaneListOptions): string {
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.workspaceId) params.set("workspaceId", options.workspaceId);
  if (options.q) params.set("q", options.q);
  if (options.includeDeleted !== undefined) params.set("includeDeleted", String(options.includeDeleted));
  const query = params.toString();
  return query ? `${path}${path.includes("?") ? "&" : "?"}${query}` : path;
}

function withManifestQuery(path: string, environment?: string, workspaceId?: string): string {
  const params = new URLSearchParams();
  if (environment) params.set("environment", environment);
  if (workspaceId) params.set("workspaceId", workspaceId);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Base JSON headers plus the concurrency/idempotency options every request
 * option bag can carry.
 *
 * The option-level `idempotencyKey`/`ifMatch` are applied **after** raw
 * `headers`, so a raw `Idempotency-Key`/`If-Match` entry cannot silently
 * replace the value the caller passed as an option — the command layer records
 * that value on its receipt, and a receipt that disagrees with the wire is
 * worse than no receipt. Per-request `ifMatch` on a resource-client method is
 * folded into `headers` by {@link withIfMatch} and still applies whenever the
 * option-level shorthand is absent, which is every existing call site.
 */
function jsonHeaders(options: HonuaControlPlaneRequestOptions): HeadersInit {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...headersToRecord(options.headers),
    ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    ...(options.ifMatch ? { "If-Match": options.ifMatch } : {}),
  };
}

function listHeaders(options: HonuaControlPlaneListOptions): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...headersToRecord(options.headers),
    ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    ...(options.ifMatch ? { "If-Match": options.ifMatch } : {}),
  };
  if (options.validator?.etag) headers["If-None-Match"] = options.validator.etag;
  if (options.validator?.lastModified) headers["If-Modified-Since"] = options.validator.lastModified;
  return headers;
}

function withIfMatch(headers: HeadersInit | undefined, ifMatch: string | undefined): HeadersInit | undefined {
  if (!ifMatch) return headers;
  return { ...headersToRecord(headers), "If-Match": ifMatch };
}

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  return { ...headers };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  return JSON.parse(text);
}

function normalizePage<T>(
  body: unknown,
  response: Response,
  options: { readonly fallbackValidator?: HonuaControlPlaneListOptions["validator"] } = {},
): HonuaControlPlanePage<T> {
  const value = isRecord(body) ? body : {};
  const items = (
    Array.isArray(value.items)
      ? value.items
      : Array.isArray(value.data)
        ? value.data
        : Array.isArray(value.jobs)
          ? value.jobs
          : []
  ) as T[];
  const pagination = isRecord(value.pagination) ? value.pagination : value;
  const validator = honuaCacheValidatorFromHeaders(response.headers) ?? options.fallbackValidator;
  const sourceUpdatedAt = response.headers.get("last-modified") ?? undefined;
  return {
    items,
    pagination: {
      nextCursor: stringValue(pagination.nextCursor ?? pagination.next),
      previousCursor: stringValue(pagination.previousCursor ?? pagination.previous),
      limit: numberValue(pagination.limit),
      total: numberValue(pagination.total),
    },
    ...(validator ? { validator } : {}),
    ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
  };
}

function toProblemDetails(body: unknown): HonuaProblemDetails | undefined {
  if (!isRecord(body)) return undefined;
  const candidate = isRecord(body.problem) ? body.problem : body;
  return candidate as HonuaProblemDetails;
}

function redactPageResult<T extends Record<string, unknown>>(
  result: HonuaControlPlaneResult<HonuaControlPlanePage<T>>,
): HonuaControlPlaneResult<HonuaControlPlanePage<T>> {
  if (!result.supported) return result;
  return {
    supported: true,
    value: {
      ...result.value,
      items: result.value.items.map(redactSecrets),
    },
  };
}

function redactTokenResult(result: HonuaControlPlaneResult<HonuaApiKey>): HonuaControlPlaneResult<HonuaApiKey> {
  if (!result.supported) return result;
  return { supported: true, value: redactSecrets(result.value) as HonuaApiKey };
}

function redactSecrets<T extends Record<string, unknown>>(value: T): T {
  const out: Record<string, unknown> = { ...value };
  for (const key of ["value", "secret", "password", "token"]) {
    if (typeof out[key] === "string") out[key] = "[REDACTED]";
  }
  return out as T;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
