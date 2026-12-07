import { HonuaHttpError, type HonuaHttpErrorOptions } from "../core/errors.js";
import { isRecord } from "../core/internal-guards.js";
import type { HonuaProblemDetails } from "./types.js";

const HTTP_CONFLICT_STATUS = 409;

/** Valid load modes accepted by Honua Server's file and URL import endpoints. */
export const HONUA_IMPORT_LOAD_MODES = ["CreateOnly", "Append", "Replace"] as const;

/** Controls how an import handles a destination table that already exists. */
export type HonuaImportLoadMode = (typeof HONUA_IMPORT_LOAD_MODES)[number];

/** Machine-readable server error code returned with HTTP 409 when the import target table already exists. */
export const HONUA_IMPORT_TARGET_EXISTS_CODE = "import.target_exists" as const;

const VALID_LOAD_MODES: ReadonlySet<string> = new Set<string>(HONUA_IMPORT_LOAD_MODES);

/** Type guard for {@link HonuaImportLoadMode}. */
export function isHonuaImportLoadMode(value: unknown): value is HonuaImportLoadMode {
  return typeof value === "string" && VALID_LOAD_MODES.has(value);
}

/** Validate a caller-supplied load mode before sending an import request. */
export function assertHonuaImportLoadMode(value: unknown, fieldName = "loadMode"): HonuaImportLoadMode {
  if (isHonuaImportLoadMode(value)) return value;
  throw new TypeError(`${fieldName} must be one of ${HONUA_IMPORT_LOAD_MODES.join(", ")}.`);
}

export interface HonuaImportTargetExistsErrorOptions extends HonuaHttpErrorOptions {
  readonly tableName?: string;
  readonly targetSchema?: string;
  readonly problem?: HonuaProblemDetails;
}

/**
 * Thrown when Honua Server refuses an import with HTTP `409 Conflict` and error
 * code `import.target_exists`. Callers can catch this error and retry with
 * `loadMode: "Append"` or `loadMode: "Replace"`, or pick a different table name.
 */
export class HonuaImportTargetExistsError extends HonuaHttpError {
  public readonly errorCode = HONUA_IMPORT_TARGET_EXISTS_CODE;
  public readonly tableName: string | undefined;
  public readonly targetSchema: string | undefined;
  public readonly problem: HonuaProblemDetails | undefined;

  public constructor(message: string, body: unknown, options: HonuaImportTargetExistsErrorOptions = {}) {
    super(HTTP_CONFLICT_STATUS, message, body, options);
    this.name = "HonuaImportTargetExistsError";
    this.tableName = options.tableName;
    this.targetSchema = options.targetSchema;
    this.problem = options.problem;
  }
}

/** Type guard for {@link HonuaImportTargetExistsError} (works across split packages). */
export function isHonuaImportTargetExistsError(error: unknown): error is HonuaImportTargetExistsError {
  if (error instanceof HonuaImportTargetExistsError) return true;
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { readonly name?: unknown; readonly errorCode?: unknown; readonly statusCode?: unknown };
  return (
    candidate.name === "HonuaImportTargetExistsError" &&
    candidate.errorCode === HONUA_IMPORT_TARGET_EXISTS_CODE &&
    candidate.statusCode === HTTP_CONFLICT_STATUS
  );
}

interface ConflictCandidate {
  readonly statusCode?: unknown;
  readonly body?: unknown;
  readonly receipt?: { readonly code?: unknown };
}

/**
 * Convert an HTTP `409 Conflict` with error code `import.target_exists` into a
 * typed {@link HonuaImportTargetExistsError}; returns `undefined` for all other errors.
 */
export function toHonuaImportTargetExistsError(
  error: unknown,
  target: { readonly tableName?: string; readonly targetSchema?: string } = {},
): HonuaImportTargetExistsError | undefined {
  if (isHonuaImportTargetExistsError(error)) return error;
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as ConflictCandidate;
  if (candidate.statusCode !== HTTP_CONFLICT_STATUS) return undefined;

  const problem = isRecord(candidate.body) ? (candidate.body as HonuaProblemDetails) : undefined;
  if (extractTargetExistsCode(candidate, problem) !== HONUA_IMPORT_TARGET_EXISTS_CODE) return undefined;

  return new HonuaImportTargetExistsError(extractTargetExistsDetail(problem), candidate.body, {
    cause: error,
    ...(target.tableName ? { tableName: target.tableName } : {}),
    ...(target.targetSchema ? { targetSchema: target.targetSchema } : {}),
    ...(problem ? { problem } : {}),
  });
}

function extractTargetExistsCode(
  candidate: ConflictCandidate,
  problem: HonuaProblemDetails | undefined,
): string | undefined {
  return (
    readNonEmptyString(problem?.code) ??
    readNonEmptyString(problem?.errorCode) ??
    readNonEmptyString(candidate.receipt?.code)
  );
}

function extractTargetExistsDetail(problem: HonuaProblemDetails | undefined): string {
  return (
    readNonEmptyString(problem?.detail) ??
    readNonEmptyString(problem?.message) ??
    readNonEmptyString(problem?.errorMessage) ??
    readNonEmptyString(problem?.title) ??
    "A table with this name already exists."
  );
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}
