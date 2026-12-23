import type { FeatureCollection, Geometry } from "geojson";
import { type RequestClientLike, sendClientJson } from "../client-request.js";
import { HonuaValidationError } from "../errors.js";
import { trimTrailingSlashes } from "../http.js";
import { moreRowsRemain } from "../page-signals.js";
import type { FilterExpr, HonuaClient, HonuaOptions } from "../types.js";

import { readFeatureJson } from "../feature-json.js";
import { compileODataFilter, rowToFeature } from "./codec.js";
export { compileODataFilter } from "./codec.js";

export type ODataClientLike = RequestClientLike;

export type ODataClientInput = string | HonuaClient | HonuaOptions | ODataClientLike;

export interface ODataQueryOptions {
  readonly basePath?: string;
  readonly filter?: string | FilterExpr;
  readonly select?: readonly string[];
  readonly orderBy?: string;
  readonly top?: number;
  readonly skip?: number;
  readonly count?: boolean;
  readonly geometryField?: string;
  readonly idField?: string;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ODataQueryResult<P extends Record<string, unknown> = Record<string, unknown>>
  extends FeatureCollection<Geometry | null, P> {
  readonly count?: number;
  readonly nextLink?: string;
  /** More matching rows remain on the server. */
  readonly truncated: boolean;
  readonly raw: Record<string, unknown>;
}

function buildODataPath(collectionName: string, options: ODataQueryOptions): string {
  const cleanName = collectionName.trim();
  if (!cleanName) throw new HonuaValidationError("collectionName must be a non-empty string");
  const params = new URLSearchParams();
  if (options.filter) {
    params.set("$filter", typeof options.filter === "string" ? options.filter : compileODataFilter(options.filter));
  }
  if (options.select?.length) params.set("$select", options.select.join(","));
  if (options.orderBy) params.set("$orderby", options.orderBy);
  if (options.top !== undefined) params.set("$top", String(options.top));
  if (options.skip !== undefined) params.set("$skip", String(options.skip));
  if (options.count) params.set("$count", "true");
  const basePath = trimTrailingSlashes(options.basePath ?? "/odata");
  const qs = params.toString();
  return `${basePath}/${encodeURIComponent(cleanName)}${qs ? `?${qs}` : ""}`;
}

/** Query an OData v4 spatial collection (`$filter`, `$select`, `$top`, `$skip`, `$count`) and return GeoJSON. */
export async function queryODataCollection<P extends Record<string, unknown> = Record<string, unknown>>(
  clientOrUrl: ODataClientInput,
  collectionName: string,
  options: ODataQueryOptions = {},
): Promise<ODataQueryResult<P>> {
  const path = buildODataPath(collectionName, options);
  const raw = await sendClientJson(clientOrUrl, path, {
    headers: options.headers,
    signal: options.signal,
    consume: readFeatureJson,
  });

  const rows = Array.isArray(raw.value) ? (raw.value as Record<string, unknown>[]) : [];
  const features = rows.map((row) => rowToFeature<P>(row, options.geometryField, options.idField));
  const count = typeof raw["@odata.count"] === "number" ? raw["@odata.count"] : undefined;
  const nextLink = typeof raw["@odata.nextLink"] === "string" ? raw["@odata.nextLink"] : undefined;

  return {
    type: "FeatureCollection",
    features,
    ...(count !== undefined ? { count } : {}),
    ...(nextLink ? { nextLink } : {}),
    truncated: moreRowsRemain(raw, { offset: options.skip, received: features.length, limit: options.top }),
    raw,
  };
}
