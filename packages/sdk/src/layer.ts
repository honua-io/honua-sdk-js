import { HonuaValidationError } from "./errors.js";
import type { HttpTransport } from "./http.js";
import type { SourceLocator, SourceProtocol } from "./types.js";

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
  if (protocol === "honua") {
    if (!String(layer).trim() || layer === "." || layer === "..")
      throw new HonuaValidationError("Expected a layer name");
    return {
      url: transport.resolveUrl(`layers/${name}/${encodeURIComponent(String(layer))}`),
      protocol,
      id: `${service}:${layer}`,
    };
  }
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

export function layerAddress(url: string) {
  const parsed = new URL(url, "https://local.invalid");
  const match = /\/(?:rest\/services\/([^/]+)\/(?:FeatureServer|MapServer)|layers\/([^/]+))\/(\d+)\/?$/i.exec(
    parsed.pathname,
  );
  if (!match) return;
  const serviceId = decodeURIComponent(match[1] ?? match[2]);
  const layerId = serviceLayerIndex(match[3]);
  return {
    serviceId,
    layerId,
    id: `${serviceId}:${layerId}`,
    baseUrl: (/^https?:/i.test(url) ? parsed.origin : "") + parsed.pathname.slice(0, match.index),
  };
}
