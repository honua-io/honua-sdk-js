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
 * Thrown when a multi-page read cannot reach the end of the results: the server
 * reports more matches than it will page through, so returning the pages read
 * would silently drop features.
 */
export class HonuaResultTruncatedError extends HonuaSdkError {
  public readonly itemsRead: number;
  public readonly itemsMatched: number | undefined;

  public constructor(input: { readonly itemsRead: number; readonly itemsMatched?: number }) {
    const matched = input.itemsMatched === undefined ? "more" : String(input.itemsMatched);
    super(
      "core.result-truncated",
      `The server stopped paging after ${input.itemsRead} results but reports ${matched} matching. Narrow the query so the complete result can be read.`,
      {
        context: {
          itemsRead: input.itemsRead,
          ...(input.itemsMatched === undefined ? {} : { itemsMatched: input.itemsMatched }),
        },
      },
    );
    this.name = "HonuaResultTruncatedError";
    this.itemsRead = input.itemsRead;
    this.itemsMatched = input.itemsMatched;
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
 * Rows a contract `Source` added to a bounded multi-page read only to learn
 * whether more rows exist. Like `onPageLimit`, it is internal plumbing rather
 * than a public request member.
 */
export function requestedLookaheadRows(request: object): number {
  const rows = (request as { readonly lookaheadRows?: unknown }).lookaheadRows;
  return typeof rows === "number" && Number.isSafeInteger(rows) && rows > 0 ? rows : 0;
}

/**
 * Rows a contract `Source` caps a multi-page read at, so the read stops on its
 * row budget rather than on a page count. Like `onPageLimit`, it is internal
 * plumbing rather than a public request member.
 */
export function requestedMaxRecords(request: object): number | undefined {
  const rows = (request as { readonly maxRecords?: unknown }).maxRecords;
  return typeof rows === "number" && Number.isSafeInteger(rows) && rows >= 0 ? rows : undefined;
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
