import type { Client } from "@connectrpc/connect";
import type { FeatureService } from "../gen/geospatial/v1/feature_service_pb.js";
import { HonuaCapabilityNotSupportedError, HonuaGrpcError } from "./errors.js";
import { GRPC_INTERNAL, GRPC_UNIMPLEMENTED } from "./grpc-status.js";
import type {
  ApplyServiceEditsRequest,
  HonuaApplyServiceEditsResponse,
  HonuaRelatedRecordsResponse,
  QueryRelatedRecordsRequest,
} from "./types.js";

type GrpcAdapterModule = typeof import("./grpc-adapter.js");
type FeatureClient = Client<typeof FeatureService>;

/**
 * FeatureService methods the gRPC retry interceptor may replay. Only reads: every write
 * (edits, service edits, attachment uploads and deletes) runs once, retried only by the
 * caller with an idempotency key, so a lost response can never duplicate rows.
 */
export const REPLAY_SAFE_GRPC_METHODS: ReadonlySet<string> = new Set([
  "DescribeService",
  "DescribeLayer",
  "QueryFeatures",
  "QueryRelatedRecords",
  "ListAttachments",
  "GetAttachmentUrl",
]);

/** Upper bound on QueryRelatedRecords continuation pages for one call. */
export const MAX_RELATED_RECORD_PAGES = 1000;

/**
 * QueryRelatedRecords over gRPC-Web, following page tokens; no REST fallback.
 * A request with `resultRecordCount` stops once its window is filled and
 * reports the rest through `exceededTransferLimit`.
 */
export async function queryRelatedRecordsOverGrpc(
  adapter: GrpcAdapterModule,
  client: FeatureClient,
  request: QueryRelatedRecordsRequest,
): Promise<HonuaRelatedRecordsResponse> {
  const page = async (pageToken: string) => {
    try {
      return await client.queryRelatedRecords(
        adapter.toProtoRelatedRequest(request, pageToken),
        request.signal ? { signal: request.signal } : undefined,
      );
    } catch (error) {
      throw asCapabilityGap(adapter.wrapConnectError(error), "queryRelated", request);
    }
  };
  const count = request.resultRecordCount;
  const offset = request.resultOffset ?? 0;
  requireReachableWindow(offset, count);
  const { pages, next } = await walkRelatedPages(page, count === undefined ? undefined : offset + count);
  const merged = adapter.fromProtoRelatedPages(pages);
  return count === undefined
    ? merged
    : adapter.windowRelatedResponse(merged, { offset, count, morePages: next !== "" });
}

type RelatedPage = Awaited<ReturnType<FeatureClient["queryRelatedRecords"]>>;

/** Follow continuation tokens until the last page, or until `rowsWanted` rows have arrived. */
async function walkRelatedPages(
  page: (pageToken: string) => Promise<RelatedPage>,
  rowsWanted: number | undefined,
): Promise<{ pages: RelatedPage[]; next: string }> {
  const pages = [await page("")];
  const seen = new Set<string>();
  let rows = rowCount(pages[0]);
  let next = pages[0]?.nextPageToken ?? "";
  while (next && (rowsWanted === undefined || rows < rowsWanted)) {
    if (pages.length >= MAX_RELATED_RECORD_PAGES || seen.has(next)) {
      // A repeated or endless continuation token is a server protocol violation (INTERNAL).
      throw new HonuaGrpcError(
        GRPC_INTERNAL,
        `QueryRelatedRecords did not finish within ${MAX_RELATED_RECORD_PAGES} distinct pages.`,
      );
    }
    seen.add(next);
    const response = await page(next);
    pages.push(response);
    rows += rowCount(response);
    next = response.nextPageToken;
  }
  return { pages, next };
}

function rowCount(page: { readonly groups: readonly { readonly features: readonly unknown[] }[] } | undefined): number {
  return page?.groups.reduce((sum, group) => sum + group.features.length, 0) ?? 0;
}

/** A window the page budget cannot reach is refused before any request, not reported as a server fault. */
function requireReachableWindow(offset: number, count: number | undefined): void {
  if (count === undefined || Math.ceil((offset + count) / count) <= MAX_RELATED_RECORD_PAGES) return;
  throw new RangeError(
    `A related-record window at offset ${offset} needs more than ${MAX_RELATED_RECORD_PAGES} pages of ${count}; raise the limit or narrow the origins.`,
  );
}

/** ApplyServiceEdits over gRPC-Web; no REST fallback and never replayed automatically. */
export async function applyServiceEditsOverGrpc(
  adapter: GrpcAdapterModule,
  client: FeatureClient,
  request: ApplyServiceEditsRequest,
): Promise<HonuaApplyServiceEditsResponse> {
  const protoRequest = adapter.toProtoApplyServiceEditsRequest(request);
  try {
    const response = await client.applyServiceEdits(
      protoRequest,
      request.signal ? { signal: request.signal } : undefined,
    );
    return adapter.fromProtoApplyServiceEditsResponse(response, protoRequest);
  } catch (error) {
    throw asCapabilityGap(adapter.wrapConnectError(error), "applyServiceEdits", { serviceId: request.serviceId });
  }
}

function asCapabilityGap(error: Error, capability: string, target: { serviceId: string; layerId?: number }): Error {
  if (!(error instanceof HonuaGrpcError) || error.grpcCode !== GRPC_UNIMPLEMENTED) return error;
  const scope = target.layerId === undefined ? target.serviceId : `${target.serviceId}/${target.layerId}`;
  return new HonuaCapabilityNotSupportedError(capability, "grpc", scope, { cause: error });
}
