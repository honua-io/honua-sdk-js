import { clientConfig, isArcGisHostedUrl, isCredentialTargetTrusted } from "../client-compat/client-config.js";
import { identityManager } from "../client-compat/identity-manager.js";
import { createClientTokenInterceptor } from "../client-compat/request.js";
import { parseFeatureLayerUrl } from "../client-compat/url.js";
import { HonuaClient } from "../core/client.js";
import type { HonuaRequestInterceptor } from "../core/types.js";
import {
  type GeoServicesErrorEnvelope,
  type PortalCompatOptions,
  PortalError,
  type PortalGenerateTokenOptions,
  type PortalGetItemOptions,
  type PortalInfo,
  type PortalItem,
  type PortalOpenOptions,
  type PortalRequestOptions,
  type PortalResolvedFeatureService,
  type PortalSearchOptions,
  type PortalSearchResult,
  type PortalSelf,
  type PortalTokenCredential,
} from "./portal-types.js";

export {
  PortalError,
  type PortalCompatOptions,
  type PortalGenerateTokenOptions,
  type PortalGetItemOptions,
  type PortalHttpClientOptions,
  type PortalInfo,
  type PortalItem,
  type PortalOpenOptions,
  type PortalRequestOptions,
  type PortalResolvedFeatureService,
  type PortalSearchOptions,
  type PortalSearchResult,
  type PortalSelf,
  type PortalTokenCredential,
} from "./portal-types.js";

/**
 * Lightweight `/sharing/rest` Portal HTTP client decoupled from
 * `FeatureLayerCompat` and the client-compat widget surface.
 */
export class PortalHttpClient {
  /** Normalized `.../sharing/rest` base for this portal. */
  public readonly sharingRestBase: string;
  private token: string | undefined;
  private tokenExpiresAtMs: number | undefined;
  private readonly apiKey: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly allowInsecureHttp: boolean;
  private readonly allowArcGisCrossHostTokens: boolean;

  public constructor(options: PortalCompatOptions = {}) {
    this.sharingRestBase = normalizeSharingRestBase(options.portalUrl ?? clientConfig.portalUrl);
    this.token = options.token;
    this.tokenExpiresAtMs = undefined;
    this.apiKey = options.apiKey ?? clientConfig.apiKey;
    this.allowInsecureHttp = options.allowInsecureHttp === true;
    this.allowArcGisCrossHostTokens = options.allowArcGisCrossHostTokens === true;
    this.fetchFn = (options.fetchFn ?? fetch).bind(globalThis);
  }

  /** The currently held portal token, if any. */
  public getToken(): string | undefined {
    return this.token;
  }

  /** Exchange username/password for a portal token via `POST /sharing/rest/generateToken`. */
  public async generateToken(options: PortalGenerateTokenOptions): Promise<PortalTokenCredential> {
    const endpoint = `${this.sharingRestBase}/generateToken`;
    assertCredentialTransportSafe(endpoint, this.allowInsecureHttp);
    const body = buildGenerateTokenBody(options, this.sharingRestBase);

    const response = await this.fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      redirect: "manual",
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const json = await readPortalJsonResponse<
      GeoServicesErrorEnvelope & { token?: string; expires?: number; ssl?: boolean }
    >(response, "Portal generateToken failed.");
    throwIfEsriError(json, "Portal generateToken failed.");

    if (typeof json.token !== "string" || json.token.length === 0) {
      throw new PortalError("Portal generateToken response did not include a token.");
    }
    const expiresAtMs = typeof json.expires === "number" && Number.isFinite(json.expires) ? json.expires : 0;
    this.token = json.token;
    this.tokenExpiresAtMs = expiresAtMs || undefined;
    return { token: json.token, expiresAtMs, ssl: json.ssl ?? true };
  }

  /** `GET /sharing/rest/info`. */
  public async getInfo(options: PortalRequestOptions = {}): Promise<PortalInfo> {
    return this.getJson<PortalInfo>("/info", {}, { signal: options.signal });
  }

  /** `GET /sharing/rest/portals/self` (attaches the token when present). */
  public async getPortalSelf(options: PortalRequestOptions = {}): Promise<PortalSelf> {
    return this.getJson<PortalSelf>("/portals/self", {}, { token: this.token, signal: options.signal });
  }

  /** `GET /sharing/rest/search`. */
  public async search(options: PortalSearchOptions = {}): Promise<PortalSearchResult> {
    const params: Record<string, string | number | undefined> = {
      q: options.q,
      start: options.start,
      num: options.num,
    };
    const raw = await this.getJson<Partial<PortalSearchResult>>("/search", params, {
      token: options.token ?? this.token,
      signal: options.signal,
    });
    return {
      query: raw.query ?? options.q ?? "",
      total: raw.total ?? 0,
      start: raw.start ?? options.start ?? 1,
      num: raw.num ?? options.num ?? 0,
      nextStart: raw.nextStart ?? -1,
      results: Array.isArray(raw.results) ? raw.results : [],
    };
  }

  /** `GET /sharing/rest/content/items/{id}`. */
  public async getItem(itemId: string, options: PortalGetItemOptions = {}): Promise<PortalItem> {
    return this.getJson<PortalItem>(
      `/content/items/${encodeURIComponent(itemId)}`,
      {},
      { token: options.token ?? this.token, signal: options.signal },
    );
  }

  /** `GET /sharing/rest/content/items/{id}/data`. */
  public async getItemData(itemId: string, options: PortalGetItemOptions = {}): Promise<unknown> {
    return this.getJson<unknown>(
      `/content/items/${encodeURIComponent(itemId)}/data`,
      {},
      { token: options.token ?? this.token, signal: options.signal },
    );
  }

  /** Register the currently held token with the shared {@link identityManager}. */
  public registerWithIdentityManager(): void {
    if (!this.token) {
      throw new PortalError("PortalCompat has no token to register; call generateToken first.");
    }
    identityManager.registerToken({
      server: this.sharingRestBase,
      token: this.token,
      ...(this.tokenExpiresAtMs !== undefined ? { expires: this.tokenExpiresAtMs } : {}),
    });
  }

  /** Resolve a Feature Service item and discover its default layer id when omitted. */
  protected async resolveFeatureService(
    item: PortalItem,
    serviceUrl: string,
    options: PortalOpenOptions = {},
  ): Promise<PortalResolvedFeatureService> {
    const hasExplicitLayerId = /\/FeatureServer\/\d+$/i.test(serviceUrl);
    const service = parseFeatureLayerUrl(hasExplicitLayerId ? serviceUrl : `${serviceUrl}/0`);
    const client = this.buildServiceClient(service.baseUrl);
    const layerId = await resolveFeatureLayerId(client, item.id, {
      serviceId: service.serviceId,
      parsedLayerId: service.layerId,
      hasExplicitLayerId,
      requestedLayerId: options.layerId,
      signal: options.signal,
    });
    const baseServiceUrl = hasExplicitLayerId ? serviceUrl.replace(/\/\d+$/, "") : serviceUrl;
    const layerUrl = hasExplicitLayerId ? serviceUrl : `${serviceUrl}/${layerId}`;
    const parsed = parseFeatureLayerUrl(layerUrl);
    return {
      item,
      baseUrl: parsed.baseUrl,
      serviceId: parsed.serviceId,
      serviceUrl: baseServiceUrl,
      layerUrl,
      layerId: parsed.layerId,
      hasExplicitLayerId,
      client,
    };
  }

  protected isTrustedServiceOrigin(baseUrl: string): boolean {
    if (isCredentialTargetTrusted(baseUrl, this.sharingRestBase)) {
      return true;
    }
    return this.allowArcGisCrossHostTokens && isArcGisHostedUrl(this.sharingRestBase) && isArcGisHostedUrl(baseUrl);
  }

  protected buildServiceClient(baseUrl: string): HonuaClient {
    const hasCredentials = Boolean(this.token || this.apiKey);
    if (
      !hasCredentials ||
      !this.isTrustedServiceOrigin(baseUrl) ||
      !isHttpsOrAllowed(baseUrl, this.allowInsecureHttp)
    ) {
      return new HonuaClient({ baseUrl, fetchFn: this.fetchFn });
    }
    const interceptors: HonuaRequestInterceptor[] = [];
    if (this.token) {
      interceptors.push(createClientTokenInterceptor({ getToken: () => this.token, applyTo: [baseUrl] }));
    }
    return new HonuaClient({
      baseUrl,
      fetchFn: this.fetchFn,
      ...(this.apiKey ? { apiKey: this.apiKey } : {}),
      ...(interceptors.length > 0 ? { interceptors } : {}),
    });
  }

  private async getJson<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    requestOptions: { readonly token?: string; readonly signal?: AbortSignal } = {},
  ): Promise<T> {
    const query = buildPortalQuery(params);
    const portalToken = requestOptions.token ?? identityManager.findCredential(this.sharingRestBase)?.token;
    const headers: Record<string, string> = {};
    if (portalToken) {
      query.set("token", portalToken);
    } else if (this.apiKey) {
      headers["X-API-Key"] = this.apiKey;
    }
    const url = `${this.sharingRestBase}${path}?${query.toString()}`;
    if (portalToken || this.apiKey) {
      assertCredentialTransportSafe(url, this.allowInsecureHttp);
    }
    const response = await this.fetchFn(url, {
      redirect: "manual",
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(requestOptions.signal ? { signal: requestOptions.signal } : {}),
    });
    const json = await readPortalJsonResponse<T & GeoServicesErrorEnvelope>(
      response,
      `Portal request to ${path} failed.`,
    );
    throwIfEsriError(json, `Portal request to ${path} failed.`);
    return json;
  }
}

function buildPortalQuery(params: Record<string, string | number | undefined>): URLSearchParams {
  const query = new URLSearchParams();
  query.set("f", "json");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  return query;
}

async function resolveFeatureLayerId(
  client: HonuaClient,
  itemId: string,
  spec: {
    readonly serviceId: string;
    readonly parsedLayerId: number;
    readonly hasExplicitLayerId: boolean;
    readonly requestedLayerId?: number;
    readonly signal?: AbortSignal;
  },
): Promise<number> {
  if (spec.hasExplicitLayerId) return spec.parsedLayerId;
  if (spec.requestedLayerId !== undefined) return spec.requestedLayerId;
  const metadata = await client.getFeatureServiceMetadata(spec.serviceId, {
    ...(spec.signal ? { signal: spec.signal } : {}),
  });
  const firstLayerId = metadata.layers?.[0]?.id;
  if (typeof firstLayerId !== "number" || !Number.isSafeInteger(firstLayerId)) {
    throw new PortalError(`Portal Feature Service item ${itemId} does not advertise a layer to open.`);
  }
  return firstLayerId;
}

function buildGenerateTokenBody(options: PortalGenerateTokenOptions, sharingRestBase: string): URLSearchParams {
  const referer = options.referer ?? defaultReferer(sharingRestBase);
  const body = new URLSearchParams();
  body.set("username", options.username);
  body.set("password", options.password);
  body.set("client", options.client ?? "referer");
  if (referer) body.set("referer", referer);
  if (typeof options.expirationMinutes === "number" && Number.isFinite(options.expirationMinutes)) {
    body.set("expiration", String(options.expirationMinutes));
  }
  body.set("f", "json");
  return body;
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore stream cancellation failures on already-disturbed bodies.
  }
}

async function tryThrowJsonPortalError(response: Response, fallbackMessage: string): Promise<void> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    await cancelBody(response);
    return;
  }
  try {
    const parsed = (await response.json()) as GeoServicesErrorEnvelope;
    throwIfEsriError(parsed, fallbackMessage);
  } catch (error) {
    if (error instanceof PortalError) throw error;
  }
}

async function readPortalJsonResponse<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    await cancelBody(response);
    throw new PortalError("Portal request redirect refused to protect credentials.", response.status);
  }
  if (!response.ok) {
    await tryThrowJsonPortalError(response, fallbackMessage);
    throw new PortalError(`${fallbackMessage} (HTTP ${response.status}).`, response.status);
  }
  return (await response.json()) as T;
}

function isHttpsOrAllowed(rawUrl: string, allowInsecureHttp: boolean): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    return allowInsecureHttp && parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function assertCredentialTransportSafe(rawUrl: string, allowInsecureHttp: boolean): void {
  if (!isHttpsOrAllowed(rawUrl, allowInsecureHttp)) {
    throw new PortalError(
      "Credentialed Portal requests require HTTPS; pass allowInsecureHttp: true for local development.",
    );
  }
}

function normalizeSharingRestBase(portalUrl: string): string {
  const trimmed = trimTrailingSlashes(portalUrl);
  if (/\/sharing\/rest$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/sharing/rest`;
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

function defaultReferer(sharingRestBase: string): string | undefined {
  if (globalThis.location?.origin) {
    return globalThis.location.origin;
  }
  try {
    return new URL(sharingRestBase).origin;
  } catch {
    return undefined;
  }
}

export function isPortalFeatureService(type: string, serviceUrl: string): boolean {
  return /feature\s*service/i.test(type) || /\/FeatureServer(\/\d+)?$/i.test(serviceUrl);
}

export function isPortalImageService(type: string, serviceUrl: string): boolean {
  return /image\s*service/i.test(type) || /\/ImageServer(\/\d+)?$/i.test(serviceUrl);
}

function throwIfEsriError(json: GeoServicesErrorEnvelope, fallbackMessage: string): void {
  if (json && typeof json === "object" && json.error) {
    const { code, message, details } = json.error;
    throw new PortalError(message ?? fallbackMessage, code, details);
  }
}
