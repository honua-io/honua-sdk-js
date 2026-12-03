import { HonuaSdkError } from "./error-envelope.js";

/**
 * What a multi-page read does when `maxPages` stops it while the server still
 * reports more results: `"truncate"` (the default) returns the pages read so
 * far, `"error"` throws {@link HonuaPageLimitError}.
 */
export type HonuaPageLimitBehavior = "truncate" | "error";

/** Thrown when a multi-page read reaches its page limit while more results remain. */
export class HonuaPageLimitError extends HonuaSdkError {
  public readonly maxPages: number;

  public constructor(maxPages: number) {
    super(
      "core.page-limit-exceeded",
      `Stopped after ${maxPages} pages before the server reported the end of the results. Raise pagination.maxPages to read the complete result.`,
      { context: { maxPages } },
    );
    this.name = "HonuaPageLimitError";
    this.maxPages = maxPages;
  }
}

/**
 * The page-limit behavior a contract `Source` attached to a core multi-page
 * request. It is internal plumbing rather than a public request member, so
 * direct core callers keep the truncating default.
 */
export function requestedPageLimitBehavior(request: object): HonuaPageLimitBehavior | undefined {
  const behavior = (request as { readonly onPageLimit?: unknown }).onPageLimit;
  return behavior === "error" || behavior === "truncate" ? behavior : undefined;
}

/**
 * Called after a paging loop ends. `pagesRead === maxPages` means the loop ran
 * out of pages rather than reaching the end of the results; `budgetMet` marks a
 * loop that stopped because it already holds every record it was asked for.
 */
export function enforcePageLimit(input: {
  readonly pagesRead: number;
  readonly maxPages: number;
  readonly onPageLimit: HonuaPageLimitBehavior | undefined;
  readonly budgetMet?: boolean;
}): void {
  if (input.onPageLimit !== "error" || input.budgetMet || input.pagesRead < input.maxPages) return;
  throw new HonuaPageLimitError(input.maxPages);
}
