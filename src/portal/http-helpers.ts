import type { HonuaClient } from "../core/client.js";
import { cancelBody } from "../core/http-range.js";
import { trimTrailingSlashes } from "../core/path-utils.js";
import type { HonuaRequestInterceptor } from "../core/types.js";
import { type GeoServicesErrorEnvelope, PortalError, type PortalGenerateTokenOptions } from "./types.js";

const ABSOLUTE_URL_RE = /^[A-Za-z][A-Za-z\d+.-]*:\/\//;
const PROTOCOL_RELATIVE_URL_RE = /^\/\//;
const RELATIVE_URL_BASE = "https://honua.invalid";
const FEATURE_LAYER_PATH_RE =
  /^(?<prefix>.*)\/rest\/services\/(?<serviceId>[^/]+(?:\/[^/]+)*)\/FeatureServer\/(?<layerId>\d+)\/?$/;

export function createQueryTokenInterceptor(
  baseUrl: string,
  getToken: () => string | undefined,
): HonuaRequestInterceptor {
  const normalizedBase = trimTrailingSlashes(baseUrl);
  return {
    before: (context) => {
      if (!context.url.startsWith(normalizedBase)) return undefined;
      const token = getToken();
      if (!token) return undefined;
      const parsed = new URL(context.url, RELATIVE_URL_BASE);
      parsed.searchParams.set("token", token);
      return {
        url: ABSOLUTE_URL_RE.test(context.url) ? parsed.toString() : `${parsed.pathname}${parsed.search}`,
      };
    },
  };
}

export function parsePortalFeatureLayerUrl(url: string): {
  baseUrl: string;
  serviceId: string;
  layerId: number;
} {
  const trimmed = url.trim();
  const absolute = ABSOLUTE_URL_RE.test(trimmed);
  if (!absolute && PROTOCOL_RELATIVE_URL_RE.test(trimmed)) {
    throw new Error("Invalid FeatureLayer URL. Protocol-relative URLs are not supported.");
  }
  const parsed = absolute
    ? new URL(trimmed)
    : new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, RELATIVE_URL_BASE);
  const match = parsed.pathname.match(FEATURE_LAYER_PATH_RE);
  if (!match?.groups) {
    throw new Error("Invalid FeatureLayer URL. Expected .../rest/services/{serviceId}/FeatureServer/{layerId}");
  }
  const serviceId = decodeURIComponent(match.groups.serviceId);
  const layerId = Number.parseInt(match.groups.layerId, 10);
  if (Number.isNaN(layerId)) {
    throw new Error("FeatureLayer URL contains an invalid numeric layerId.");
  }
  const prefix = match.groups.prefix || "";
  const baseUrl = absolute
    ? `${parsed.protocol}//${parsed.host}${prefix}`.replace(/\/+$/, "")
    : prefix.replace(/\/+$/, "");
  return { baseUrl, serviceId, layerId };
}

export function buildPortalQuery(params: Record<string, string | number | undefined>): URLSearchParams {
  const query = new URLSearchParams();
  query.set("f", "json");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  return query;
}

export async function resolveFeatureLayerId(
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

export function buildGenerateTokenBody(options: PortalGenerateTokenOptions, sharingRestBase: string): URLSearchParams {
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

async function tryThrowJsonPortalError(response: Response, fallbackMessage: string): Promise<void> {
  const contentType = response.headers?.get?.("content-type") ?? "";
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

export async function readPortalJsonResponse<T>(response: Response, fallbackMessage: string): Promise<T> {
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

export function normalizeSharingRestBase(portalUrl: string): string {
  const trimmed = trimTrailingSlashes(portalUrl);
  return /\/sharing\/rest$/i.test(trimmed) ? trimmed : `${trimmed}/sharing/rest`;
}

function defaultReferer(sharingRestBase: string): string | undefined {
  if (globalThis.location?.origin) return globalThis.location.origin;
  return parseUrlOrUndefined(sharingRestBase)?.origin;
}

export function parseUrlOrUndefined(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

export function isArcGisHostedUrl(url: string): boolean {
  const parsed = parseUrlOrUndefined(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return parsed.protocol === "https:" && (host === "arcgis.com" || host.endsWith(".arcgis.com"));
}

export function isPortalFeatureService(type: string, serviceUrl: string): boolean {
  return /feature\s*service/i.test(type) || /\/FeatureServer(\/\d+)?$/i.test(serviceUrl);
}

export function isPortalImageService(type: string, serviceUrl: string): boolean {
  return /image\s*service/i.test(type) || /\/ImageServer(\/\d+)?$/i.test(serviceUrl);
}

export function throwIfEsriError(json: GeoServicesErrorEnvelope, fallbackMessage: string): void {
  if (json && typeof json === "object" && json.error) {
    const { code, message, details } = json.error;
    throw new PortalError(message ?? fallbackMessage, code, details);
  }
}
