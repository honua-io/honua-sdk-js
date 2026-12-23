import { HonuaValidationError } from "./errors.js";
import type { HttpTransport } from "./http.js";
import type { SourceLocator, SourceProtocol, StreamOptions } from "./types.js";

type LayerLocator = Extract<SourceLocator, { readonly service: string }>;

function serviceLayerIndex(layer: number | string): number {
  const index = Number(layer);
  if (!/^\d+$/.test(String(layer)) || !Number.isInteger(index) || index > 2147483647) {
    throw new HonuaValidationError("Expected a non-negative service layer index");
  }
  return index;
}

export function resolveLayer(locator: LayerLocator, transport: HttpTransport, override?: SourceProtocol) {
  const { service, layer } = locator;
  if (!transport.baseUrl) {
    throw new HonuaValidationError(
      `Cannot open layer "${service}/${layer}" without configuring baseUrl/url on createHonua()`,
    );
  }
  if (!service.trim() || service === "." || service === "..") throw new HonuaValidationError("Expected a service name");
  const selected = locator.protocol ?? override;
  const protocol = selected && selected !== "auto" ? selected : transport.defaultLayerProtocol;
  const name = encodeURIComponent(service);
  if (protocol !== "grpc" && protocol !== "geoservices") {
    throw new HonuaValidationError(`Use a URL locator for protocol '${protocol}'`);
  }
  const index = serviceLayerIndex(layer);
  return {
    url: transport.resolveUrl(`rest/services/${name}/FeatureServer/${index}`),
    protocol,
    id: `${service}:${index}`,
  };
}

/** Where the server of a feature layer sends its changes. */
export function streamAddress(url: string, { snapshot }: Pick<StreamOptions, "snapshot">): string | undefined {
  const layer = layerAddress(url);
  if (!layer) return undefined;
  const params = new URLSearchParams({ serviceId: layer.serviceId, layers: String(layer.layerId) });
  if (snapshot) params.set("mode", "snapshot-then-delta");
  return `${layer.baseUrl}/api/v1/streaming/features?${params}`;
}

export function layerAddress(url: string) {
  const parsed = new URL(url, "https://local.invalid");
  const match = /\/rest\/services\/([^/]+)\/(?:FeatureServer|MapServer)\/(\d+)\/?$/i.exec(parsed.pathname);
  if (!match) return;
  const serviceId = decodeURIComponent(match[1]);
  const layerId = serviceLayerIndex(match[2]);
  return {
    serviceId,
    layerId,
    id: `${serviceId}:${layerId}`,
    baseUrl: (/^https?:/i.test(url) ? parsed.origin : "") + parsed.pathname.slice(0, match.index),
  };
}
