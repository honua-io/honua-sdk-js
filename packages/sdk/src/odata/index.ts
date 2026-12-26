/**
 * Query an OData v4 collection and write filters for it.
 * @packageDocumentation
 */

import type { BBox, FeatureCollection, Geometry } from "geojson";
import { bboxToGeometry } from "../bbox-geometry.js";
import { CRS84, declaredCrs } from "../crs.js";
import { HonuaValidationError } from "../errors.js";
import { clientTransport, trimTrailingSlashes } from "../http.js";
import { moreRowsRemain } from "../page-signals.js";
import { readReply } from "../server-reply.js";
import type { FilterExpr, HonuaClient } from "../types.js";
import { toWkt } from "../wkt.js";

import { parseFeatureJson } from "../feature-json.js";
import { compileODataFilter, requireProperty, rowToFeature } from "./codec.js";
export { compileODataFilter } from "./codec.js";

export interface ODataQueryOptions {
  readonly basePath?: string;
  readonly filter?: string | FilterExpr;
  readonly bbox?: BBox;
  readonly intersects?: Geometry;
  readonly select?: readonly string[];
  readonly orderBy?: string;
  readonly top?: number;
  readonly skip?: number;
  readonly count?: boolean;
  readonly geometryField?: string;
  readonly idField?: string;
  readonly signal?: AbortSignal;
}

export interface ODataQueryResult<P extends Record<string, unknown> = Record<string, unknown>>
  extends FeatureCollection<Geometry | null, P> {
  /** Coordinate system of the geometries. OData returns each layer in its own. */
  readonly crs: string;
  readonly count?: number;
  readonly nextLink?: string;
  /** More matching rows remain on the server. */
  readonly truncated: boolean;
  readonly raw: Record<string, unknown>;
}

function odataSpatialFilters(options: ODataQueryOptions): string[] {
  const shapes = [options.intersects, options.bbox && bboxToGeometry(options.bbox)].filter((s): s is Geometry => !!s);
  if (!shapes.length) return [];
  const field = requireProperty(options.geometryField ?? "Geometry");
  return shapes.map((shape) => `geo.intersects(${field},geography'SRID=4326;${toWkt(shape)}')`);
}

function buildODataPath(collectionName: string, options: ODataQueryOptions): string {
  const cleanName = collectionName.trim();
  if (!cleanName) throw new HonuaValidationError("collectionName must be a non-empty string");
  const params = new URLSearchParams();
  const attrFilter = options.filter
    ? typeof options.filter === "string"
      ? options.filter
      : compileODataFilter(options.filter)
    : undefined;
  const spatial = odataSpatialFilters(options);
  const wrappedAttr = attrFilter && spatial.length ? `(${attrFilter})` : attrFilter;
  const combined = [wrappedAttr, ...spatial].filter(Boolean).join(" and ");
  if (combined) params.set("$filter", combined);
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
  client: HonuaClient,
  collectionName: string,
  options: ODataQueryOptions = {},
): Promise<ODataQueryResult<P>> {
  const path = buildODataPath(collectionName, options);
  const raw = await clientTransport(client).request<Record<string, unknown>>(
    path,
    { headers: { Accept: "application/json" }, signal: options.signal },
    (response, request) => readReply(response, request, parseFeatureJson),
  );

  const rows = Array.isArray(raw.value) ? (raw.value as Record<string, unknown>[]) : [];
  const features = rows.map((row) => rowToFeature<P>(row, options.geometryField, options.idField));
  const count = typeof raw["@odata.count"] === "number" ? raw["@odata.count"] : undefined;
  const nextLink = typeof raw["@odata.nextLink"] === "string" ? raw["@odata.nextLink"] : undefined;

  return {
    type: "FeatureCollection",
    features,
    crs: declaredCrs(features.find(({ geometry }) => geometry)?.geometry) ?? CRS84,
    ...(count !== undefined ? { count } : {}),
    ...(nextLink ? { nextLink } : {}),
    truncated: moreRowsRemain(raw, { offset: options.skip, received: features.length, limit: options.top }),
    raw,
  };
}
