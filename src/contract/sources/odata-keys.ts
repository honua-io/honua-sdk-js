import type { HonuaOdataEncodedEntityKey, HonuaOdataEncodedWriteBody } from "../../core/odata-write-codec.js";
import type { HonuaOdataEntitySet, HonuaOdataMetadata } from "../../core/odata.js";
import type { EditEnvelope, FeatureId } from "../types.js";

export type OdataWriteCodec = typeof import("../../core/odata-write-codec.js");

let odataWriteCodecPromise: Promise<OdataWriteCodec> | undefined;

/** Load the opt-in codec once; legacy sources never evaluate this import. */
export function loadOdataWriteCodec(): Promise<OdataWriteCodec> {
  odataWriteCodecPromise ??= import("../../core/odata-write-codec.js");
  return odataWriteCodecPromise;
}

export interface PreparedOdataBody {
  readonly body: Record<string, unknown>;
  readonly contentType: string;
}

export interface PreparedOdataUpdate extends PreparedOdataBody {
  readonly key: HonuaOdataEncodedEntityKey;
}

export interface PreparedOdataDelete {
  readonly key: HonuaOdataEncodedEntityKey;
}

export interface PreparedOdataEdits {
  readonly adds: readonly PreparedOdataBody[];
  readonly updates: readonly PreparedOdataUpdate[];
  readonly deletes: readonly PreparedOdataDelete[];
}

export interface PrepareLosslessInput<T> {
  readonly entity: HonuaOdataEntitySet;
  readonly envelope: EditEnvelope<T>;
  readonly keyFields: ReadonlyArray<string>;
  readonly metadata: HonuaOdataMetadata;
  readonly codec: OdataWriteCodec;
}

export function prepareLosslessOdataEdits<T>(input: PrepareLosslessInput<T>): PreparedOdataEdits {
  const { entity, envelope, keyFields, metadata, codec } = input;
  const urlKeys = urlKeyFields(entity.entitySet, keyFields);
  const adds = (envelope.adds ?? []).map((add) =>
    preparedOdataBody({ metadata, entitySet: entity.entitySet, feature: add, codec }),
  );
  const updates = (envelope.updates ?? []).map((update) => {
    const prepared = preparedOdataBody({ metadata, entitySet: entity.entitySet, feature: update, codec });
    const key = preparedOdataUpdateKey({
      metadata,
      entitySet: entity.entitySet,
      id: update.id,
      attributes: prepared.body,
      keyFields: urlKeys,
      codec,
    });
    return { ...prepared, key };
  });
  const deletes = (envelope.deletes ?? []).map((id) => {
    if (urlKeys.length > 1) {
      throw new codec.HonuaOdataEdmEncodingError("missing-key", "$.key");
    }
    return { key: codec.encodeOdataEntityKey(metadata, entity.entitySet, id, { keyFields: urlKeys }) };
  });
  return { adds, updates, deletes };
}

function preparedOdataBody<T>(input: {
  readonly metadata: HonuaOdataMetadata;
  readonly entitySet: string;
  readonly feature: { attributes: T; geometry?: Record<string, unknown> | null };
  readonly codec: OdataWriteCodec;
}): PreparedOdataBody {
  const { metadata, entitySet, feature, codec } = input;
  const attributes = codec.encodeOdataWriteBody(
    metadata,
    entitySet,
    feature.attributes as Readonly<Record<string, unknown>>,
  );
  let encoded: HonuaOdataEncodedWriteBody = attributes;
  if (
    feature.geometry !== undefined &&
    feature.geometry !== null &&
    !Object.hasOwn(attributes.body, "Geometry") &&
    !Object.hasOwn(attributes.body, "geometry")
  ) {
    const geometry = codec.encodeOdataWriteBody(metadata, entitySet, { Geometry: feature.geometry });
    encoded = {
      body: { ...attributes.body, ...geometry.body },
      requiresIeee754Compatible: attributes.requiresIeee754Compatible || geometry.requiresIeee754Compatible,
    };
  }
  return {
    body: encoded.body,
    contentType: encoded.requiresIeee754Compatible ? "application/json;IEEE754Compatible=true" : "application/json",
  };
}

interface UpdateKeyInput {
  readonly metadata: HonuaOdataMetadata;
  readonly entitySet: string;
  readonly id: FeatureId | undefined;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly keyFields: ReadonlyArray<string>;
  readonly codec: OdataWriteCodec;
}

function encodeSingleFieldUpdateKey(input: UpdateKeyInput): HonuaOdataEncodedEntityKey {
  const { metadata, entitySet, id, attributes, keyFields, codec } = input;
  const field = keyFields[0]!;
  const attributeValue = ownPreparedValue(attributes, field);
  const attributeKey =
    attributeValue === undefined || attributeValue === null
      ? undefined
      : codec.encodeOdataEntityKey(metadata, entitySet, attributeValue, { keyFields });
  const idKey =
    id === undefined || id === null ? undefined : codec.encodeOdataEntityKey(metadata, entitySet, id, { keyFields });
  if (
    attributeKey &&
    idKey &&
    (attributeKey.literal !== idKey.literal || attributeKey.pathSegment !== idKey.pathSegment)
  ) {
    throw new codec.HonuaOdataEdmEncodingError("invalid-value", "$.key");
  }
  return attributeKey ?? idKey ?? codec.encodeOdataEntityKey(metadata, entitySet, undefined, { keyFields });
}

function preparedOdataUpdateKey(input: UpdateKeyInput): HonuaOdataEncodedEntityKey {
  const { metadata, entitySet, id, attributes, keyFields, codec } = input;
  if (keyFields.length === 1) return encodeSingleFieldUpdateKey(input);
  if (keyFields.length === 0) return codec.encodeOdataEntityKey(metadata, entitySet, id, { keyFields });
  if (id !== undefined && id !== null) {
    throw new codec.HonuaOdataEdmEncodingError("invalid-value", "$.key");
  }
  const key: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const field of keyFields) {
    const value = ownPreparedValue(attributes, field);
    if (value === undefined || value === null) continue;
    Object.defineProperty(key, field, { configurable: true, enumerable: true, writable: true, value });
  }
  return codec.encodeOdataEntityKey(metadata, entitySet, key, { keyFields });
}

function ownPreparedValue(attributes: Readonly<Record<string, unknown>>, field: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(attributes, field);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}

export function featureToOdataBody<T>(feature: {
  id?: FeatureId;
  attributes: T;
  geometry?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(feature.attributes as Record<string, unknown>) };
  if (
    feature.geometry !== undefined &&
    feature.geometry !== null &&
    body.Geometry === undefined &&
    body.geometry === undefined
  ) {
    body.Geometry = feature.geometry;
  }
  return body;
}

export function readKey(
  body: Record<string, unknown>,
  keyFields: ReadonlyArray<string>,
  fallback: FeatureId | undefined,
): FeatureId | undefined {
  if (keyFields.length === 1) {
    const value = body[keyFields[0]];
    if (typeof value === "number" || typeof value === "string") return value;
  }
  if (keyFields.length > 1) {
    const objectId = body.ObjectId ?? body.objectId ?? body.OBJECTID;
    if (typeof objectId === "number" || typeof objectId === "string") return objectId;
  }
  return fallback;
}

export function readKeyFromBody(attributes: unknown, keyFields: ReadonlyArray<string>): FeatureId | undefined {
  if (typeof attributes !== "object" || attributes === null) return undefined;
  return readKey(attributes as Record<string, unknown>, keyFields, undefined);
}

export function urlKeyFields(entitySetPath: string, keyFields: ReadonlyArray<string>): ReadonlyArray<string> {
  if (!/^Layers\(\d+\)\/Features$/i.test(entitySetPath)) return keyFields;
  const filtered = keyFields.filter((f) => f.toLowerCase() !== "layerid");
  return filtered.length === 0 ? keyFields : filtered;
}

function formatCompositeOdataKey<T>(
  feature: { id?: FeatureId; attributes: T },
  keyFields: ReadonlyArray<string>,
): string | undefined {
  if (typeof feature.id === "string" && (feature.id.includes("=") || feature.id.includes(","))) {
    return feature.id;
  }
  const attrs = feature.attributes as Record<string, unknown> | undefined;
  const parts: string[] = [];
  for (const fieldName of keyFields) {
    const raw = attrs?.[fieldName];
    const fallback =
      fieldName === "ObjectId" && (typeof feature.id === "number" || typeof feature.id === "string")
        ? feature.id
        : undefined;
    const value = raw !== undefined && raw !== null ? (raw as FeatureId) : fallback;
    if (value === undefined) return undefined;
    parts.push(`${fieldName}=${formatOdataKeyValue(value)}`);
  }
  return parts.join(",");
}

export function canonicalKeyToOdata<T>(
  feature: { id?: FeatureId; attributes: T },
  keyFields: ReadonlyArray<string>,
): string | undefined {
  if (keyFields.length === 0) {
    return feature.id === undefined || feature.id === null ? undefined : formatOdataKeyValue(feature.id);
  }
  if (keyFields.length === 1) {
    const fieldName = keyFields[0];
    const value = (feature.attributes as Record<string, unknown> | undefined)?.[fieldName] ?? feature.id;
    return value === undefined || value === null ? undefined : formatOdataKeyValue(value as FeatureId);
  }
  return formatCompositeOdataKey(feature, keyFields);
}

export function formatOdataKeyValue(value: FeatureId): string {
  if (typeof value === "number") return String(value);
  const numeric = Number(value);
  if (Number.isFinite(numeric) && String(numeric) === value) return String(numeric);
  return `'${String(value).replace(/'/g, "''")}'`;
}
