/**
 * Related records and attachments for `<honua-feature-inspection>` and
 * `<honua-feature-table-records>` through the canonical source, with the
 * window enforced upstream: `RelatedQuery.pagination` for related records and
 * `AttachmentApi.listPage` for attachments where the protocol pages them.
 *
 * @module
 */

import type { AttachmentInfo, ProtocolNeutralSource } from "../contract/types.js";
import type { HonuaFieldInfo, HonuaTypedFeature } from "../core/types.js";
import type { SourceQualifiedFeatureSelectionTarget } from "../exploration/types.js";

/** One related-record window for one feature, as the canonical source returned it. */
export interface HonuaRelatedRecordWindow<T = Record<string, unknown>> {
  readonly items: readonly HonuaTypedFeature<T>[];
  /** The rows before this window plus the rows in it; a lower bound while `truncated`. */
  readonly total: number;
  /** True when the server reported related records past this window. */
  readonly truncated: boolean;
  readonly fields?: readonly HonuaFieldInfo[];
}

export interface HonuaRelatedRecordWindowRequest<T = Record<string, unknown>> {
  readonly source: ProtocolNeutralSource<T>;
  readonly target: SourceQualifiedFeatureSelectionTarget;
  readonly relationship: { readonly id: number; readonly outFields?: readonly string[] };
  readonly offset: number;
  readonly limit: number;
  readonly signal: AbortSignal;
}

/**
 * Read `limit` related records of one feature starting at `offset`. The source
 * sends the window to the server (REST `resultOffset`/`resultRecordCount`,
 * gRPC `page_size`) and refuses a response with more than `limit` rows.
 */
export async function loadRelatedRecordWindow<T>(
  request: HonuaRelatedRecordWindowRequest<T>,
): Promise<HonuaRelatedRecordWindow<T>> {
  const outFields = request.relationship.outFields;
  const result = await request.source.queryRelated<T>({
    relationshipId: request.relationship.id,
    sourceIds: [request.target.id],
    ...(outFields && outFields.length > 0 ? { outFields } : {}),
    returnGeometry: false,
    pagination: { offset: request.offset, limit: request.limit },
    signal: request.signal,
  });
  const items = result.groups.flatMap((group) => group.features);
  return {
    items,
    total: request.offset + items.length,
    truncated: result.exceededTransferLimit === true,
    ...(result.fields ? { fields: result.fields } : {}),
  };
}

export interface HonuaAttachmentWindowRequest<T = Record<string, unknown>> {
  readonly source: ProtocolNeutralSource<T>;
  readonly target: SourceQualifiedFeatureSelectionTarget;
  readonly offset: number;
  readonly limit: number;
  readonly signal: AbortSignal;
}

/**
 * The canonical bounded attachment loader for a source whose protocol pages
 * attachment lists, or `undefined` when it cannot bound them.
 */
export function attachmentWindowLoader<T>(
  source: ProtocolNeutralSource<T>,
): ((request: HonuaAttachmentWindowRequest<T>) => Promise<HonuaAttachmentWindow>) | undefined {
  if (!source.attachments.listPage) return undefined;
  return async (request) => {
    const page = await source.attachments.listPage?.(request.target.id, {
      offset: request.offset,
      limit: request.limit,
      signal: request.signal,
    });
    const items = page?.items ?? [];
    return { items, total: request.offset + items.length, truncated: page?.truncated === true };
  };
}

/** One attachment window for one feature. `total` is a lower bound while `truncated`. */
export interface HonuaAttachmentWindow {
  readonly items: readonly AttachmentInfo[];
  readonly total: number;
  readonly truncated: boolean;
}
