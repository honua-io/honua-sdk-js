import type { HonuaOgcAggregateResponse, OgcAggregateRequest } from "../ogc-aggregate.js";
import type { OgcApiLayoutMode } from "../ogc-endpoint-layout.js";
import { requestedLookaheadRows, requestedPageLimitBehavior } from "../page-limit.js";
import type { HonuaProtocolTransportCarrier, HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  HonuaOgcCollectionMetadata,
  HonuaOgcCollectionsResponse,
  HonuaOgcConformanceResponse,
  HonuaOgcFeatureCollectionResponse,
  HonuaOgcFeatureResponse,
  HonuaOgcLandingResponse,
  HonuaOgcQueryablesResponse,
  OgcCollectionRequest,
  OgcCreateItemRequest,
  OgcDeleteItemRequest,
  OgcEndpointLayout,
  OgcH3Request,
  OgcItemRequest,
  OgcItemsRequest,
  OgcMetadataRequest,
  OgcPatchItemRequest,
  OgcReplaceItemRequest,
} from "../types.js";
import { normalizeMaxPages, normalizeOffset, normalizePageSize, normalizeTotalLimit } from "./helpers.js";
import {
  type OgcItemsPageRequest,
  type OgcItemsReadEnd,
  drainOgcItemPages,
  withOgcItemsPage,
} from "./ogc-pagination.js";
import type {
  HonuaOgcCollectionCreateItemRequest,
  HonuaOgcCollectionDeleteItemRequest,
  HonuaOgcCollectionH3Request,
  HonuaOgcCollectionItemRequest,
  HonuaOgcCollectionItemsAllRequest,
  HonuaOgcCollectionItemsRequest,
  HonuaOgcCollectionPatchItemRequest,
  HonuaOgcCollectionReplaceItemRequest,
  HonuaOgcCollectionRequest,
  HonuaOgcCreateItemRequest,
  HonuaOgcDeleteItemRequest,
  HonuaOgcFeatureCollectionOptions,
  HonuaOgcFeaturesOptions,
  HonuaOgcH3Request,
  HonuaOgcItemRequest,
  HonuaOgcItemsAllRequest,
  HonuaOgcItemsRequest,
  HonuaOgcMetadataRequest,
  HonuaOgcPatchItemRequest,
  HonuaOgcReplaceItemRequest,
} from "./types.js";

/** Narrow structural OGC API Features wire surface implemented by `HonuaClient` and `ogcFeatures(transport)`. */
export interface HonuaOgcFeaturesClient extends HonuaProtocolTransportCarrier {
  resolveOgcFeaturesLayout(mode?: OgcApiLayoutMode): Promise<OgcEndpointLayout>;
  getOgcFeaturesLanding(request?: OgcMetadataRequest): Promise<HonuaOgcLandingResponse>;
  getOgcFeaturesConformance(request?: OgcMetadataRequest): Promise<HonuaOgcConformanceResponse>;
  listOgcCollections(request?: OgcMetadataRequest): Promise<HonuaOgcCollectionsResponse>;
  getOgcCollection(request: OgcCollectionRequest): Promise<HonuaOgcCollectionMetadata>;
  getOgcQueryables(request: OgcCollectionRequest): Promise<HonuaOgcQueryablesResponse>;
  queryOgcH3(request: OgcH3Request): Promise<HonuaOgcFeatureCollectionResponse>;
  listOgcItems(request: OgcItemsRequest): Promise<HonuaOgcFeatureCollectionResponse>;
  aggregateOgcItems(request: OgcAggregateRequest): Promise<HonuaOgcAggregateResponse>;
  getOgcItem(request: OgcItemRequest): Promise<HonuaOgcFeatureResponse>;
  createOgcItem(request: OgcCreateItemRequest): Promise<HonuaOgcFeatureResponse>;
  replaceOgcItem(request: OgcReplaceItemRequest): Promise<HonuaOgcFeatureResponse>;
  patchOgcItem(request: OgcPatchItemRequest): Promise<HonuaOgcFeatureResponse>;
  deleteOgcItem(request: OgcDeleteItemRequest): Promise<void>;
}

function asOgcFeaturesClient(target: HonuaProtocolTransportTarget): HonuaOgcFeaturesClient {
  return target as unknown as HonuaOgcFeaturesClient;
}

async function resolveInjectedLayout(
  client: HonuaProtocolTransportTarget,
  mode: OgcApiLayoutMode | undefined,
): Promise<OgcEndpointLayout | undefined> {
  if (mode === undefined || mode === "honua-facade") return undefined;
  return asOgcFeaturesClient(client).resolveOgcFeaturesLayout(mode);
}

export class HonuaOgcFeatures {
  public readonly client: HonuaProtocolTransportTarget;
  private readonly layoutMode: OgcApiLayoutMode | undefined;

  public constructor(options: HonuaOgcFeaturesOptions) {
    this.client = options.client;
    this.layoutMode = options.layout;
  }

  private layout(): Promise<OgcEndpointLayout | undefined> {
    return resolveInjectedLayout(this.client, this.layoutMode);
  }

  public collection(collectionId: string | number): HonuaOgcFeatureCollection {
    return new HonuaOgcFeatureCollection({
      client: this.client,
      collectionId,
      ...(this.layoutMode ? { layout: this.layoutMode } : {}),
    });
  }

  public async landing(request: HonuaOgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcFeaturesLanding({ ...request, ...(layout ? { layout } : {}) });
  }

  public async conformance(request: HonuaOgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcFeaturesConformance({ ...request, ...(layout ? { layout } : {}) });
  }

  public async collections(request: HonuaOgcMetadataRequest = {}): Promise<HonuaOgcCollectionsResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).listOgcCollections({ ...request, ...(layout ? { layout } : {}) });
  }

  public async getCollection(request: HonuaOgcCollectionRequest): Promise<HonuaOgcCollectionMetadata> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcCollection({ ...request, ...(layout ? { layout } : {}) });
  }

  public async queryables(request: HonuaOgcCollectionRequest): Promise<HonuaOgcQueryablesResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcQueryables({ ...request, ...(layout ? { layout } : {}) });
  }

  public async items(request: HonuaOgcItemsRequest): Promise<HonuaOgcFeatureCollectionResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).listOgcItems({ ...request, ...(layout ? { layout } : {}) });
  }

  /** H3 hexagonal grid aggregation for a collection (`GET /ogc/features/collections/{collectionId}/h3`). */
  public async queryH3(request: HonuaOgcH3Request): Promise<HonuaOgcFeatureCollectionResponse> {
    return asOgcFeaturesClient(this.client).queryOgcH3({ ...request, layout: await this.layout() });
  }

  public async itemsAll(request: HonuaOgcItemsAllRequest): Promise<HonuaOgcFeatureResponse[]> {
    return collectAllOgcItems(request, (pageRequest) => this.items(withOgcItemsPage(request, pageRequest)));
  }

  public async item(request: HonuaOgcItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcItem({ ...request, ...(layout ? { layout } : {}) });
  }

  public async createItem(request: HonuaOgcCreateItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).createOgcItem({ ...request, ...(layout ? { layout } : {}) });
  }

  public async replaceItem(request: HonuaOgcReplaceItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).replaceOgcItem({ ...request, ...(layout ? { layout } : {}) });
  }

  public async patchItem(request: HonuaOgcPatchItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).patchOgcItem({ ...request, ...(layout ? { layout } : {}) });
  }

  public async deleteItem(request: HonuaOgcDeleteItemRequest): Promise<void> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).deleteOgcItem({ ...request, ...(layout ? { layout } : {}) });
  }
}

export class HonuaOgcFeatureCollection {
  public readonly client: HonuaProtocolTransportTarget;
  public readonly collectionId: string | number;
  private readonly layoutMode: OgcApiLayoutMode | undefined;

  public constructor(options: HonuaOgcFeatureCollectionOptions) {
    this.client = options.client;
    this.collectionId = options.collectionId;
    this.layoutMode = options.layout;
  }

  private layout(): Promise<OgcEndpointLayout | undefined> {
    return resolveInjectedLayout(this.client, this.layoutMode);
  }

  public async metadata(request: HonuaOgcMetadataRequest = {}): Promise<HonuaOgcCollectionMetadata> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcCollection({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async queryables(request: HonuaOgcMetadataRequest = {}): Promise<HonuaOgcQueryablesResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcQueryables({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async items(request: HonuaOgcCollectionItemsRequest = {}): Promise<HonuaOgcFeatureCollectionResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).listOgcItems({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  /** Named figures over the features the query matches, in one request (Honua aggregate extension). */
  public async aggregate(
    request: Omit<OgcAggregateRequest, "collectionId" | "layout">,
  ): Promise<HonuaOgcAggregateResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).aggregateOgcItems({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  /** H3 hexagonal grid aggregation for this collection (`GET /ogc/features/collections/{collectionId}/h3`). */
  public async queryH3(request: HonuaOgcCollectionH3Request): Promise<HonuaOgcFeatureCollectionResponse> {
    return asOgcFeaturesClient(this.client).queryOgcH3({
      ...request,
      collectionId: this.collectionId,
      layout: await this.layout(),
    });
  }

  public async itemsAll(request: HonuaOgcCollectionItemsAllRequest = {}): Promise<HonuaOgcFeatureResponse[]> {
    return collectAllOgcItems(request, (pageRequest) => this.items(withOgcItemsPage(request, pageRequest)));
  }

  public async *itemsStream(
    request: HonuaOgcCollectionItemsAllRequest = {},
  ): AsyncGenerator<HonuaOgcFeatureResponse[], void, undefined> {
    yield* drainOgcItemPages((pageRequest) => this.items(withOgcItemsPage(request, pageRequest)), {
      pageSize: normalizePageSize(request.pageSize, request.limit),
      maxPages: normalizeMaxPages(request.maxPages),
      startOffset: normalizeOffset(request.offset),
      onPageLimit: requestedPageLimitBehavior(request),
    });
  }

  public async item(request: HonuaOgcCollectionItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).getOgcItem({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async createItem(request: HonuaOgcCollectionCreateItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).createOgcItem({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async replaceItem(request: HonuaOgcCollectionReplaceItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).replaceOgcItem({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async patchItem(request: HonuaOgcCollectionPatchItemRequest): Promise<HonuaOgcFeatureResponse> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).patchOgcItem({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }

  public async deleteItem(request: HonuaOgcCollectionDeleteItemRequest): Promise<void> {
    const layout = await this.layout();
    return asOgcFeaturesClient(this.client).deleteOgcItem({
      ...request,
      collectionId: this.collectionId,
      ...(layout ? { layout } : {}),
    });
  }
}

interface OgcItemsAllPaging {
  readonly limit?: number;
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly offset?: number;
}

/** Every item a multi-page `/items` read returned, plus where the read stopped against the server's match count. */
export interface OgcItemsAllRead {
  readonly features: HonuaOgcFeatureResponse[];
  readonly end: OgcItemsReadEnd;
}

/**
 * `collection.itemsAll` that also reports the server's `numberMatched`, so a
 * caller-bounded read can tell a complete answer from one the server cut short.
 */
export function readAllOgcCollectionItems(
  collection: HonuaOgcFeatureCollection,
  request: HonuaOgcCollectionItemsAllRequest,
): Promise<OgcItemsAllRead> {
  return readAllOgcItems(request, (pageRequest) => collection.items(withOgcItemsPage(request, pageRequest)));
}

async function collectAllOgcItems(
  request: OgcItemsAllPaging,
  fetchPage: (pageRequest: OgcItemsPageRequest) => Promise<HonuaOgcFeatureCollectionResponse>,
): Promise<HonuaOgcFeatureResponse[]> {
  return (await readAllOgcItems(request, fetchPage)).features;
}

async function readAllOgcItems(
  request: OgcItemsAllPaging,
  fetchPage: (pageRequest: OgcItemsPageRequest) => Promise<HonuaOgcFeatureCollectionResponse>,
): Promise<OgcItemsAllRead> {
  const totalLimit = normalizeTotalLimit(request.limit);
  const features: HonuaOgcFeatureResponse[] = [];
  const pages = drainOgcItemPages(fetchPage, {
    pageSize: normalizePageSize(request.pageSize, request.limit),
    maxPages: normalizeMaxPages(request.maxPages),
    startOffset: normalizeOffset(request.offset),
    onPageLimit: requestedPageLimitBehavior(request),
    lookaheadRows: requestedLookaheadRows(request),
    ...(totalLimit !== undefined ? { totalLimit } : {}),
  });
  let page = await pages.next();
  while (!page.done) {
    features.push(...page.value);
    page = await pages.next();
  }
  const overLimit = totalLimit !== undefined && features.length > totalLimit;
  return { features: overLimit ? features.slice(0, totalLimit) : features, end: page.value };
}

export function createHonuaOgcFeatures(client: HonuaProtocolTransportTarget): HonuaOgcFeatures {
  return new HonuaOgcFeatures({ client });
}
