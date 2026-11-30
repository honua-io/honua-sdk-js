/**
 * Related records for `<honua-feature-inspection>` and
 * `<honua-feature-table-records>` through the canonical `Source.queryRelated`,
 * with the window enforced upstream by `RelatedQuery.pagination`.
 *
 * @module
 */

import type { Source } from "../contract/types.js";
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
  readonly source: Source<T>;
  readonly target: SourceQualifiedFeatureSelectionTarget;
  readonly relationship: { readonly id: number; readonly outFields?: readonly string[] };
  readonly offset: number;
  readonly limit: number;
  readonly signal: AbortSignal;
}

/**
 * Read `limit` related records of one feature starting at `offset`. The source
 * sends the window to the server and refuses a server that ignores it, so the
 * response is bounded before it is read.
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
