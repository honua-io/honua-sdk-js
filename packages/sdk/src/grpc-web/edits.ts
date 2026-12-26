import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { type AttributeValueSchema, NullValue } from "@honua/geospatial-grpc/geospatial/v1/common_pb.js";
import {
  ApplyEditsRequestSchema,
  ApplyEditsResponseSchema,
  type EditResult as WireEditResult,
} from "@honua/geospatial-grpc/geospatial/v1/feature_service_pb.js";
import type { FeatureSchema } from "@honua/geospatial-grpc/geospatial/v1/spatial_types_pb.js";
import type { Feature, Geometry } from "geojson";
import { cellValue } from "../cell-value.js";
import { indeterminateEditError, isLostReply, verifyReceipt } from "../edit-receipts.js";
import { HonuaError, HonuaValidationError } from "../errors.js";
import type { EditItemResult, EditOptions, EditResult, FeatureEdits, FeatureUpdate } from "../types.js";
import type { GrpcContext } from "./source.js";
import { wireShape } from "./spatial-filter.js";
import { type GrpcWebUnaryResult, sendUnary } from "./unary.js";

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const UNSET_FEATURE_ID = 0n;

function toBigIntId(raw: string | number | undefined, role: string): bigint {
  if (typeof raw === "number" && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) return BigInt(raw.trim());
  throw new HonuaValidationError(`gRPC-Web ${role} requires an integer feature id`);
}

function toAttributeValue(value: unknown): MessageInitShape<typeof AttributeValueSchema> {
  if (value === null || value === undefined) return { value: { case: "nullValue", value: NullValue.NULL_VALUE } };
  if (typeof value === "boolean") return { value: { case: "boolValue", value } };
  if (typeof value === "bigint") return { value: { case: "int64Value", value } };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new HonuaValidationError("gRPC-Web attributes must be finite numbers");
    if (Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX) {
      return { value: { case: "int32Value", value } };
    }
    if (Number.isSafeInteger(value)) return { value: { case: "int64Value", value: BigInt(value) } };
    return { value: { case: "doubleValue", value } };
  }
  if (typeof value === "string") return { value: { case: "stringValue", value } };
  if (value instanceof Date) return { value: { case: "datetimeValue", value: BigInt(value.getTime()) } };
  if (value instanceof Uint8Array) return { value: { case: "bytesValue", value } };
  return { value: { case: "jsonValue", value: JSON.stringify(value) } };
}

function buildWireFeature(
  feature: Feature<Geometry | null, Record<string, unknown>> | FeatureUpdate<Record<string, unknown>>,
  sourceId: string,
  wireId: bigint,
): MessageInitShape<typeof FeatureSchema> {
  const attributes: Record<string, MessageInitShape<typeof AttributeValueSchema>> = {};
  for (const [key, value] of Object.entries(feature.properties ?? {})) {
    attributes[key] = toAttributeValue(value);
  }
  const geometry = feature.geometry ? { shape: wireShape(feature.geometry, sourceId) } : undefined;
  return { id: wireId, attributes, ...(geometry ? { geometry } : {}) };
}

function toAddedWireFeature(
  feature: Feature<Geometry | null, Record<string, unknown>>,
  sourceId: string,
): MessageInitShape<typeof FeatureSchema> {
  const wireId = feature.id !== undefined ? toBigIntId(feature.id, "add") : UNSET_FEATURE_ID;
  return buildWireFeature(feature, sourceId, wireId);
}

function toUpdatedWireFeature(
  feature: FeatureUpdate<Record<string, unknown>>,
  sourceId: string,
): MessageInitShape<typeof FeatureSchema> {
  return buildWireFeature(feature, sourceId, toBigIntId(feature.id, "update"));
}

function toEditItemResult(wire: WireEditResult): EditItemResult {
  const id = cellValue(wire.objectId) as string | number;
  return {
    id,
    success: wire.success,
    ...(wire.error?.message ? { error: wire.error.message } : {}),
  };
}

async function sendApplyEdits(data: Uint8Array, editOpts: EditOptions, ctx: GrpcContext): Promise<GrpcWebUnaryResult> {
  try {
    return await sendUnary(ctx.transport, `${ctx.layer.baseUrl}/geospatial.v1.FeatureService/ApplyEdits`, {
      data,
      signal: editOpts.signal ?? ctx.signal ?? ctx.options.signal,
      headers: ctx.options.headers,
      retries: 0,
    });
  } catch (error) {
    if (isLostReply(error) && !editOpts.idempotencyKey) throw indeterminateEditError(undefined, error);
    throw error;
  }
}

/** Submit adds, updates, and deletes through `geospatial.v1.FeatureService/ApplyEdits`. */
export async function applyGrpcEdits<P extends Record<string, unknown>>(
  edits: FeatureEdits<P>,
  editOpts: EditOptions,
  ctx: GrpcContext,
): Promise<EditResult> {
  const rollbackOnFailure = editOpts.rollbackOnFailure ?? true;
  if (!edits.adds?.length && !edits.updates?.length && !edits.deletes?.length) {
    return { rollbackOnFailure, committed: true, adds: [], updates: [], deletes: [] };
  }
  const request = create(ApplyEditsRequestSchema, {
    serviceId: ctx.layer.serviceId,
    layerId: ctx.layer.layerId,
    adds: (edits.adds ?? []).map((f) => toAddedWireFeature(f, ctx.id)),
    updates: (edits.updates ?? []).map((f) => toUpdatedWireFeature(f, ctx.id)),
    deletes: (edits.deletes ?? []).map((id) => toBigIntId(id, "delete")),
    rollbackOnFailure,
    idempotencyKey: editOpts.idempotencyKey ?? "",
  });
  const raw = await sendApplyEdits(toBinary(ApplyEditsRequestSchema, request), editOpts, ctx);
  if (raw.messages.length !== 1) throw new HonuaValidationError("Expected one gRPC-Web ApplyEdits response message");
  const response = fromBinary(ApplyEditsResponseSchema, raw.data);
  if (response.error?.message) {
    throw new HonuaError(response.error.message, {
      code: response.error.code ? String(response.error.code) : "honua.grpc.edit_failed",
    });
  }
  const adds = response.addResults.map(toEditItemResult);
  const updates = response.updateResults.map(toEditItemResult);
  const deletes = response.deleteResults.map(toEditItemResult);
  const committed = [...adds, ...updates, ...deletes].every((item) => item.success);
  return verifyReceipt(edits, { rollbackOnFailure, committed, adds, updates, deletes });
}
