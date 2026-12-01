import {
  type HonuaErrorCode,
  type HonuaErrorOptions,
  HonuaSdkError,
  mergeHonuaErrorContext,
} from "../core/error-envelope.js";

export type HonuaCogErrorCode =
  | "invalid-candidate"
  | "unsafe-asset-url"
  | "invalid-range"
  | "request-limit-exceeded"
  | "byte-limit-exceeded"
  | "range-unsupported"
  | "cors-unavailable"
  | "redirect-disallowed"
  | "http-error"
  | "invalid-range-response"
  | "range-overflow"
  | "whole-file-disallowed"
  | "asset-changed"
  | "unsupported-format"
  | "unsupported-crs"
  | "unsupported-extent"
  | "unsupported-nodata"
  | "unsupported-sample-type"
  | "invalid-metadata"
  | "invalid-window"
  | "render-unavailable"
  | "render-overflow"
  | "encoding-failed"
  | "map-conflict"
  | "map-mutation-failed"
  | "source-drift"
  | "decoder-failed"
  | "aborted"
  | "obsolete-read"
  | "disposed";

const COG_SDK_CODES: Readonly<Record<HonuaCogErrorCode, HonuaErrorCode>> = {
  "invalid-candidate": "core.cog.validation",
  "unsafe-asset-url": "core.cog.validation",
  "invalid-range": "core.cog.validation",
  "request-limit-exceeded": "core.cog.limit",
  "byte-limit-exceeded": "core.cog.limit",
  "range-unsupported": "core.cog.capability",
  "cors-unavailable": "core.cog.capability",
  "redirect-disallowed": "core.cog.capability",
  "http-error": "core.cog.protocol",
  "invalid-range-response": "core.cog.protocol",
  "range-overflow": "core.cog.limit",
  "whole-file-disallowed": "core.cog.capability",
  "asset-changed": "core.cog.validation",
  "unsupported-format": "core.cog.capability",
  "unsupported-crs": "core.cog.capability",
  "unsupported-extent": "core.cog.capability",
  "unsupported-nodata": "core.cog.capability",
  "unsupported-sample-type": "core.cog.capability",
  "invalid-metadata": "core.cog.validation",
  "invalid-window": "core.cog.validation",
  "render-unavailable": "core.cog.capability",
  "render-overflow": "core.cog.limit",
  "encoding-failed": "core.cog.internal",
  "map-conflict": "core.cog.validation",
  "map-mutation-failed": "core.cog.internal",
  "source-drift": "core.cog.validation",
  "decoder-failed": "core.cog.internal",
  aborted: "core.cog.cancelled",
  "obsolete-read": "core.cog.cancelled",
  disposed: "core.cog.cancelled",
};

/** Typed, fail-closed error from the direct COG boundary. */
export class HonuaCogError extends HonuaSdkError {
  readonly reason: HonuaCogErrorCode;

  constructor(code: HonuaCogErrorCode, message: string, options?: HonuaErrorOptions) {
    super(COG_SDK_CODES[code] ?? "core.cog.internal", message, {
      ...options,
      context: mergeHonuaErrorContext({ reason: code }, options?.context),
    });
    this.name = "HonuaCogError";
    this.reason = code;
  }
}
