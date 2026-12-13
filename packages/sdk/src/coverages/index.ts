import type { BBox } from "geojson";
import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { CLIENT_TRANSPORTS, createHttpTransport } from "../http.js";
import type { HonuaClient, HonuaOptions } from "../types.js";

export interface CoveragesClientLike {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export type CoveragesClientInput = HonuaClient | HonuaOptions | CoveragesClientLike;

export interface CoverageRequestOptions {
  readonly basePath?: string;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface CoverageSubsetOptions extends CoverageRequestOptions {
  readonly bbox?: BBox;
  readonly subset?:
    | Readonly<Record<string, readonly [number | string, number | string] | number | string>>
    | readonly string[];
  readonly properties?: readonly string[];
  readonly scaleFactor?: number;
  readonly format?: "covjson" | "geotiff" | "png" | string;
}

export interface CoverageSubsetResponse {
  readonly url: string;
  readonly contentType: string;
  readonly data: ArrayBuffer;
  readonly json?: Record<string, unknown>;
}

const DEFAULT_BASE_PATH = "/ogc/features/collections";

function coveragePath(collectionId: string, suffix: string, basePath = DEFAULT_BASE_PATH): string {
  const clean = collectionId.trim();
  if (!clean) throw new HonuaValidationError("collectionId must be a non-empty string");
  return `${basePath.replace(/\/+$/, "")}/${encodeURIComponent(clean)}/coverage${suffix}`;
}

async function requestCoverage(
  client: CoveragesClientInput,
  path: string,
  options: CoverageRequestOptions & { readonly accept?: string },
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(options.accept ? { Accept: options.accept } : {}),
    ...options.headers,
  };
  const custom = client as CoveragesClientLike;
  if (typeof custom.request === "function") {
    const base = (custom.baseUrl ?? custom.url ?? "").replace(/\/+$/, "");
    const url = base ? `${base}${path}` : path;
    const res = await custom.request(url, {
      method: "GET",
      headers: { ...custom.headers, ...headers },
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
    return res;
  }
  const transport = CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
  return transport.request(path, { method: "GET", headers, signal: options.signal });
}

/** Fetch OGC API Coverages metadata document for a collection. */
export async function getCoverageMetadata(
  client: CoveragesClientInput,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  const res = await requestCoverage(client, coveragePath(collectionId, "", options.basePath), {
    ...options,
    accept: "application/prs.coverage+json, application/json",
  });
  return (await res.json()) as Record<string, unknown>;
}

/** Fetch OGC API Coverages `domainset` (spatial/temporal axes and grid bounds). */
export async function getCoverageDomainSet(
  client: CoveragesClientInput,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  const res = await requestCoverage(client, coveragePath(collectionId, "/domainset", options.basePath), {
    ...options,
    accept: "application/json",
  });
  return (await res.json()) as Record<string, unknown>;
}

/** Fetch OGC API Coverages `rangetype` (band definitions, units, and data types). */
export async function getCoverageRangeType(
  client: CoveragesClientInput,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  const res = await requestCoverage(client, coveragePath(collectionId, "/rangetype", options.basePath), {
    ...options,
    accept: "application/json",
  });
  return (await res.json()) as Record<string, unknown>;
}

function serializeSubsets(subset: CoverageSubsetOptions["subset"]): string | undefined {
  if (!subset) return undefined;
  if (Array.isArray(subset)) return subset.join(",") || undefined;
  const parts = Object.entries(subset).map(([axis, val]) =>
    Array.isArray(val) ? `${axis}(${val[0]}:${val[1]})` : `${axis}(${val})`,
  );
  return parts.join(",") || undefined;
}

/** Fetch a spatial/band subset from an OGC API Coverages endpoint (CoverageJSON, GeoTIFF, or PNG). */
export async function fetchCoverageSubset(
  client: CoveragesClientInput,
  collectionId: string,
  options: CoverageSubsetOptions = {},
): Promise<CoverageSubsetResponse> {
  const params = new URLSearchParams();
  if (options.bbox) params.set("bbox", options.bbox.join(","));
  const sub = serializeSubsets(options.subset);
  if (sub) params.set("subset", sub);
  if (options.properties?.length) params.set("properties", options.properties.join(","));
  if (options.scaleFactor !== undefined) params.set("scale-factor", String(options.scaleFactor));
  if (options.format) params.set("f", options.format);
  const qs = params.toString();
  const path = `${coveragePath(collectionId, "", options.basePath)}${qs ? `?${qs}` : ""}`;
  const accept =
    options.format === "geotiff"
      ? "image/tiff; application=geotiff"
      : options.format === "png"
        ? "image/png"
        : "application/prs.coverage+json, application/json";
  const res = await requestCoverage(client, path, { ...options, accept });
  const contentType = res.headers.get("content-type") ?? "";
  const data = await res.arrayBuffer();
  let json: Record<string, unknown> | undefined;
  if (contentType.includes("json")) {
    try {
      json = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>;
    } catch {
      // Preserve raw bytes if server sent non-JSON content with a JSON header.
    }
  }
  return { url: res.url || path, contentType, data, ...(json ? { json } : {}) };
}
