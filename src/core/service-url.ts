export interface ParsedFeatureLayerUrl {
  baseUrl: string;
  serviceId: string;
  layerId: number;
}

export interface ParsedMapServiceUrl {
  baseUrl: string;
  serviceId: string;
}

interface ParsedServiceUrl {
  readonly parsed: URL;
  readonly absolute: boolean;
}

const ABSOLUTE_URL_RE = /^[A-Za-z][A-Za-z\d+.-]*:\/\//;
const PROTOCOL_RELATIVE_URL_RE = /^\/\//;
const RELATIVE_URL_BASE = "https://honua.invalid";
const FEATURE_LAYER_PATH_RE =
  /^(?<prefix>.*)\/rest\/services\/(?<serviceId>[^/]+(?:\/[^/]+)*)\/FeatureServer\/(?<layerId>\d+)\/?$/;
const MAP_SERVICE_PATH_RE = /^(?<prefix>.*)\/rest\/services\/(?<serviceId>[^/]+(?:\/[^/]+)*)\/MapServer(?:\/\d+)?\/?$/;
const IMAGE_SERVICE_PATH_RE =
  /^(?<prefix>.*)\/rest\/services\/(?<serviceId>[^/]+(?:\/[^/]+)*)\/ImageServer(?:\/\d+)?\/?$/;

function formatBaseUrl(target: ParsedServiceUrl, prefix: string): string {
  return target.absolute
    ? `${target.parsed.protocol}//${target.parsed.host}${prefix}`.replace(/\/+$/, "")
    : prefix.replace(/\/+$/, "");
}

function parseServiceUrl(url: string): ParsedServiceUrl {
  if (ABSOLUTE_URL_RE.test(url)) return { parsed: new URL(url), absolute: true };
  if (PROTOCOL_RELATIVE_URL_RE.test(url)) return { parsed: new URL(`https:${url}`), absolute: true };
  const normalized = url.startsWith("/") ? url : `/${url}`;
  return { parsed: new URL(normalized, RELATIVE_URL_BASE), absolute: false };
}

function parseNamedServiceUrl(url: string, pattern: RegExp, invalidMessage: string): ParsedMapServiceUrl {
  const target = parseServiceUrl(url);
  const match = target.parsed.pathname.match(pattern);
  if (!match?.groups) throw new Error(invalidMessage);
  const serviceId = decodeURIComponent(match.groups.serviceId);
  return { baseUrl: formatBaseUrl(target, match.groups.prefix || ""), serviceId };
}

export function parseFeatureLayerUrl(url: string): ParsedFeatureLayerUrl {
  const target = parseServiceUrl(url);
  const match = target.parsed.pathname.match(FEATURE_LAYER_PATH_RE);
  if (!match?.groups) {
    throw new Error("Invalid FeatureLayer URL. Expected .../rest/services/{serviceId}/FeatureServer/{layerId}");
  }
  const serviceId = decodeURIComponent(match.groups.serviceId);
  const layerId = Number.parseInt(match.groups.layerId, 10);
  if (Number.isNaN(layerId)) {
    throw new Error("FeatureLayer URL contains an invalid numeric layerId.");
  }
  return { baseUrl: formatBaseUrl(target, match.groups.prefix || ""), serviceId, layerId };
}

export function parseMapServiceUrl(url: string): ParsedMapServiceUrl {
  return parseNamedServiceUrl(
    url,
    MAP_SERVICE_PATH_RE,
    "Invalid MapServer URL. Expected .../rest/services/{serviceId}/MapServer",
  );
}

export function parseImageServiceUrl(url: string): ParsedMapServiceUrl {
  return parseNamedServiceUrl(
    url,
    IMAGE_SERVICE_PATH_RE,
    "Invalid ImageServer URL. Expected .../rest/services/{serviceId}/ImageServer",
  );
}
