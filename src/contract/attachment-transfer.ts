/**
 * Attachment uploads, downloads, and deletes with progress, size and type
 * limits, cancellation, and typed failures.
 *
 * Every transfer is checked against caller limits before anything leaves the
 * device, reports progress through one event shape, and ends in exactly one of
 * two ways: a resolved value after the server accepted the operation, or a
 * {@link HonuaAttachmentTransferError} naming why it did not. Progress is
 * `determinate` only when the byte count is real — chunks the server
 * acknowledged, or bytes a download actually read — and is otherwise reported
 * as indeterminate rather than estimated.
 *
 * @module
 */

import { HonuaSdkError } from "../core/error-envelope.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import {
  isAuthorizationLossError,
  isAuthorizationLossOutcome,
  isAuthorizationLossStatus,
} from "./authorization-loss.js";
import type {
  AttachmentAdd,
  AttachmentDelete,
  AttachmentEditOutcome,
  AttachmentInfo,
  AttachmentUpdate,
  FeatureId,
  Source,
} from "./types.js";

export type AttachmentTransferOperation = "upload" | "download" | "delete";
export type AttachmentTransferPhase = "validating" | "transferring" | "completed" | "failed" | "aborted";

export interface AttachmentTransferProgress {
  readonly operation: AttachmentTransferOperation;
  readonly phase: AttachmentTransferPhase;
  readonly loadedBytes: number;
  readonly totalBytes?: number;
  /** True only when `loadedBytes` counts bytes the server acknowledged or the download read. */
  readonly determinate: boolean;
}

export interface AttachmentTransferLimits {
  /** Largest payload accepted, in bytes. */
  readonly maxBytes: number;
  /** Exact, case-insensitive media types accepted; omit to accept any. */
  readonly allowedContentTypes?: readonly string[];
}

export interface AttachmentTransferOptions {
  readonly limits: AttachmentTransferLimits;
  readonly onProgress?: (progress: AttachmentTransferProgress) => void;
  readonly signal?: AbortSignal;
}

export interface AttachmentDownloadOptions extends AttachmentTransferOptions {
  /** Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

export interface AttachmentDownloadResult {
  readonly attachment: AttachmentInfo;
  readonly content: Blob;
}

export interface AttachmentDeleteResult {
  readonly status: "deleted" | "partial";
  readonly outcomes: readonly AttachmentEditOutcome[];
}

export type AttachmentTransferFailureReason =
  | "limit-exceeded"
  | "content-type-refused"
  | "aborted"
  | "authorization-lost"
  | "rejected"
  | "transport-failed";

const REASON_CODES = {
  "limit-exceeded": "core.attachment.limit-exceeded",
  "content-type-refused": "core.attachment.limit-exceeded",
  aborted: "core.cancelled",
  "authorization-lost": "core.attachment.authorization-lost",
  rejected: "core.attachment.rejected",
  "transport-failed": "core.attachment.transport-failed",
} as const satisfies Record<AttachmentTransferFailureReason, string>;

const encoder = new TextEncoder();

export class HonuaAttachmentTransferError extends HonuaSdkError {
  public readonly name = "HonuaAttachmentTransferError";
  public readonly reason: AttachmentTransferFailureReason;
  public readonly operation: AttachmentTransferOperation;

  public constructor(
    failure: { readonly reason: AttachmentTransferFailureReason; readonly operation: AttachmentTransferOperation },
    message: string,
    cause?: unknown,
  ) {
    super(REASON_CODES[failure.reason], message, {
      ...(cause === undefined ? {} : { cause }),
      context: { reasonCode: failure.reason },
    });
    this.reason = failure.reason;
    this.operation = failure.operation;
  }
}

export function isHonuaAttachmentTransferError(error: unknown): error is HonuaAttachmentTransferError {
  return error instanceof HonuaAttachmentTransferError;
}

/** Add an attachment, or replace one when the request names `attachmentId`. */
export async function uploadAttachment<T>(
  source: Source<T>,
  request: AttachmentAdd | AttachmentUpdate,
  options: AttachmentTransferOptions,
): Promise<AttachmentEditOutcome> {
  requireValidLimits(options.limits);
  const report = reporter("upload", options.onProgress);
  report.emit("validating", { loadedBytes: 0 });
  const totalBytes = payloadBytes(request.attachment);
  checkLimits(report, options.limits, { totalBytes, contentType: contentTypeOf(request) });
  report.emit("transferring", { loadedBytes: 0, totalBytes });
  const signal = options.signal ?? request.signal;
  const forwarded = {
    ...request,
    ...(signal === undefined ? {} : { signal }),
    onProgress: (bytes: { loadedBytes: number; totalBytes: number }) => {
      request.onProgress?.(bytes);
      report.emit("transferring", { ...bytes, determinate: true });
    },
  };
  const outcome = await settle(report, signal, () =>
    "attachmentId" in forwarded ? source.attachments.update(forwarded) : source.attachments.add(forwarded),
  );
  requireAccepted(report, outcome);
  report.emit("completed", { loadedBytes: totalBytes, totalBytes, determinate: true });
  return outcome;
}

/**
 * Delete attachments. One rejected row makes the result `partial`, never
 * `deleted`; when no row was deleted the call throws instead.
 */
export async function deleteAttachments<T>(
  source: Source<T>,
  request: AttachmentDelete,
  options: Omit<AttachmentTransferOptions, "limits"> = {},
): Promise<AttachmentDeleteResult> {
  const report = reporter("delete", options.onProgress);
  report.emit("transferring", { loadedBytes: 0 });
  const signal = options.signal ?? request.signal;
  const outcomes = await settle(report, signal, () =>
    source.attachments.delete({ ...request, ...(signal === undefined ? {} : { signal }) }),
  );
  const [first] = outcomes;
  if (!first) throw failure(report, { reason: "rejected", message: "The server reported no delete outcome." });
  // With nothing deleted, any row that lost access decides the reason, so the caller can reauthenticate.
  if (!outcomes.some((outcome) => outcome.success))
    requireAccepted(report, outcomes.find(isAuthorizationLossOutcome) ?? first);
  const partial = !coversEveryRequest(request.attachmentIds, outcomes);
  report.emit("completed", { loadedBytes: 0 });
  return Object.freeze({ status: partial ? "partial" : "deleted", outcomes: Object.freeze([...outcomes]) });
}

/** Download one attachment through its signed URL, reading no more than `limits.maxBytes`. */
export async function downloadAttachment<T>(
  source: Source<T>,
  target: { readonly parentId: FeatureId; readonly attachmentId: FeatureId },
  options: AttachmentDownloadOptions,
): Promise<AttachmentDownloadResult> {
  requireValidLimits(options.limits);
  const report = reporter("download", options.onProgress);
  const resolveUrl = source.attachments.downloadUrl;
  if (resolveUrl === undefined) {
    throw new HonuaCapabilityNotSupportedError(
      "attachments.download",
      source.descriptor.protocol,
      source.descriptor.id,
    );
  }
  report.emit("validating", { loadedBytes: 0 });
  const signal = options.signal;
  const signed = await settle(report, signal, () =>
    resolveUrl.call(source.attachments, target.parentId, target.attachmentId, signal ? { signal } : {}),
  );
  const response = await fetchSigned(report, { url: signed.url, options });
  const declared = declaredLength(response);
  const contentType = response.headers.get("content-type") ?? signed.attachment.contentType;
  try {
    checkLimits(report, options.limits, { totalBytes: declared ?? 0, contentType });
  } catch (error) {
    await response.body?.cancel().catch(() => undefined);
    throw error;
  }
  const chunks = await settle(report, signal, () =>
    readBounded(response, {
      maxBytes: options.limits.maxBytes,
      report,
      ...(declared === undefined ? {} : { declared }),
    }),
  );
  const content = new Blob(chunks, contentType ? { type: contentType } : {});
  report.emit("completed", { loadedBytes: content.size, totalBytes: content.size, determinate: true });
  return Object.freeze({ attachment: signed.attachment, content });
}

async function fetchSigned(
  report: Report,
  request: { readonly url: string; readonly options: AttachmentDownloadOptions },
): Promise<Response> {
  const { signal } = request.options;
  const fetchImpl = request.options.fetch ?? globalThis.fetch;
  const response = await settle(report, signal, () =>
    fetchImpl(request.url, { credentials: "omit", ...(signal === undefined ? {} : { signal }) }),
  );
  if (response.ok) return response;
  await response.body?.cancel().catch(() => undefined);
  throw failure(report, { reason: responseFailure(response.status), message: `Download answered ${response.status}.` });
}

interface Report {
  readonly operation: AttachmentTransferOperation;
  /** The byte count of the most recent event, carried into a terminal failure. */
  readonly lastLoadedBytes: number;
  emit(
    phase: AttachmentTransferPhase,
    progress: { loadedBytes: number; totalBytes?: number; determinate?: boolean },
  ): void;
}

function reporter(operation: AttachmentTransferOperation, onProgress: AttachmentTransferOptions["onProgress"]): Report {
  let lastLoadedBytes = 0;
  return {
    operation,
    get lastLoadedBytes() {
      return lastLoadedBytes;
    },
    emit(phase, progress) {
      lastLoadedBytes = progress.loadedBytes;
      onProgress?.(
        Object.freeze({
          operation,
          phase,
          loadedBytes: progress.loadedBytes,
          ...(progress.totalBytes === undefined ? {} : { totalBytes: progress.totalBytes }),
          determinate: progress.determinate ?? false,
        }),
      );
    },
  };
}

/** Run one network step and translate whatever it throws into a typed transfer failure. */
async function settle<R>(report: Report, signal: AbortSignal | undefined, step: () => Promise<R>): Promise<R> {
  if (signal?.aborted) throw failure(report, ABORTED);
  try {
    return await step();
  } catch (error) {
    if (error instanceof HonuaAttachmentTransferError) throw error;
    if (signal?.aborted) throw failure(report, { ...ABORTED, cause: error });
    if (error instanceof HonuaCapabilityNotSupportedError) throw error;
    const reason = isAuthorizationLossError(error) ? "authorization-lost" : "transport-failed";
    throw failure(report, { reason, message: "The attachment transfer did not complete.", cause: error });
  }
}

function requireAccepted(report: Report, outcome: AttachmentEditOutcome): void {
  if (outcome.success) return;
  const reason = isAuthorizationLossOutcome(outcome) ? "authorization-lost" : "rejected";
  throw failure(report, {
    reason,
    message: outcome.error?.description ?? "The server rejected the attachment operation.",
  });
}

interface TransferFailure {
  readonly reason: AttachmentTransferFailureReason;
  readonly message: string;
  readonly cause?: unknown;
}

const ABORTED: TransferFailure = Object.freeze({ reason: "aborted", message: "The transfer was aborted." });

function failure(report: Report, failed: TransferFailure): HonuaAttachmentTransferError {
  report.emit(failed.reason === "aborted" ? "aborted" : "failed", { loadedBytes: report.lastLoadedBytes });
  return new HonuaAttachmentTransferError(
    { reason: failed.reason, operation: report.operation },
    failed.message,
    failed.cause,
  );
}

function requireValidLimits(limits: AttachmentTransferLimits): void {
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) {
    throw new TypeError("limits.maxBytes must be a positive safe integer.");
  }
}

/** Refuses an oversized or disallowed payload through `failure`, so progress reaches a terminal phase. */
function checkLimits(
  report: Report,
  limits: AttachmentTransferLimits,
  payload: { totalBytes: number; contentType: string | undefined },
): void {
  if (payload.totalBytes > limits.maxBytes) {
    throw failure(report, { reason: "limit-exceeded", message: "The attachment exceeds maxBytes." });
  }
  const allowed = limits.allowedContentTypes;
  if (allowed === undefined) return;
  const type = payload.contentType?.split(";")[0]?.trim().toLowerCase();
  if (!type || !allowed.some((candidate) => candidate.toLowerCase() === type)) {
    throw failure(report, { reason: "content-type-refused", message: "The attachment media type is not allowed." });
  }
}

async function readBounded(
  response: Response,
  bounds: { maxBytes: number; report: Report; declared?: number },
): Promise<Uint8Array<ArrayBuffer>[]> {
  // A response without a body stream has no content under Fetch, so there is nothing to read or bound.
  const reader = response.body?.getReader();
  if (!reader) return [];
  try {
    return await readChunks(reader, bounds);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

async function readChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  bounds: { maxBytes: number; report: Report; declared?: number },
): Promise<Uint8Array<ArrayBuffer>[]> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loadedBytes = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    loadedBytes += next.value.byteLength;
    if (loadedBytes > bounds.maxBytes) {
      throw failure(bounds.report, { reason: "limit-exceeded", message: "The download exceeded maxBytes." });
    }
    chunks.push(new Uint8Array(next.value));
    const totalBytes = bounds.declared;
    bounds.report.emit("transferring", {
      loadedBytes,
      ...(totalBytes === undefined ? {} : { totalBytes }),
      determinate: true,
    });
  }
  return chunks;
}

function payloadBytes(attachment: Blob | File | string): number {
  return typeof attachment === "string" ? encoder.encode(attachment).byteLength : attachment.size;
}

/** Every requested id has a successful outcome naming it; a missing outcome counts as not deleted. */
function coversEveryRequest(requested: AttachmentDelete["attachmentIds"], outcomes: readonly AttachmentEditOutcome[]) {
  const deleted = new Set(
    outcomes.filter((o) => o.success && o.attachmentId !== undefined).map((o) => String(o.attachmentId)),
  );
  return requested.every((id) => deleted.has(String(id)));
}

function contentTypeOf(request: AttachmentAdd): string | undefined {
  if (request.contentType) return request.contentType;
  return typeof request.attachment === "string" ? undefined : request.attachment.type || undefined;
}

function declaredLength(response: Response): number | undefined {
  const header = response.headers.get("content-length");
  const value = header === null ? Number.NaN : Number(header);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function responseFailure(status: number): AttachmentTransferFailureReason {
  return isAuthorizationLossStatus(status) ? "authorization-lost" : "transport-failed";
}
