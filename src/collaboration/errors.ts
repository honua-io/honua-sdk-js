import { HonuaSdkError } from "../core/error-envelope.js";
import type { MapCollaborationErrorCode } from "./types.js";

export class HonuaCollaborationError extends HonuaSdkError {
  public readonly reason: MapCollaborationErrorCode;
  public readonly details: unknown;
  public readonly retryAfterMs: number | undefined;
  public readonly resyncRequired: boolean;

  public constructor(
    code: MapCollaborationErrorCode,
    message: string,
    options: {
      readonly details?: unknown;
      readonly retryAfterMs?: number;
      readonly resyncRequired?: boolean;
      readonly cause?: unknown;
    } = {},
  ) {
    const resyncRequired = options.resyncRequired ?? (code === "resync-required" || code === "stale-cursor");
    super("app.collaboration", message, {
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      context: {
        reason: code,
        resyncRequired,
        ...(options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs }),
      },
    });
    this.name = "HonuaCollaborationError";
    this.reason = code;
    this.details = options.details;
    this.retryAfterMs = options.retryAfterMs;
    this.resyncRequired = resyncRequired;
  }
}

export function isHonuaCollaborationError(error: unknown): error is HonuaCollaborationError {
  return error instanceof HonuaCollaborationError;
}
