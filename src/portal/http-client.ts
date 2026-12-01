import { HonuaClient } from "../core/client.js";
import type { HonuaRequestInterceptor } from "../core/types.js";
import {
  buildGenerateTokenBody,
  buildPortalQuery,
  createQueryTokenInterceptor,
  isArcGisHostedUrl,
  isPortalFeatureService,
  isPortalImageService,
  normalizeSharingRestBase,
  parsePortalFeatureLayerUrl,
  parseUrlOrUndefined,
  readPortalJsonResponse,
  resolveFeatureLayerId,
  throwIfEsriError,
} from "./http-helpers.js";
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
} from "./types.js";

export { isPortalFeatureService, isPortalImageService };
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
} from "./types.js";

const DEFAULT_PORTAL_URL = "https://www.arcgis.com";

/**
 * Lightweight `/sharing/rest` Portal HTTP client decoupled from
 * `FeatureLayerCompat` and the `/client-compat` widget surface.
 */
export class PortalHttpClient {
  /** Normalized `.../sharing/rest` base for this portal. */
  public readonly sharingRestBase: string;
  protected token: string | undefined;
  protected tokenExpiresAtMs: number | undefined;
  protected readonly apiKey: string | undefined;
  protected readonly fetchFn: typeof fetch;
  protected readonly allowInsecureHttp: boolean;
  protected readonly allowArcGisCrossHostTokens: boolean;

  public constructor(options: PortalCompatOptions = {}) {
    this.sharingRestBase = normalizeSharingRestBase(options.portalUrl ?? this.defaultPortalUrl());
    this.token = options.token;
    this.tokenExpiresAtMs = undefined;
    this.apiKey = options.apiKey ?? this.defaultApiKey();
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
    this.assertTransportSafe(endpoint);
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

  /** Register the currently held token when a compatibility identity manager hook is installed. */
  public registerWithIdentityManager(): void {
    if (!this.token) {
      throw new PortalError("PortalCompat has no token to register; call generateToken first.");
    }
    this.registerStoredToken(this.sharingRestBase, this.token, this.tokenExpiresAtMs);
  }

  protected defaultPortalUrl(): string {
    return DEFAULT_PORTAL_URL;
  }

  protected defaultApiKey(): string | undefined {
    return undefined;
  }

  protected findStoredToken(_server: string): string | undefined {
    return undefined;
  }

  protected registerStoredToken(_server: string, _token: string, _expiresAtMs?: number): void {
    // No-op in standalone `/portal` mode; `/client-compat` overrides to register with `identityManager`.
  }

  protected isConfiguredTrustedTarget(baseUrl: string): boolean {
    return parseUrlOrUndefined(baseUrl)?.origin === parseUrlOrUndefined(this.sharingRestBase)?.origin;
  }

  /** Resolve a Feature Service item and discover its default layer id when omitted. */
  protected async resolveFeatureService(
    item: PortalItem,
    serviceUrl: string,
    options: PortalOpenOptions = {},
  ): Promise<PortalResolvedFeatureService> {
    const hasExplicitLayerId = /\/FeatureServer\/\d+$/i.test(serviceUrl);
    const service = parsePortalFeatureLayerUrl(hasExplicitLayerId ? serviceUrl : `${serviceUrl}/0`);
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
    const parsed = parsePortalFeatureLayerUrl(layerUrl);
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
    if (this.isConfiguredTrustedTarget(baseUrl)) {
      return true;
    }
    return this.allowArcGisCrossHostTokens && isArcGisHostedUrl(this.sharingRestBase) && isArcGisHostedUrl(baseUrl);
  }

  protected buildServiceClient(baseUrl: string): HonuaClient {
    const hasCredentials = Boolean(this.token || this.apiKey);
    if (!hasCredentials || !this.isTrustedServiceOrigin(baseUrl) || !this.isTransportSafe(baseUrl)) {
      return new HonuaClient({ baseUrl, transport: "rest", fetchFn: this.fetchFn });
    }
    const interceptors: HonuaRequestInterceptor[] = [];
    if (this.token) {
      interceptors.push(createQueryTokenInterceptor(baseUrl, () => this.token));
    }
    return new HonuaClient({
      baseUrl,
      transport: "rest",
      fetchFn: this.fetchFn,
      ...(this.apiKey ? { apiKey: this.apiKey } : {}),
      ...(interceptors.length > 0 ? { interceptors } : {}),
    });
  }

  private isTransportSafe(rawUrl: string): boolean {
    const parsed = parseUrlOrUndefined(rawUrl);
    if (!parsed) return false;
    if (parsed.protocol === "https:") return true;
    return this.allowInsecureHttp && parsed.protocol === "http:";
  }

  private assertTransportSafe(rawUrl: string): void {
    if (!this.isTransportSafe(rawUrl)) {
      throw new PortalError(
        "Credentialed Portal requests require HTTPS; pass allowInsecureHttp: true for local development.",
      );
    }
  }

  private async getJson<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    requestOptions: { readonly token?: string; readonly signal?: AbortSignal } = {},
  ): Promise<T> {
    const query = buildPortalQuery(params);
    const portalToken = requestOptions.token ?? this.findStoredToken(this.sharingRestBase);
    const headers: Record<string, string> = {};
    if (portalToken) {
      query.set("token", portalToken);
    } else if (this.apiKey) {
      headers["X-API-Key"] = this.apiKey;
    }
    const url = `${this.sharingRestBase}${path}?${query.toString()}`;
    if (portalToken || this.apiKey) {
      this.assertTransportSafe(url);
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
