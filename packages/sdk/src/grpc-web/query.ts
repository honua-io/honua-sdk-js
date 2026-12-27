import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import type { AttributeValue } from "@honua/geospatial-grpc/geospatial/v1/common_pb.js";
import {
  QueryFeaturesRequestSchema,
  type QueryFeaturesResponse,
  QueryFeaturesResponseSchema,
} from "@honua/geospatial-grpc/geospatial/v1/feature_service_pb.js";
import type {
  CoordinateSequence,
  Feature as WireFeature,
  Geometry as WireGeometry,
} from "@honua/geospatial-grpc/geospatial/v1/spatial_types_pb.js";
import type { BBox, Feature, Geometry } from "geojson";
import { cellValue, instantText, utcText } from "../cell-value.js";
import { crsName, declaredCrs, requestedEpsg, resultCrs } from "../crs.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, isHonuaError } from "../errors.js";
import { readPartPages, splitLongList, splitMatches, sumParts, unionBBox } from "../list-parts.js";
import { splitObjectIds } from "../object-id-list.js";
import { moreRowsRemain } from "../page-signals.js";
import { loadOnce } from "../page-tracker.js";
import { makeQueryResult } from "../protocols-result.js";
import { buildWhereClause } from "../protocols.js";
import { onGlobe } from "../query/on-globe.js";
import { requirePageBounds } from "../query/page-bounds.js";
import type { HonuaQuery, QueryResult } from "../types.js";
import type { GrpcContext } from "./source.js";
export { applyGrpcEdits } from "./edits.js";
import { spatialFilter } from "./spatial-filter.js";
import { sendUnary } from "./unary.js";

const INVALID_ARGUMENT = "honua.grpc.3";

function position({ x, y, z }: { x: number; y: number; z?: number }) {
  return z === undefined ? [x, y] : [x, y, z];
}

function path(sequence: CoordinateSequence) {
  if (sequence.deltaCoords.length || sequence.ordinates.length)
    throw new HonuaValidationError("Unexpected packed gRPC coordinates");
  return sequence.coords.map(position);
}

function toGeometry(geometry?: WireGeometry): Geometry | null {
  const shape = geometry?.shape;
  switch (shape?.case) {
    case "point":
      return { type: "Point", coordinates: position(shape.value) };
    case "multiPoint":
      return { type: "MultiPoint", coordinates: shape.value.points.map(position) };
    case "polyline": {
      const coordinates = shape.value.paths.map(path);
      return coordinates.length === 1
        ? { type: "LineString", coordinates: coordinates[0] }
        : { type: "MultiLineString", coordinates };
    }
    case "polygon":
      return { type: "Polygon", coordinates: shape.value.rings.map(path) };
    case "multiPolygon":
      return { type: "MultiPolygon", coordinates: shape.value.polygons.map((p) => p.rings.map(path)) };
    default:
      return null;
  }
}

function attribute({ value: { case: kind, value } }: AttributeValue): unknown {
  if (kind === "nullValue") return null;
  if (kind === "datetimeValue") return instantText(Number(value));
  if (kind === "timestampOffsetValue") return utcText(value);
  return cellValue(value);
}

function toFeature<P extends Record<string, unknown>>(wire: WireFeature): Feature<Geometry | null, P> {
  const properties = Object.fromEntries(Object.entries(wire.attributes).map(([key, value]) => [key, attribute(value)]));
  return {
    type: "Feature",
    id: cellValue(wire.id) as number | string,
    properties: properties as P,
    geometry: toGeometry(wire.geometry),
  };
}

type Mode = "query" | "count" | "extent";

/** Learn the largest page after the server refused a larger one. */
async function exceedsPageLimit(limit: number, error: unknown, { describe, pageLimit }: GrpcContext) {
  if (!isHonuaError(error) || error.code !== INVALID_ARGUMENT || pageLimit.maximum !== undefined) return false;
  const { rowLimit = 0 } = (await describe().catch(() => undefined)) ?? {};
  if (rowLimit > 0) pageLimit.maximum = rowLimit;
  return rowLimit > 0 && limit > rowLimit;
}

/** Read one page, no larger than the server allows. */
async function sendPage(query: HonuaQuery, ctx: GrpcContext): Promise<QueryFeaturesResponse> {
  const { limit } = query;
  const { maximum = limit } = ctx.pageLimit;
  if (limit === undefined || maximum === undefined) return send(query, ctx, "query");
  try {
    return await send({ ...query, limit: Math.min(limit, maximum) }, ctx, "query");
  } catch (error) {
    if (await exceedsPageLimit(limit, error, ctx)) return sendPage(query, ctx);
    throw error;
  }
}

async function send(query: HonuaQuery, ctx: GrpcContext, mode: Mode) {
  if (query.time) throw new HonuaCapabilityNotSupportedError("time", "grpc", ctx.id);
  const readField = async () => ctx.options.objectIdField ?? (await ctx.describe()).objectIdField;
  const { query: conditions, ids } = await splitObjectIds(query, readField);
  const {
    layer: { serviceId, layerId, baseUrl },
    transport,
    options,
  } = ctx;
  const request = create(QueryFeaturesRequestSchema, {
    serviceId,
    layerId,
    where: buildWhereClause(conditions, "sql") ?? "",
    objectIds: ids.map(BigInt),
    spatialFilter: spatialFilter(query, ctx.id),
    orderBy: query.orderBy?.map(({ field, dir = "asc" }) => `${field} ${dir.toUpperCase()}`).join(","),
    outFields: [...(query.fields ?? [])],
    outSr: { wkid: requestedEpsg(query) },
    returnGeometry: mode === "query" && query.includeGeometry !== false,
    resultOffsetLong: BigInt(query.offset ?? 0),
    resultRecordCountLong: BigInt(query.limit ?? 0),
    returnCountOnly: mode === "count",
    returnExtentOnly: mode === "extent",
  });
  const response = await sendUnary(transport, `${baseUrl}/geospatial.v1.FeatureService/QueryFeatures`, {
    data: toBinary(QueryFeaturesRequestSchema, request),
    signal: ctx.signal ?? options.signal,
    headers: options.headers,
    retries: transport.retries,
  });
  if (response.messages.length !== 1) throw new HonuaValidationError("Expected one gRPC-Web response message");
  return fromBinary(QueryFeaturesResponseSchema, response.data);
}

export async function queryFeatures<P extends Record<string, unknown>>(query: HonuaQuery, ctx: GrpcContext) {
  requirePageBounds(query);
  return readPartPages<P>(splitLongList(onGlobe(query), "grpc"), (part) => readFeatures<P>(part, ctx));
}

async function readFeatures<P extends Record<string, unknown>>(
  query: HonuaQuery,
  ctx: GrpcContext,
): Promise<QueryResult<P>> {
  const pushdown = Object.keys(query).filter((k) => query[k as keyof HonuaQuery] !== undefined);
  const meta = { sourceId: ctx.id, protocol: "grpc" as const, start: performance.now(), pushdown };
  if (query.limit === 0)
    return makeQueryResult<P>({ ...meta, crs: crsName(requestedEpsg(query)) }, { features: [], truncated: false });
  const response = await sendPage(query, ctx);
  const crs = resultCrs(query, { protocol: "grpc", id: ctx.id }, declaredCrs(response));
  const features = response.features.map(toFeature<P>);
  const truncated = moreRowsRemain({ exceededTransferLimit: response.exceededTransferLimit });
  if (truncated && !features.length) throw new HonuaValidationError("Pagination did not advance");
  const nextOffset = truncated ? (query.offset ?? 0) + features.length : undefined;
  const page = makeQueryResult({ ...meta, crs }, { features, truncated, nextOffset });
  if (!truncated) return page;
  return { ...page, nextPage: loadOnce(() => readFeatures<P>({ ...query, offset: nextOffset }, ctx)) };
}

export const countFeatures = (query: HonuaQuery, ctx: GrpcContext): Promise<number> =>
  sumParts(splitMatches(onGlobe(query), "grpc"), (part) => countRows(part, ctx));

async function countRows(query: HonuaQuery, ctx: GrpcContext) {
  const { count } = await send(query, ctx, "count");
  if (count < 0n || !Number.isSafeInteger(Number(count)))
    throw new HonuaValidationError("gRPC count outside safe integer range");
  return Number(count);
}

export async function featureExtent(query: HonuaQuery, ctx: GrpcContext): Promise<BBox | null> {
  let bbox: BBox | null = null;
  for (const part of splitMatches(onGlobe(query), "grpc")) {
    const { extent } = await send(part, ctx, "extent");
    bbox = unionBBox(bbox, extent ? [extent.xmin, extent.ymin, extent.xmax, extent.ymax] : null);
  }
  return bbox;
}
