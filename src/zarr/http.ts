import { HonuaAuthError, HonuaHttpError } from "../core/errors.js";
import { HonuaZarrError, HonuaZarrServiceError } from "./errors.js";
import type {
  RegisterZarrStoreRequest,
  ZarrHonuaClient,
  ZarrStoreRegistration,
  ZarrVariableMetadata,
} from "./types.js";

export const DEFAULT_ZARR_METADATA_BYTES = 2 * 1024 * 1024;
export const DEFAULT_ZARR_TILE_BYTES = 2 * 1024 * 1024;

export const V3_DATA_TYPE_BY_SERVER_DESCRIPTOR: ReadonlyMap<string, string> = new Map([
  ["|b1", "bool"],
  ["|i1", "int8"],
  ["|u1", "uint8"],
  ["<i2", "int16"],
  ["<u2", "uint16"],
  ["<i4", "int32"],
  ["<u4", "uint32"],
  ["<i8", "int64"],
  ["<u8", "uint64"],
  ["<f4", "float32"],
  ["<f8", "float64"],
]);

const SUPPORTED_PROVIDERS = new Set(["AwsS3", "AzureBlob", "Local"]);

export interface ZarrBoundedFetchRequest {
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  readonly body?: RegisterZarrStoreRequest;
  readonly accept: string;
  readonly maxResponseBytes: number;
  readonly signal?: AbortSignal;
}

export async function boundedZarrFetch(client: ZarrHonuaClient, request: ZarrBoundedFetchRequest): Promise<Response> {
  const { method, path, body, accept, maxResponseBytes, signal } = request;
  return client.pipelineFetch(
    method,
    path,
    {
      headers: { Accept: accept, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    signal,
    {
      errorBody: async (response, deadlineSignal) =>
        parseErrorBody(await readBoundedResponse(response, maxResponseBytes, deadlineSignal)),
      prepareResponse: async (response, deadlineSignal) => {
        const bytes = await readBoundedResponse(response, maxResponseBytes, deadlineSignal);
        return new Response(response.status === 204 ? null : bytes.slice().buffer, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      },
    },
  );
}

export async function readBoundedResponse(
  response: Response,
  limit: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const declared = response.headers.get("Content-Length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (!Number.isSafeInteger(parsed) || parsed < 0) invalidResponse("Zarr response has an invalid Content-Length.");
    if (parsed > limit) {
      void response.body?.cancel().catch(() => undefined);
      throw responseTooLarge(limit, parsed);
    }
  }
  if (!response.body) return new Uint8Array();
  return drainBoundedStream(response.body.getReader(), limit, signal);
}

async function drainBoundedStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  try {
    return await readAllBoundedChunks(reader, limit, signal);
  } finally {
    reader.releaseLock();
  }
}

async function readAllBoundedChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    signal?.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > limit) {
      await reader.cancel();
      throw responseTooLarge(limit, received);
    }
    chunks.push(value);
  }
  return concatChunks(chunks, received);
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export function normalizeZarrRegistration(value: unknown): ZarrStoreRegistration {
  if (!isRecord(value)) invalidResponse("Zarr registration response must be an object.");
  const variables = value.variables;
  if (variables !== null && !Array.isArray(variables)) invalidResponse("Zarr variables must be an array or null.");
  const format = nullableInteger(value.zarrFormat, "zarrFormat");
  if (format !== null && format !== 2 && format !== 3) {
    throw new HonuaZarrError(
      "unsupported-version",
      `Zarr v${String(format)} is outside the versioned server contract.`,
      { zarrFormat: format },
    );
  }
  return Object.freeze({
    id: responsePositiveInteger(value.id, "id"),
    layerId: responseNonNegativeInteger(value.layerId, "layerId"),
    name: responseText(value.name, "name"),
    description: nullableText(value.description, "description"),
    provider: responseProvider(value.provider),
    bucket: responseText(value.bucket, "bucket"),
    rootPath: responseText(value.rootPath, "rootPath"),
    zarrFormat: format,
    srid: nullableInteger(value.srid, "srid"),
    variableCount: nullableNonNegativeInteger(value.variableCount, "variableCount"),
    primaryVariable: nullableText(value.primaryVariable, "primaryVariable"),
    variables: variables === null ? null : Object.freeze(variables.map((entry) => normalizeVariable(entry, format))),
    metadataScannedAt: nullableText(value.metadataScannedAt, "metadataScannedAt"),
    createdAt: responseText(value.createdAt, "createdAt"),
  });
}

function normalizeVariable(value: unknown, zarrFormat: number | null): ZarrVariableMetadata {
  if (!isRecord(value)) invalidResponse("Zarr variable entry must be an object.");
  const dataType = responseText(value.dataType, "variable.dataType");
  return Object.freeze({
    name: responseText(value.name, "variable.name"),
    shape: nonNegativeIntegerArray(value.shape, "variable.shape"),
    chunks: integerArray(value.chunks, "variable.chunks"),
    dataType: zarrFormat === 3 ? (V3_DATA_TYPE_BY_SERVER_DESCRIPTOR.get(dataType) ?? dataType) : dataType,
    compressor: nullableText(value.compressor, "variable.compressor"),
    dimensionNames: textArray(value.dimensionNames, "variable.dimensionNames"),
  });
}

export function validateZarrRegistrationRequest(request: RegisterZarrStoreRequest): void {
  nonNegativeInteger(request.layerId, "layerId");
  requiredText(request.name, "name");
  requiredText(request.bucket, "bucket");
  const rootPath = requiredText(request.rootPath, "rootPath");
  if (rootPath.startsWith("/") || rootPath.includes("\\") || rootPath.includes("..")) {
    invalidRequest("rootPath must be a relative object key without traversal sequences.", { rootPath });
  }
  requestProvider(request.provider);
}

export function versionedZarrPath(value: string, field: string): string {
  const path = requiredText(value, field);
  if (
    hasAsciiControl(path) ||
    /[\\%?#]/.test(path) ||
    path.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    invalidRequest(`${field} must not contain traversal, encoding, query, or fragment syntax.`, { path });
  }
  if (!path.startsWith("/api/v1/")) invalidRequest(`${field} must use the versioned /api/v1 contract.`, { path });
  if (/^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith("//"))
    invalidRequest(`${field} must be a relative same-origin path.`, { path });
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return path.slice(0, end);
}

function hasAsciiControl(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function translateZarrError(error: unknown): unknown {
  if (error instanceof HonuaZarrError) return error;
  if (error instanceof HonuaAuthError && error.statusCode !== undefined) {
    return new HonuaZarrServiceError(error.statusCode, error.message, error.responseBody, { cause: error });
  }
  if (error instanceof HonuaHttpError) {
    return new HonuaZarrServiceError(error.statusCode, error.message, error.body, { cause: error });
  }
  return error;
}

function parseErrorBody(bytes: Uint8Array): unknown {
  const text = new TextDecoder().decode(bytes);
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

function responseTooLarge(limit: number, received: number): HonuaZarrError {
  return new HonuaZarrError("response-too-large", `Zarr response exceeded the ${limit}-byte ceiling.`, {
    limit,
    received,
  });
}

export function invalidRequest(message: string, detail?: Readonly<Record<string, unknown>>): never {
  throw new HonuaZarrError("invalid-request", message, detail);
}

export function invalidResponse(message: string): never {
  throw new HonuaZarrError("invalid-response", message);
}

export function positiveByteLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    invalidRequest("Response byte limits must be positive safe integers.");
  return value;
}

export function positiveInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) invalidRequest(`${field} must be a positive integer.`);
  return value as number;
}

function responsePositiveInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) invalidResponse(`${field} must be a positive integer.`);
  return value as number;
}

function responseNonNegativeInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    invalidResponse(`${field} must be a non-negative integer.`);
  return value as number;
}

export function nonNegativeInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) invalidRequest(`${field} must be a non-negative integer.`);
  return value as number;
}

function nullableInteger(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value)) invalidResponse(`${field} must be an integer or null.`);
  return value as number;
}

function nullableNonNegativeInteger(value: unknown, field: string): number | null {
  const parsed = nullableInteger(value, field);
  if (parsed !== null && parsed < 0) invalidResponse(`${field} must be non-negative or null.`);
  return parsed;
}

export function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") invalidRequest(`${field} must be a non-empty string.`);
  return (value as string).trim();
}

function responseText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") invalidResponse(`${field} must be a non-empty string.`);
  return (value as string).trim();
}

function nullableText(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") invalidResponse(`${field} must be a string or null.`);
  return value as string;
}

function integerArray(value: unknown, field: string): readonly number[] {
  if (!Array.isArray(value) || value.some((entry) => !Number.isSafeInteger(entry) || entry <= 0)) {
    invalidResponse(`${field} must be an array of positive integers.`);
  }
  return Object.freeze([...(value as number[])]);
}

function nonNegativeIntegerArray(value: unknown, field: string): readonly number[] {
  if (!Array.isArray(value) || value.some((entry) => !Number.isSafeInteger(entry) || entry < 0)) {
    invalidResponse(`${field} must be an array of non-negative integers.`);
  }
  return Object.freeze([...(value as number[])]);
}

function textArray(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    invalidResponse(`${field} must be an array of non-empty strings.`);
  }
  return Object.freeze([...(value as string[])]);
}

function requestProvider(value: unknown): RegisterZarrStoreRequest["provider"] {
  if (typeof value !== "string" || !SUPPORTED_PROVIDERS.has(value)) {
    invalidRequest("provider must be AwsS3, AzureBlob, or Local.");
  }
  return value as RegisterZarrStoreRequest["provider"];
}

function responseProvider(value: unknown): RegisterZarrStoreRequest["provider"] {
  if (typeof value !== "string" || !SUPPORTED_PROVIDERS.has(value)) {
    invalidResponse("provider must be AwsS3, AzureBlob, or Local.");
  }
  return value as RegisterZarrStoreRequest["provider"];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
