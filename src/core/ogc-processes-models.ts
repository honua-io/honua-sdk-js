/**
 * Typed vector geoprocessing reference models (`CrsReference`,
 * `ArtifactReference`, `LayerReference`) for OGC API Processes fluent workflows.
 *
 * @module
 */

import type { LayerSelection } from "./ogc-processes-sink.js";

export type OgcJsonObject = Record<string, unknown>;
export type LayerReferenceKind = "inlineGeoJson" | "queryResult" | "catalogLayer" | "artifactRef";

export interface GeoJsonFeatureCollectionLike {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<unknown>;
  readonly [key: string]: unknown;
}

export const OGC_PROCESS_IDS = {
  buffer: "analytics.buffer-aggregate",
  bufferManaged: "analytics.buffer-aggregate-managed",
  clip: "overlay.clip",
  dissolve: "analytics.buffer-aggregate-managed",
  dissolveLayer: "generalization.dissolve",
  intersect: "overlay.intersect",
  union: "overlay.union",
  erase: "overlay.erase",
  persist: "sink.honua-layer",
} as const;

export const FEATURE_STREAM_PREFIX = "honua-feature-stream:";
const MAX_IDEMPOTENCY_KEY_LENGTH = 512;
const EPSG_CODE_PATTERN = /^EPSG:(\d+)$/i;

export function isRecordObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFeatureCollection(value: unknown): value is GeoJsonFeatureCollectionLike {
  return isRecordObject(value) && value.type === "FeatureCollection" && Array.isArray(value.features);
}

export function assertPositiveSrid(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer SRID; got ${String(value)}.`);
  }
  return value;
}

export function validateIdempotencyKey(key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  const trimmed = key.trim();
  if (trimmed.length === 0) throw new RangeError("idempotencyKey must be a non-empty string.");
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH || /[\r\n]/.test(trimmed)) {
    throw new RangeError(`idempotencyKey must be <= ${MAX_IDEMPOTENCY_KEY_LENGTH} chars with no CR/LF.`);
  }
  return trimmed;
}

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] ?? 0);
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeGeoJsonDataUri(featureCollection: GeoJsonFeatureCollectionLike): string {
  if (!isFeatureCollection(featureCollection)) {
    throw new TypeError("Expected a GeoJSON FeatureCollection object with a features array.");
  }
  return `data:application/geo+json;base64,${encodeUtf8Base64(JSON.stringify(featureCollection))}`;
}

export function formatWireNumber(value: number, label: string): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number; got ${String(value)}.`);
  }
  return Object.is(value, -0) ? "0" : String(value);
}

export function formatFieldList(fields: ReadonlyArray<string> | string | undefined): string | undefined {
  if (fields === undefined) return undefined;
  if (typeof fields === "string") {
    const trimmed = fields.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const cleaned = fields.map((item) => item.trim()).filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned.join(",") : undefined;
}

export interface CrsReferenceInit {
  readonly srid?: number;
  readonly authorityCode?: string;
}

function assertAuthorityMatchesSrid(authorityCode: string | undefined, srid: number | undefined): void {
  if (!authorityCode) return;
  const match = EPSG_CODE_PATTERN.exec(authorityCode);
  if (!match) return;
  const parsed = assertPositiveSrid(Number(match[1]), "authorityCode");
  if (srid !== undefined && srid !== parsed) {
    throw new RangeError(`srid ${srid} conflicts with authorityCode ${JSON.stringify(authorityCode)}.`);
  }
}

export class CrsReference {
  public readonly srid: number | undefined;
  public readonly authorityCode: string | undefined;

  public constructor(init: CrsReferenceInit) {
    const trimmedCode = init.authorityCode?.trim();
    if (init.srid === undefined && !trimmedCode) {
      throw new RangeError("CrsReference requires either srid or authorityCode.");
    }
    if (init.srid !== undefined) assertPositiveSrid(init.srid, "srid");
    if (init.authorityCode !== undefined && !trimmedCode) throw new RangeError("authorityCode must not be blank.");
    assertAuthorityMatchesSrid(trimmedCode, init.srid);
    this.srid = init.srid;
    this.authorityCode = trimmedCode;
  }

  public static fromEpsg(code: number): CrsReference {
    const validated = assertPositiveSrid(code, "code");
    return new CrsReference({ srid: validated, authorityCode: `EPSG:${validated}` });
  }

  public static fromCode(code: string): CrsReference {
    const trimmed = code.trim();
    if (!trimmed) throw new RangeError("CRS code must not be blank.");
    const match = EPSG_CODE_PATTERN.exec(trimmed);
    return match ? CrsReference.fromEpsg(Number(match[1])) : new CrsReference({ authorityCode: trimmed });
  }

  public get code(): string {
    return this.authorityCode ?? `EPSG:${this.srid}`;
  }

  public toSridString(): string {
    if (this.srid === undefined)
      throw new RangeError(`CRS ${JSON.stringify(this.code)} does not declare an integer SRID.`);
    return String(this.srid);
  }

  public equals(other: CrsReference): boolean {
    return this.srid === other.srid && this.code.toUpperCase() === other.code.toUpperCase();
  }
}

export interface ArtifactReferenceInit {
  readonly uri: string;
  readonly artifactId?: string;
  readonly kind?: string;
  readonly mediaType?: string;
  readonly title?: string;
}

function selectResultMember(
  results: Readonly<Record<string, unknown>>,
  outputId?: string,
): Readonly<Record<string, unknown>> {
  if (outputId !== undefined) {
    const selected = results[outputId];
    if (!isRecordObject(selected))
      throw new Error(`Output ${JSON.stringify(outputId)} was not found in geoprocessing results.`);
    return selected;
  }
  if (isFeatureCollection(results) || "href" in results || "value" in results) return results;
  for (const member of Object.values(results)) {
    if (isRecordObject(member)) return member;
  }
  throw new Error(
    `Geoprocessing results document contains no usable output member; keys=${Object.keys(results).sort().join(",")}.`,
  );
}

function artifactFromMember(member: Readonly<Record<string, unknown>>): ArtifactReference {
  const mediaType =
    typeof member.type === "string" ? member.type : typeof member.mediaType === "string" ? member.mediaType : undefined;
  const meta = {
    ...(member.id !== undefined ? { artifactId: String(member.id) } : {}),
    ...(typeof member.kind === "string" ? { kind: member.kind } : {}),
    ...(mediaType ? { mediaType } : {}),
    ...(typeof member.title === "string" ? { title: member.title } : {}),
  };
  if (typeof member.href === "string" && member.href.trim().length > 0) {
    return new ArtifactReference({ uri: member.href, ...meta });
  }
  if (isFeatureCollection(member)) {
    return new ArtifactReference({
      uri: encodeGeoJsonDataUri(member),
      kind: "FeatureLayer",
      mediaType: "application/geo+json",
    });
  }
  const value = member.value;
  if (typeof value === "string" && (value.startsWith("data:") || value.startsWith(FEATURE_STREAM_PREFIX))) {
    return new ArtifactReference({ uri: value, ...meta });
  }
  if (isFeatureCollection(value)) {
    return new ArtifactReference({
      ...meta,
      uri: encodeGeoJsonDataUri(value),
      kind: typeof member.kind === "string" ? member.kind : "FeatureLayer",
      mediaType: "application/geo+json",
    });
  }
  if (isRecordObject(value) && ("href" in value || "value" in value)) return artifactFromMember(value);
  throw new Error("Geoprocessing output member has neither an href nor an encodable feature value.");
}

export class ArtifactReference {
  public readonly uri: string;
  public readonly artifactId: string | undefined;
  public readonly kind: string | undefined;
  public readonly mediaType: string | undefined;
  public readonly title: string | undefined;

  public constructor(init: ArtifactReferenceInit) {
    if (typeof init.uri !== "string" || init.uri.trim().length === 0) {
      throw new RangeError("ArtifactReference requires a non-empty uri.");
    }
    this.uri = init.uri;
    this.artifactId = init.artifactId;
    this.kind = init.kind;
    this.mediaType = init.mediaType;
    this.title = init.title;
  }

  public get isDataUri(): boolean {
    return this.uri.startsWith("data:");
  }

  public get isFeatureStream(): boolean {
    return this.uri.startsWith(FEATURE_STREAM_PREFIX);
  }

  public static fromResults(
    results: Readonly<Record<string, unknown>>,
    options: { readonly outputId?: string } = {},
  ): ArtifactReference {
    return artifactFromMember(selectResultMember(results, options.outputId));
  }

  public toInputValue(): string {
    return this.uri;
  }
}

export interface LayerReferenceInit {
  readonly kind: LayerReferenceKind;
  readonly inlineGeoJson?: GeoJsonFeatureCollectionLike;
  readonly queryResultId?: string;
  readonly where?: string;
  readonly layerId?: number;
  readonly selection?: LayerSelection;
  readonly crs?: CrsReference;
  readonly outputCrs?: CrsReference;
  readonly artifactRef?: ArtifactReference;
  readonly inputKey?: string;
}

export class LayerReference {
  public readonly kind: LayerReferenceKind;
  public readonly inlineGeoJson: GeoJsonFeatureCollectionLike | undefined;
  public readonly queryResultId: string | undefined;
  public readonly where: string | undefined;
  public readonly layerId: number | undefined;
  public readonly selection: LayerSelection | undefined;
  public readonly crs: CrsReference | undefined;
  public readonly outputCrs: CrsReference | undefined;
  public readonly artifactRef: ArtifactReference | undefined;
  public readonly inputKey: string;

  public constructor(init: LayerReferenceInit) {
    this.kind = init.kind;
    this.inlineGeoJson = init.inlineGeoJson;
    this.queryResultId = init.queryResultId;
    this.where = init.where;
    this.layerId = init.layerId;
    this.selection = init.selection;
    this.crs = init.crs;
    this.outputCrs = init.outputCrs;
    this.artifactRef = init.artifactRef;
    this.inputKey = init.inputKey ?? "input";
  }

  public static fromGeoJson(
    featureCollection: GeoJsonFeatureCollectionLike,
    options: { readonly crs?: CrsReference } = {},
  ): LayerReference {
    if (!isFeatureCollection(featureCollection))
      throw new TypeError("fromGeoJson requires a GeoJSON FeatureCollection.");
    return new LayerReference({ kind: "inlineGeoJson", inlineGeoJson: featureCollection, crs: options.crs });
  }

  public static fromQueryResult(queryResultId: string, options: { readonly where?: string } = {}): LayerReference {
    if (!queryResultId.trim()) throw new RangeError("queryResultId must not be empty.");
    return new LayerReference({ kind: "queryResult", queryResultId, where: options.where });
  }

  public static fromCatalogLayer(
    layerId: number,
    options: { readonly selection?: LayerSelection; readonly outputCrs?: CrsReference } = {},
  ): LayerReference {
    if (!Number.isSafeInteger(layerId) || layerId < 0) {
      throw new RangeError(`catalogLayer layerId must be a non-negative integer; got ${String(layerId)}.`);
    }
    return new LayerReference({
      kind: "catalogLayer",
      layerId,
      selection: options.selection,
      outputCrs: options.outputCrs,
    });
  }

  public static fromArtifact(
    artifact: ArtifactReference | string,
    options: { readonly inputKey?: string; readonly crs?: CrsReference } = {},
  ): LayerReference {
    const ref = artifact instanceof ArtifactReference ? artifact : new ArtifactReference({ uri: artifact });
    const inputKey = (options.inputKey ?? "input").trim();
    if (!inputKey) throw new RangeError("inputKey must be a non-empty string.");
    return new LayerReference({ kind: "artifactRef", artifactRef: ref, inputKey, crs: options.crs });
  }

  public static fromResult(
    results: Readonly<Record<string, unknown>>,
    options: { readonly outputId?: string; readonly crs?: CrsReference } = {},
  ): LayerReference {
    return LayerReference.fromArtifact(ArtifactReference.fromResults(results, { outputId: options.outputId }), {
      crs: options.crs,
    });
  }

  public toInputs(): OgcJsonObject {
    const inputs: OgcJsonObject = this.primaryInputs();
    if (this.selection) Object.assign(inputs, this.selection.toInputs());
    if (this.where) inputs.where = this.where;
    if (this.crs) inputs.sourceCrs = this.crs.code;
    if (this.outputCrs) inputs.outSrid = this.outputCrs.toSridString();
    return inputs;
  }

  private primaryInputs(): OgcJsonObject {
    switch (this.kind) {
      case "inlineGeoJson":
        if (!this.inlineGeoJson) throw new RangeError("inlineGeoJson layer reference requires a FeatureCollection.");
        return { [this.inputKey]: encodeGeoJsonDataUri(this.inlineGeoJson) };
      case "queryResult":
        if (!this.queryResultId) throw new RangeError("queryResult layer reference requires a queryResultId.");
        return { queryResultId: this.queryResultId };
      case "catalogLayer":
        if (this.layerId === undefined || !Number.isSafeInteger(this.layerId) || this.layerId < 0) {
          throw new RangeError("catalogLayer layer reference requires a non-negative layerId.");
        }
        return { layerId: String(this.layerId) };
      case "artifactRef":
        if (!this.artifactRef) throw new RangeError("artifactRef layer reference requires an ArtifactReference.");
        return { [this.inputKey]: this.artifactRef.toInputValue() };
    }
  }
}
