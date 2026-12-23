import type { BBox } from "geojson";
import { HonuaValidationError } from "../errors.js";
import { clientTransport, trimTrailingSlashes } from "../http.js";
import { parseBody, rejectFailure } from "../server-reply.js";
import type { HonuaClient } from "../types.js";

export interface CoverageRequestOptions {
  readonly basePath?: string;
  readonly signal?: AbortSignal;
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
  return `${trimTrailingSlashes(basePath)}/${encodeURIComponent(clean)}/coverage${suffix}`;
}

const COVERAGE_JSON = "application/prs.coverage+json, application/json";

/** Fetch OGC API Coverages metadata document for a collection. */
export async function getCoverageMetadata(
  client: HonuaClient,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  return clientTransport(client).json(coveragePath(collectionId, "", options.basePath), {
    headers: { Accept: COVERAGE_JSON },
    signal: options.signal,
  });
}

/** Fetch OGC API Coverages `domainset` (spatial/temporal axes and grid bounds). */
export async function getCoverageDomainSet(
  client: HonuaClient,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  return clientTransport(client).json(coveragePath(collectionId, "/domainset", options.basePath), {
    signal: options.signal,
  });
}

/** Fetch OGC API Coverages `rangetype` (band definitions, units, and data types). */
export async function getCoverageRangeType(
  client: HonuaClient,
  collectionId: string,
  options: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  return clientTransport(client).json(coveragePath(collectionId, "/rangetype", options.basePath), {
    signal: options.signal,
  });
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
  client: HonuaClient,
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
        : COVERAGE_JSON;
  return clientTransport(client).request(
    path,
    { headers: { Accept: accept }, signal: options.signal },
    async (response, request) => {
      const contentType = response.headers.get("content-type") ?? "";
      const data = await response.arrayBuffer();
      const body = /json|xml/.test(contentType) ? parseBody(new TextDecoder().decode(data)) : undefined;
      await rejectFailure(body, request);
      const json = body && typeof body === "object" ? { json: body as Record<string, unknown> } : {};
      return { url: response.url || path, contentType, data, ...json };
    },
  );
}
