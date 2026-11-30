import type { HonuaClient } from "../core/client.js";
import { HonuaSdkError } from "../core/error-envelope.js";

/**
 * A single item as returned by the Honua Portal facade
 * (`/sharing/rest/search` and `/sharing/rest/content/items/{id}`). Mirrors the
 * ArcGIS Portal item shape so a repointed app reads the same fields.
 */
export interface PortalItem {
  id: string;
  owner: string;
  created: number;
  modified: number;
  type: string;
  typeKeywords: string[];
  title: string;
  snippet: string | null;
  description: string | null;
  tags: string[];
  /** Absolute service URL, e.g. `.../rest/services/{name}/FeatureServer`. */
  url: string | null;
  access: "public" | "org" | "private" | string;
  extent: number[][] | null;
  spatialReference: string | null;
  culture: string | null;
  numComments: number;
  numViews: number;
  [key: string]: unknown;
}

/** Parsed `/sharing/rest/search` response. */
export interface PortalSearchResult {
  query: string;
  total: number;
  /** 1-based index of the first result in this page. */
  start: number;
  num: number;
  /** Index of the next page's first result, or `-1` on the last page. */
  nextStart: number;
  results: PortalItem[];
}

/** `/sharing/rest/info` response (subset the client relies on). */
export interface PortalInfo {
  authInfo?: {
    isTokenBasedSecurity?: boolean;
    tokenServicesUrl?: string;
  };
  [key: string]: unknown;
}

/** `/sharing/rest/portals/self` response (subset the client relies on). */
export interface PortalSelf {
  id?: string;
  isPortal?: boolean;
  name?: string;
  portalName?: string;
  user?: {
    username: string;
    fullName?: string;
    role?: string;
  } | null;
  [key: string]: unknown;
}

/** Options accepted by {@link PortalHttpClient} and {@link PortalCompat}. */
export interface PortalCompatOptions {
  /**
   * Portal base URL. Accepts either a portal root (`https://portal.example`) or
   * a `/sharing/rest` base; both normalize to the `.../sharing/rest` endpoint
   * base. Defaults to {@link clientConfig.portalUrl}.
   */
  portalUrl?: string;
  /** Pre-obtained token to attach to authenticated calls. */
  token?: string;
  /** Static API key (falls back to {@link clientConfig.apiKey}). Sent via `X-API-Key`. */
  apiKey?: string;
  /** Override the global `fetch` implementation (useful in tests). */
  fetchFn?: typeof fetch;
  /**
   * Explicit opt-in allowing credentialed Portal calls over plain `http://`
   * (for local development/testing). Defaults to `false` (HTTPS required).
   */
  allowInsecureHttp?: boolean;
  /**
   * Explicit compatibility opt-in allowing an `https://*.arcgis.com` portal to
   * forward portal tokens to other `https://*.arcgis.com` service hosts.
   * Defaults to `false` (same-origin or `clientConfig.request.trustedServers` only).
   */
  allowArcGisCrossHostTokens?: boolean;
}

export type PortalHttpClientOptions = PortalCompatOptions;

/** Options for {@link PortalHttpClient.generateToken}. */
export interface PortalGenerateTokenOptions {
  username: string;
  password: string;
  /** Referer registered with the token. Defaults to the portal origin. */
  referer?: string;
  /** Esri `client` param (`"referer"` | `"requestip"` | `"ip"`). Defaults to `"referer"`. */
  client?: string;
  /** Token lifetime in minutes. */
  expirationMinutes?: number;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

/** Result of {@link PortalHttpClient.generateToken}. */
export interface PortalTokenCredential {
  token: string;
  /** Absolute expiry as a unix-millisecond timestamp. */
  expiresAtMs: number;
  ssl: boolean;
}

/** Options for {@link PortalHttpClient.search}. */
export interface PortalSearchOptions {
  q?: string;
  start?: number;
  num?: number;
  token?: string;
  signal?: AbortSignal;
}

/** Options for {@link PortalHttpClient.getItem} and {@link PortalHttpClient.getItemData}. */
export interface PortalGetItemOptions {
  token?: string;
  signal?: AbortSignal;
}

/** Options for {@link PortalHttpClient.getInfo} and {@link PortalHttpClient.getPortalSelf}. */
export interface PortalRequestOptions {
  signal?: AbortSignal;
}

/** Options for opening a Portal service item. */
export interface PortalOpenOptions {
  /** Layer id to open for Feature Service items. Defaults to the service's first advertised layer. */
  layerId?: number;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

export interface PortalResolvedFeatureService {
  readonly item: PortalItem;
  readonly baseUrl: string;
  readonly serviceId: string;
  readonly serviceUrl: string;
  readonly layerUrl: string;
  readonly layerId: number;
  readonly hasExplicitLayerId: boolean;
  readonly client: HonuaClient;
}

/** Error thrown when the Portal facade returns an Esri error envelope or rejects a request. */
export class PortalError extends HonuaSdkError {
  public readonly code: number | string | undefined;
  public readonly details: unknown;

  public constructor(message: string, code?: number | string, details?: unknown) {
    super("core.portal.error", message, {
      context: code === undefined ? undefined : { portalCode: code },
    });
    this.name = "PortalError";
    this.code = code;
    this.details = details;
  }
}

export interface GeoServicesErrorEnvelope {
  error?: {
    code?: number | string;
    message?: string;
    details?: unknown;
  };
}
