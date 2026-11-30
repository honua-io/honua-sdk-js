/**
 * Sink destination handles, committed sink receipt parsing, and pure vector
 * geoprocessing wire-parameter serialization.
 *
 * @module
 */

import type { JobResultsOptions } from "../contract/jobs.js";
import {
  ArtifactReference,
  CrsReference,
  type GeoJsonFeatureCollectionLike,
  LayerReference,
  OGC_PROCESS_IDS,
  type OgcJsonObject,
  assertPositiveSrid,
  decodeBase64Utf8,
  encodeGeoJsonDataUri,
  formatFieldList,
  formatWireNumber,
  isFeatureCollection,
  isRecordObject,
} from "./ogc-processes-models.js";

function formatObjectIds(value: ReadonlyArray<number> | string): string {
  if (typeof value === "string") {
    const tokens = value
      .split(",")
      .map((token) => token.trim())
      .filter(Boolean);
    if (tokens.length === 0 || tokens.some((token) => !/^-?\d+$/.test(token))) {
      throw new RangeError("objectIds must contain one or more integer identifiers.");
    }
    return tokens.join(",");
  }
  if (value.length === 0 || value.some((id) => !Number.isSafeInteger(id))) {
    throw new RangeError("objectIds must contain one or more safe integers.");
  }
  return value.join(",");
}

const BBOX_2D_COORDINATE_COUNT = 4;
const BBOX_3D_COORDINATE_COUNT = 6;

function formatBbox(value: ReadonlyArray<number> | string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) throw new RangeError("bbox must not be empty.");
    return trimmed;
  }
  const validLength = value.length === BBOX_2D_COORDINATE_COUNT || value.length === BBOX_3D_COORDINATE_COUNT;
  if (!validLength || value.some((coord) => !Number.isFinite(coord))) {
    throw new RangeError("bbox must contain 4 or 6 finite numbers.");
  }
  return value.join(",");
}

export interface LayerSelectionInit {
  readonly where?: string;
  readonly objectIds?: ReadonlyArray<number> | string;
  readonly bbox?: ReadonlyArray<number> | string;
  readonly geometry?: Readonly<Record<string, unknown>> | string;
  readonly geometryType?: string;
  readonly inSr?: number | string | CrsReference;
  readonly spatialRel?: string;
  readonly time?: string;
  readonly timeRelation?: string;
  readonly outFields?: ReadonlyArray<string> | string;
}

export class LayerSelection {
  public readonly init: LayerSelectionInit;

  public constructor(init: LayerSelectionInit = {}) {
    if (init.bbox !== undefined && init.geometry !== undefined) {
      throw new RangeError("Supply either bbox or geometry in LayerSelection, not both.");
    }
    if (init.objectIds !== undefined) formatObjectIds(init.objectIds);
    if (init.bbox !== undefined) formatBbox(init.bbox);
    this.init = { ...init };
  }

  public toInputs(): OgcJsonObject {
    const inputs: OgcJsonObject = {};
    const s = this.init;
    if (s.where) inputs.where = s.where;
    if (s.objectIds !== undefined) inputs.objectIds = formatObjectIds(s.objectIds);
    if (s.time) {
      inputs.time = s.time;
      if (s.timeRelation) inputs.timeRelation = s.timeRelation;
    }
    if (s.bbox !== undefined) inputs.bbox = formatBbox(s.bbox);
    if (s.geometry !== undefined) {
      inputs.geometry = typeof s.geometry === "string" ? s.geometry : JSON.stringify(s.geometry);
      if (s.geometryType) inputs.geometryType = s.geometryType;
      if (s.inSr !== undefined) inputs.inSR = s.inSr instanceof CrsReference ? s.inSr.toSridString() : String(s.inSr);
      if (s.spatialRel) inputs.spatialRel = s.spatialRel;
    }
    const fields = formatFieldList(s.outFields);
    if (fields) inputs.outFields = fields;
    return inputs;
  }
}

export type LayerLoadMode = "append" | "replace" | "upsert";

export type LayerInput = LayerReference | number | GeoJsonFeatureCollectionLike | Readonly<Record<string, unknown>>;

export type OverlayInput =
  | LayerReference
  | ArtifactReference
  | GeoJsonFeatureCollectionLike
  | Readonly<Record<string, unknown>>
  | string;

export type SinkSourceInput = LayerReference | ArtifactReference | Readonly<Record<string, unknown>>;

export interface OgcProcessExecutionOptions {
  readonly mode?: "sync" | "async" | "auto";
  readonly idempotencyKey?: string;
  readonly outputs?: Record<string, { transmissionMode?: "value" | "reference"; format?: { mediaType?: string } }>;
  readonly headers?: HeadersInit;
  readonly signal?: AbortSignal;
  readonly pollOptions?: JobResultsOptions;
}

export interface OgcBufferOptions {
  readonly unit?: string;
  readonly dissolve?: boolean;
  readonly groupByFields?: ReadonlyArray<string> | string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcDissolveOptions {
  readonly fields?: ReadonlyArray<string> | string;
  readonly unit?: string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface LayerDestinationInit {
  readonly layer: string;
  readonly targetSrid: number;
  readonly loadMode?: LayerLoadMode;
  readonly keyFields?: ReadonlyArray<string>;
  readonly schema?: string;
  readonly geometryColumn?: string;
  readonly batchId?: string;
}

export interface CommittedSinkReceipt {
  readonly processId: string;
  readonly committed: boolean;
  readonly schema?: string;
  readonly layer?: string;
  readonly loadMode?: string;
  readonly batchId?: string;
  readonly featuresWritten?: number;
  readonly featuresRejected?: number;
  readonly raw: Readonly<Record<string, unknown>>;
}

const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VALID_LOAD_MODES: ReadonlySet<string> = new Set(["append", "replace", "upsert"]);

function assertIdentifier(value: string, label: string): string {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN.test(value)) {
    throw new RangeError(`${label} must match ^[A-Za-z_][A-Za-z0-9_]*$; got ${JSON.stringify(value)}.`);
  }
  return value;
}

export class LayerDestination {
  public readonly layer: string;
  public readonly targetSrid: number;
  public readonly loadMode: LayerLoadMode;
  public readonly keyFields: ReadonlyArray<string>;
  public readonly schema: string;
  public readonly geometryColumn: string;
  public readonly batchId: string | undefined;

  public constructor(init: LayerDestinationInit) {
    this.layer = assertIdentifier(init.layer, "layer");
    this.targetSrid = assertPositiveSrid(init.targetSrid, "targetSrid");
    this.schema = assertIdentifier(init.schema ?? "public", "schema");
    this.geometryColumn = assertIdentifier(init.geometryColumn ?? "geom", "geometryColumn");
    const mode = init.loadMode ?? "append";
    if (!VALID_LOAD_MODES.has(mode)) {
      throw new RangeError(`loadMode must be one of append, replace, upsert; got ${JSON.stringify(mode)}.`);
    }
    this.loadMode = mode;
    const keys = [...(init.keyFields ?? [])];
    if (this.loadMode === "upsert" && keys.length === 0) {
      throw new RangeError("loadMode 'upsert' requires at least one keyFields entry.");
    }
    if (keys.some((field) => field.trim().length === 0)) {
      throw new RangeError("keyFields entries must be non-empty strings.");
    }
    this.keyFields = keys;
    this.batchId = init.batchId;
  }

  public toInputs(): OgcJsonObject {
    return {
      layer: this.layer,
      targetSrid: String(this.targetSrid),
      loadMode: this.loadMode,
      schema: this.schema,
      geometryColumn: this.geometryColumn,
      ...(this.keyFields.length > 0 ? { keyFields: this.keyFields.join(",") } : {}),
      ...(this.batchId ? { batchId: this.batchId } : {}),
    };
  }
}

export function coerceLayerInput(layer: LayerInput, crs?: CrsReference): LayerReference {
  if (layer instanceof LayerReference) return layer;
  if (typeof layer === "number") return LayerReference.fromCatalogLayer(layer, { outputCrs: crs });
  if (isFeatureCollection(layer)) return LayerReference.fromGeoJson(layer, { crs });
  if (isRecordObject(layer)) return LayerReference.fromResult(layer, { crs });
  throw new TypeError(
    "Input must be a LayerReference, catalog layer number, GeoJSON FeatureCollection, or GP results object.",
  );
}

export function coerceOverlayInput(overlay: OverlayInput): string {
  if (typeof overlay === "string") {
    if (!overlay.trim()) throw new RangeError("Overlay input string must not be blank.");
    return overlay;
  }
  if (overlay instanceof ArtifactReference) return overlay.toInputValue();
  if (overlay instanceof LayerReference) {
    if (overlay.kind === "inlineGeoJson" && overlay.inlineGeoJson) {
      return encodeGeoJsonDataUri(overlay.inlineGeoJson);
    }
    if (overlay.kind === "artifactRef" && overlay.artifactRef) {
      return overlay.artifactRef.toInputValue();
    }
    throw new RangeError("Overlay LayerReference must be an inlineGeoJson or artifactRef handle.");
  }
  if (isFeatureCollection(overlay)) return encodeGeoJsonDataUri(overlay);
  if (isRecordObject(overlay)) return ArtifactReference.fromResults(overlay).toInputValue();
  throw new TypeError(
    "Overlay input must be a FeatureCollection, LayerReference, ArtifactReference, results object, or URI.",
  );
}

export function buildBufferParams(distance: number, options: OgcBufferOptions = {}): OgcJsonObject {
  const params: OgcJsonObject = {
    distance: formatWireNumber(distance, "distance"),
    unit: options.unit ?? "meters",
    dissolve: options.dissolve === true ? "true" : "false",
  };
  const groupBy = formatFieldList(options.groupByFields);
  if (groupBy) params.groupByFields = groupBy;
  return params;
}

export function buildDissolveParams(options: OgcDissolveOptions = {}): OgcJsonObject {
  const params: OgcJsonObject = {
    distance: "0",
    unit: options.unit ?? "meters",
    dissolve: "true",
  };
  const groupBy = formatFieldList(options.fields);
  if (groupBy) params.groupByFields = groupBy;
  return params;
}

export function buildCatalogDissolveParams(options: OgcDissolveOptions = {}): OgcJsonObject {
  const params: OgcJsonObject = { dissolve: "true" };
  const groupBy = formatFieldList(options.fields);
  if (groupBy) params.groupByFields = groupBy;
  return params;
}

function layerMetadataInputs(layer: LayerReference): OgcJsonObject {
  const inputs: OgcJsonObject = {};
  if (layer.selection) Object.assign(inputs, layer.selection.toInputs());
  if (layer.where) inputs.where = layer.where;
  if (layer.crs) inputs.sourceCrs = layer.crs.code;
  if (layer.outputCrs) inputs.outSrid = layer.outputCrs.toSridString();
  return inputs;
}

export function buildManagedPrimaryInputs(layer: LayerReference, operation: string): OgcJsonObject {
  if (layer.kind === "inlineGeoJson" && layer.inlineGeoJson) {
    return { input: encodeGeoJsonDataUri(layer.inlineGeoJson), ...layerMetadataInputs(layer) };
  }
  if (layer.kind === "artifactRef" && layer.artifactRef) {
    return { input: layer.artifactRef.toInputValue(), ...layerMetadataInputs(layer) };
  }
  throw new RangeError(
    `${operation} requires an inlineGeoJson or artifactRef LayerReference; got ${JSON.stringify(layer.kind)}.`,
  );
}

export function resolveBufferRequest(
  layer: LayerReference,
  params: OgcJsonObject,
): { readonly processId: string; readonly inputs: OgcJsonObject } {
  if (layer.kind === "catalogLayer") {
    return { processId: OGC_PROCESS_IDS.buffer, inputs: { ...layer.toInputs(), ...params } };
  }
  if (layer.kind === "inlineGeoJson" || layer.kind === "artifactRef") {
    return {
      processId: OGC_PROCESS_IDS.bufferManaged,
      inputs: { ...buildManagedPrimaryInputs(layer, "buffer"), ...params },
    };
  }
  throw new RangeError(
    `buffer requires a catalogLayer, inlineGeoJson, or artifactRef LayerReference; got ${JSON.stringify(layer.kind)}.`,
  );
}

export function resolveDissolveRequest(
  layer: LayerReference,
  options: OgcDissolveOptions = {},
): { readonly processId: string; readonly inputs: OgcJsonObject } {
  if (layer.kind === "catalogLayer") {
    return {
      processId: OGC_PROCESS_IDS.dissolveLayer,
      inputs: { ...layer.toInputs(), ...buildCatalogDissolveParams(options) },
    };
  }
  if (layer.kind === "inlineGeoJson" || layer.kind === "artifactRef") {
    return {
      processId: OGC_PROCESS_IDS.dissolve,
      inputs: { ...buildManagedPrimaryInputs(layer, "dissolve"), ...buildDissolveParams(options) },
    };
  }
  throw new RangeError(
    `dissolve requires a catalogLayer, inlineGeoJson, or artifactRef LayerReference; got ${JSON.stringify(layer.kind)}.`,
  );
}

export function buildOverlayPrimaryInputs(layer: LayerReference): OgcJsonObject {
  return buildManagedPrimaryInputs(layer, "Overlay processes (overlay.*)");
}

export function buildOverlayInputs(layer: LayerInput, overlayKey: string, overlay: OverlayInput): OgcJsonObject {
  return {
    ...buildOverlayPrimaryInputs(coerceLayerInput(layer)),
    [overlayKey]: coerceOverlayInput(overlay),
  };
}

export function buildSinkInputs(source: SinkSourceInput, destination: LayerDestination): OgcJsonObject {
  let inputUri: string;
  if (source instanceof ArtifactReference) {
    inputUri = source.toInputValue();
  } else if (source instanceof LayerReference) {
    if (source.kind === "artifactRef" && source.artifactRef) {
      inputUri = source.artifactRef.toInputValue();
    } else if (source.kind === "inlineGeoJson" && source.inlineGeoJson) {
      inputUri = encodeGeoJsonDataUri(source.inlineGeoJson);
    } else {
      throw new RangeError(
        "sink.honua-layer requires an inlineGeoJson, artifactRef, ArtifactReference, or GP results source.",
      );
    }
  } else if (isFeatureCollection(source)) {
    inputUri = encodeGeoJsonDataUri(source);
  } else if (isRecordObject(source)) {
    inputUri = ArtifactReference.fromResults(source).toInputValue();
  } else {
    throw new TypeError(
      "sink.honua-layer requires a LayerReference, ArtifactReference, FeatureCollection, or GP results object.",
    );
  }
  return { input: inputUri, ...destination.toInputs() };
}

function isCommittedSinkPayload(value: unknown): value is Readonly<Record<string, unknown>> {
  return isRecordObject(value) && typeof value.processId === "string" && typeof value.committed === "boolean";
}

function decodeDataUriJson(uri: string): unknown {
  if (!uri.startsWith("data:")) return undefined;
  const comma = uri.indexOf(",");
  if (comma < 0) return undefined;
  const header = uri.slice(0, comma);
  const body = uri.slice(comma + 1);
  try {
    const text = header.includes(";base64") ? decodeBase64Utf8(body) : decodeURIComponent(body);
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function toSinkReceipt(payload: Readonly<Record<string, unknown>>): CommittedSinkReceipt {
  return {
    processId: payload.processId as string,
    committed: payload.committed as boolean,
    ...(typeof payload.schema === "string" ? { schema: payload.schema } : {}),
    ...(typeof payload.layer === "string" ? { layer: payload.layer } : {}),
    ...(typeof payload.loadMode === "string" ? { loadMode: payload.loadMode } : {}),
    ...(typeof payload.batchId === "string" ? { batchId: payload.batchId } : {}),
    ...(typeof payload.featuresWritten === "number" && Number.isSafeInteger(payload.featuresWritten)
      ? { featuresWritten: payload.featuresWritten }
      : {}),
    ...(typeof payload.featuresRejected === "number" && Number.isSafeInteger(payload.featuresRejected)
      ? { featuresRejected: payload.featuresRejected }
      : {}),
    raw: { ...payload },
  };
}

function receiptFromDataUriField(raw: unknown): CommittedSinkReceipt | undefined {
  if (typeof raw !== "string" || !raw.startsWith("data:")) return undefined;
  const decoded = decodeDataUriJson(raw);
  return isCommittedSinkPayload(decoded) ? toSinkReceipt(decoded) : undefined;
}

function receiptFromCandidate(candidate: unknown): CommittedSinkReceipt | undefined {
  if (isCommittedSinkPayload(candidate)) return toSinkReceipt(candidate);
  if (!isRecordObject(candidate)) return undefined;
  if (isCommittedSinkPayload(candidate.value)) return toSinkReceipt(candidate.value);
  return receiptFromDataUriField(candidate.value) ?? receiptFromDataUriField(candidate.href);
}

export function parseCommittedSinkReceipt(
  results: Readonly<Record<string, unknown>>,
): CommittedSinkReceipt | undefined {
  const candidates: unknown[] = [results, ...Object.values(results)];
  for (const candidate of candidates) {
    const receipt = receiptFromCandidate(candidate);
    if (receipt) return receipt;
  }
  return undefined;
}
