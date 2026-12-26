/**
 * Read metadata, schema and subsets from an OGC API Coverages service.
 * @packageDocumentation
 */

import type { BBox } from "geojson";
import { HonuaError, HonuaValidationError } from "../errors.js";
import { clientTransport, trimTrailingSlashes } from "../http.js";
import { readData } from "../server-reply.js";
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

const DEFAULT_BASE_PATH = "/ogc/coverages/collections";

function coveragePath(collectionId: string, operation: string, basePath = DEFAULT_BASE_PATH): string {
  const clean = collectionId.trim();
  if (!clean) throw new HonuaValidationError("collectionId must be a non-empty string");
  return `${trimTrailingSlashes(basePath)}/${encodeURIComponent(clean)}${operation}`;
}

const COVERAGE_JSON = "application/prs.coverage+json, application/json";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertObjectReply(value: unknown, url: string, label: string): Record<string, unknown> {
  if (isPlainRecord(value)) return value;
  throw new HonuaError(`Unexpected ${label} reply from ${url}: expected a JSON object`, {
    code: "honua.coverage.invalid_reply",
    url,
  });
}

interface SubsetReplyMeta {
  readonly contentType: string;
  readonly body: unknown;
  readonly url: string;
}

function validateSubsetReply(
  format: CoverageSubsetOptions["format"],
  { contentType, body, url }: SubsetReplyMeta,
): Record<string, unknown> | undefined {
  const normalizedType = contentType.toLowerCase();
  const normalizedFormat = format?.toLowerCase();
  if (normalizedFormat === "geotiff" || normalizedFormat === "png") {
    if (normalizedType.includes("text/html") || normalizedType.includes("json")) {
      throw new HonuaError(`Unexpected coverage ${format} reply (${contentType || "unknown"}) from ${url}`, {
        code: "honua.coverage.invalid_reply",
        url,
      });
    }
    return isPlainRecord(body) ? body : undefined;
  }
  return assertObjectReply(body, url, "coverage subset");
}

/** Describe a coverage: its title, extent and links. */
export async function getCoverageMetadata(
  client: HonuaClient,
  collectionId: string,
  { basePath, signal }: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  const path = coveragePath(collectionId, "", basePath);
  const body = await clientTransport(client).json<unknown>(path, { signal });
  return assertObjectReply(body, path, "coverage metadata");
}

/** Describe the bands of a coverage as a JSON schema. */
export async function getCoverageSchema(
  client: HonuaClient,
  collectionId: string,
  { basePath, signal }: CoverageRequestOptions = {},
): Promise<Record<string, unknown>> {
  const path = coveragePath(collectionId, "/schema", basePath);
  const body = await clientTransport(client).json<unknown>(path, { signal });
  return assertObjectReply(body, path, "coverage schema");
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
  if (options.scaleFactor !== undefined) {
    if (!Number.isFinite(options.scaleFactor) || options.scaleFactor <= 0) {
      throw new HonuaValidationError("scaleFactor must be a finite positive number");
    }
    params.set("scale-factor", String(options.scaleFactor));
  }
  const normalizedFormat = options.format?.toLowerCase();
  if (options.format) params.set("f", options.format);
  const qs = params.toString();
  const path = `${coveragePath(collectionId, "/coverage", options.basePath)}${qs ? `?${qs}` : ""}`;
  const accept =
    normalizedFormat === "geotiff"
      ? "image/tiff; application=geotiff"
      : normalizedFormat === "png"
        ? "image/png"
        : COVERAGE_JSON;
  return clientTransport(client).request(
    path,
    { headers: { Accept: accept }, signal: options.signal },
    async (response, request) => {
      const contentType = response.headers.get("content-type") ?? "";
      const url = response.url || path;
      const { data, body } = await readData(response, request);
      const parsed = validateSubsetReply(options.format, { contentType, body, url });
      const json = parsed ? { json: parsed } : {};
      return { url, contentType, data, ...json };
    },
  );
}
