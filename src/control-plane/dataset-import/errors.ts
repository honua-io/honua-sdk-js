import { HonuaSdkError } from "../../core/error-envelope.js";

const TRANSIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

export class DatasetImportTaskApiError extends HonuaSdkError {
  constructor(readonly status: number) {
    super(
      TRANSIENT_STATUSES.has(status) ? "core.admin.transient" : "core.admin.rejected",
      `Dataset import request failed (${status}).`,
      { context: { statusCode: status } },
    );
    this.name = "DatasetImportTaskApiError";
  }
}
