import { create } from "@bufbuild/protobuf";
import {
  type ApplyEditsRequest as ApplyEditsMessage,
  ApplyEditsRequestSchema,
  type ApplyEditsResponse,
  ApplyServiceEditsRequestSchema,
  type ApplyServiceEditsResponse,
  type AttributeValue,
  AttributeValueSchema,
  type EditResult,
  FeatureSchema,
  type Feature as ProtoFeature,
} from "../gen/geospatial/v1/index.js";
import { HonuaCapabilityNotSupportedError, HonuaGrpcError } from "./errors.js";
import { toProtoGeometry } from "./grpc-geometry-input.js";
import { toProtoObjectId, toSafeNumberOrString } from "./grpc-int64.js";
import { GRPC_FAILED_PRECONDITION, GRPC_INTERNAL, GRPC_UNKNOWN } from "./grpc-status.js";
import { assertServiceLayerOrder } from "./service-edit-layers.js";
import type {
  ApplyEditsRequest,
  ApplyServiceEditsRequest,
  GrpcPreciseAttributeType,
  HonuaApplyEditsResponse,
  HonuaApplyServiceEditsResponse,
  HonuaEditResult,
  HonuaFeature,
} from "./types.js";

/** Encode native edits without metadata requests or a REST fallback. */
export function toProtoApplyEditsRequest(request: ApplyEditsRequest) {
  const useGlobalIds = request.useGlobalIds === true;
  const deletes = typeof request.deletes === "string" ? request.deletes.split(",") : [...(request.deletes ?? [])];
  return create(ApplyEditsRequestSchema, {
    serviceId: request.serviceId,
    layerId: request.layerId,
    adds: (request.adds ?? []).map((input) => encodeAdd(input, request)),
    updates: (request.updates ?? []).map((input) => encodeUpdate(input, request)),
    ...(useGlobalIds
      ? { useGlobalIds: true, deleteGlobalIds: deletes.map((id) => toWireGlobalId(String(id).trim())) }
      : { deletes: deletes.map(editObjectId) }),
    rollbackOnFailure: request.rollbackOnFailure ?? true,
    idempotencyKey: request.idempotencyKey ?? "",
  });
}

function encodeFeature(input: HonuaFeature, request: ApplyEditsRequest): ProtoFeature {
  if (input.geometry?.spatialReference != null) {
    throw new Error(
      "gRPC edit geometry must use layer coordinates without spatialReference; reprojection is unavailable.",
    );
  }
  const attributes = Object.fromEntries(
    Object.entries(input.attributes).map(([key, value]) => [
      key,
      toEditAttribute(value, preciseType(request.attributeTypes, key)),
    ]),
  );
  return create(FeatureSchema, {
    attributes,
    ...(input.geometry == null ? {} : { geometry: toProtoGeometry({ ...input.geometry }).geometry }),
  });
}

/**
 * Adds send an explicit `globalId` as `Feature.global_id`. In integer mode a global ID that is
 * only an attribute stays an attribute, which servers before geospatial-grpc 1.2 also store.
 */
function encodeAdd(input: HonuaFeature, request: ApplyEditsRequest): ProtoFeature {
  if (input.globalId === undefined && request.useGlobalIds !== true) return encodeFeature(input, request);
  const { feature, globalId } = liftGlobalId(input, request.globalIdField);
  const encoded = encodeFeature(feature, request);
  if (globalId !== undefined) encoded.globalId = globalId;
  return encoded;
}

function encodeUpdate(input: HonuaFeature, request: ApplyEditsRequest): ProtoFeature {
  if (input.geometry === null) {
    throw new HonuaCapabilityNotSupportedError("clearGeometry", "grpc", `${request.serviceId}/${request.layerId}`);
  }
  if (request.useGlobalIds !== true && hasExplicitGlobalId(input)) {
    throw new HonuaCapabilityNotSupportedError("globalId", "grpc", `${request.serviceId}/${request.layerId}`);
  }
  if (request.useGlobalIds === true) {
    const encoded = encodeAdd(input, request);
    if (!encoded.globalId) {
      throw new Error("gRPC global-ID updates need globalId or a global ID in the globalIdField attribute.");
    }
    return encoded;
  }
  // Integer mode never sends Feature.global_id: it is a selector only with useGlobalIds.
  const encoded = encodeFeature(input, request);
  const idField =
    (request.objectIdField && request.objectIdField in input.attributes ? request.objectIdField : undefined) ??
    Object.keys(input.attributes).find((key) => key.toLowerCase() === "objectid") ??
    Object.keys(input.attributes).find((key) => key.toLowerCase() === "id");
  const id = idField === undefined ? undefined : input.attributes[idField];
  encoded.id = id === undefined || id === null ? 0n : editObjectId(id);
  if (idField !== undefined) delete encoded.attributes[idField];
  return encoded;
}

const UUID_PATTERN = /^\{?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}?$/i;

/** Normalise a global ID to the wire form: lowercase, hyphenated, no braces. */
export function toWireGlobalId(value: string): string {
  const match = UUID_PATTERN.exec(value);
  if (!match?.[1]) throw new Error(`gRPC global IDs must be UUIDs; received "${value}".`);
  return match[1].toLowerCase();
}

function hasExplicitGlobalId(input: HonuaFeature): boolean {
  return input.globalId !== undefined;
}

/** Take the global ID from `globalId` or the global-ID attribute, removing that attribute. */
function liftGlobalId(input: HonuaFeature, field: string | undefined): { feature: HonuaFeature; globalId?: string } {
  const key = field
    ? Object.keys(input.attributes).find((name) => name.toLowerCase() === field.toLowerCase())
    : undefined;
  const raw = input.globalId ?? (key === undefined ? undefined : input.attributes[key]);
  const attributes =
    key === undefined
      ? input.attributes
      : Object.fromEntries(Object.entries(input.attributes).filter(([name]) => name !== key));
  const feature = { ...input, attributes };
  if (raw === undefined || raw === null || raw === "") return { feature };
  if (typeof raw !== "string") throw new Error("gRPC global IDs must be UUID strings.");
  return { feature, globalId: toWireGlobalId(raw.trim()) };
}

function preciseType(types: ApplyEditsRequest["attributeTypes"], key: string): GrpcPreciseAttributeType | undefined {
  if (!types) return undefined;
  if (Object.hasOwn(types, key)) return types[key];
  const lowered = key.toLowerCase();
  const match = Object.keys(types).find((name) => name.toLowerCase() === lowered);
  return match === undefined ? undefined : types[match];
}

function editObjectId(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) return toProtoObjectId(String(value));
  if (typeof value === "string" || typeof value === "bigint") return toProtoObjectId(String(value));
  throw new Error("gRPC edit object IDs must be safe integers or int64 decimal strings.");
}

type PreciseTextType = Exclude<GrpcPreciseAttributeType, "json">;

const PRECISE_PATTERNS: Record<PreciseTextType, RegExp> = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^\d{2}:\d{2}:\d{2}(\.\d{1,7})?$/,
  "timestamp-offset": /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?(Z|[+-]\d{2}:\d{2})$/,
  decimal: /^-?(0|[1-9]\d*)(\.\d+)?$/,
};

const PRECISE_CASES = {
  date: "dateValue",
  time: "timeValue",
  "timestamp-offset": "timestampOffsetValue",
  decimal: "decimalValue",
} as const;

/** Encode a declared date, time, offset timestamp or decimal without losing precision. */
function toPreciseAttribute(value: unknown, type: PreciseTextType): AttributeValue["value"] | undefined {
  let text: string;
  if (typeof value === "string") text = value;
  else if (type === "decimal" && (typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value)))) {
    text = String(value);
  } else if (type === "timestamp-offset" && value instanceof Date && Number.isFinite(value.getTime())) {
    text = value.toISOString();
  } else {
    // Null and other non-string values keep their ordinary encoding.
    return undefined;
  }
  if (!PRECISE_PATTERNS[type].test(text)) {
    // A JS number String() writes in exponent form keeps its ordinary double encoding.
    if (typeof value === "number") return undefined;
    throw new Error(`Invalid gRPC ${type} edit attribute "${text}".`);
  }
  return { case: PRECISE_CASES[type], value: text };
}

function toEditAttribute(value: unknown, type?: GrpcPreciseAttributeType): AttributeValue {
  const attribute = create(AttributeValueSchema);
  const precise = type === undefined || type === "json" ? undefined : toPreciseAttribute(value, type);
  if (precise !== undefined) attribute.value = precise;
  else if (value === null) attribute.value = { case: "nullValue", value: 0 };
  else if (type === "json" || isJsonContainer(value)) attribute.value = { case: "jsonValue", value: toJsonText(value) };
  else if (typeof value === "string") attribute.value = { case: "stringValue", value };
  else if (typeof value === "boolean") attribute.value = { case: "boolValue", value };
  else if (typeof value === "bigint") attribute.value = { case: "int64Value", value: toProtoObjectId(String(value)) };
  else if (value instanceof Uint8Array) attribute.value = { case: "bytesValue", value };
  else if (value instanceof Date && Number.isFinite(value.getTime())) {
    attribute.value = { case: "datetimeValue", value: BigInt(value.getTime()) };
  } else if (typeof value === "number" && Number.isFinite(value)) {
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new Error("Unsafe integer edit attribute; use bigint for exact int64 values.");
    }
    attribute.value = Number.isInteger(value)
      ? { case: "int64Value", value: BigInt(value) }
      : { case: "doubleValue", value };
  } else {
    throw new Error("Unsupported gRPC edit attribute; use a scalar, Date, Uint8Array, JSON object or array, or null.");
  }
  return attribute;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonContainer(value: unknown): boolean {
  return Array.isArray(value) || isPlainObject(value);
}

function isLosslessJson(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isLosslessJson);
  if (isPlainObject(value))
    return Object.values(value).every((member) => member === undefined || isLosslessJson(member));
  return false;
}

function toJsonText(value: unknown): string {
  if (!isLosslessJson(value)) {
    throw new Error(
      "gRPC JSON edit attribute is not a JSON value; use null, strings, booleans, finite numbers, arrays and plain objects.",
    );
  }
  return JSON.stringify(value);
}

/**
 * Decode an ApplyEdits response. With `sent`, a success that drops a sent global ID
 * on an add, update or delete is refused: a server older than geospatial-grpc 1.2
 * ignores those fields and would otherwise report success.
 */
export function fromProtoApplyEditsResponse(
  response: ApplyEditsResponse,
  sent?: Pick<ApplyEditsMessage, "useGlobalIds" | "deleteGlobalIds" | "adds" | "updates">,
): HonuaApplyEditsResponse {
  if (sent && !response.error && globalIdsIgnored(sent, response)) {
    throw globalIdsIgnoredError(decodeOutcomes(response), "it predates geospatial-grpc 1.2");
  }
  const outcomes = decodeOutcomes(response);
  if (response.error) {
    throw new HonuaGrpcError(GRPC_UNKNOWN, response.error.message, { ...response.error, ...outcomes });
  }
  return outcomes;
}

/**
 * Servers before geospatial-grpc 1.2 drop the unknown global-ID fields: delete selectors yield
 * no results, and successful rows sent with `Feature.global_id` come back without one.
 */
function globalIdsIgnored(
  sent: Pick<ApplyEditsMessage, "useGlobalIds" | "deleteGlobalIds" | "adds" | "updates">,
  response: ApplyEditsResponse,
): boolean {
  const unechoed = (features: readonly ProtoFeature[], results: readonly EditResult[]) =>
    features.some((feature, index) => {
      const result = results[index];
      return feature.globalId.length > 0 && result?.success === true && result.globalId.length === 0;
    });
  return (
    (sent.useGlobalIds && response.deleteResults.length !== sent.deleteGlobalIds.length) ||
    unechoed(sent.adds, response.addResults) ||
    unechoed(sent.updates, response.updateResults)
  );
}

/** Global IDs were dropped by the server; other rows in the batch may have committed. */
function globalIdsIgnoredError(details: unknown, reason: string): HonuaGrpcError {
  return new HonuaGrpcError(
    GRPC_FAILED_PRECONDITION,
    `The server ignored global IDs in this batch (${reason}); other edits in this batch may have been committed, see details.`,
    details,
  );
}

function decodeOutcomes(response: ApplyEditsResponse) {
  const result = (entry: EditResult): HonuaEditResult => ({
    objectId: toSafeNumberOrString(entry.objectId),
    ...(entry.globalId ? { globalId: entry.globalId } : {}),
    success: entry.success,
    ...(entry.error ? { error: { code: entry.error.code, description: entry.error.message } } : {}),
  });
  return {
    addResults: response.addResults.map(result),
    updateResults: response.updateResults.map(result),
    deleteResults: response.deleteResults.map(result),
  };
}

/** Encode multi-layer edits with the same per-layer rules as `toProtoApplyEditsRequest`. */
export function toProtoApplyServiceEditsRequest(request: ApplyServiceEditsRequest) {
  return create(ApplyServiceEditsRequestSchema, {
    serviceId: request.serviceId,
    edits: request.edits.map((layer) => {
      const encoded = toProtoApplyEditsRequest({ ...layer, serviceId: request.serviceId });
      return {
        layerId: layer.layerId,
        adds: encoded.adds,
        updates: encoded.updates,
        deletes: encoded.deletes,
        useGlobalIds: encoded.useGlobalIds,
        deleteGlobalIds: encoded.deleteGlobalIds,
      };
    }),
    rollbackOnFailure: request.rollbackOnFailure ?? true,
    idempotencyKey: request.idempotencyKey ?? "",
  });
}

/**
 * Decode per-layer results. A layer's own error stays on that layer; a global error (the
 * transaction failed, and with rollback nothing committed) throws with every layer attached.
 */
export function fromProtoApplyServiceEditsResponse(
  response: ApplyServiceEditsResponse,
  sent: Pick<ReturnType<typeof toProtoApplyServiceEditsRequest>, "edits">,
): HonuaApplyServiceEditsResponse {
  const decoded = {
    layers: response.results.map((entry) => ({
      layerId: entry.layerId,
      ...(entry.results ? decodeOutcomes(entry.results) : { addResults: [], updateResults: [], deleteResults: [] }),
      ...(entry.results?.error
        ? { error: { code: entry.results.error.code, description: entry.results.error.message } }
        : {}),
    })),
  };
  if (response.error) {
    throw new HonuaGrpcError(GRPC_UNKNOWN, response.error.message, { ...response.error, ...decoded });
  }
  assertServiceLayerOrder(sent.edits, response.results);
  if (response.results.some((entry, index) => resultsIncomplete(sent.edits[index], entry.results))) {
    throw new HonuaGrpcError(GRPC_INTERNAL, "ApplyServiceEdits omitted results for edits it was sent.", decoded);
  }
  const ignored = response.results.some((entry, index) => {
    const layer = sent.edits[index];
    return (
      layer !== undefined &&
      entry.results !== undefined &&
      !entry.results.error &&
      globalIdsIgnored(layer, entry.results)
    );
  });
  if (ignored) {
    throw globalIdsIgnoredError(decoded, "the server did not echo them");
  }
  return decoded;
}

/** Every sent edit has a result unless its layer failed as a whole (a layer error). */
function resultsIncomplete(
  sent: Pick<ApplyEditsMessage, "adds" | "updates" | "deletes" | "deleteGlobalIds"> | undefined,
  results: ApplyEditsResponse | undefined,
): boolean {
  if (!sent || results?.error) return false;
  const deletes = sent.deletes.length + sent.deleteGlobalIds.length;
  if (!results) return sent.adds.length + sent.updates.length + deletes > 0;
  return (
    results.addResults.length !== sent.adds.length ||
    results.updateResults.length !== sent.updates.length ||
    (deletes > 0 && results.deleteResults.length !== deletes)
  );
}
