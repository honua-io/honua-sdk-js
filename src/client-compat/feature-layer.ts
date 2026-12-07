import type { HonuaClient } from "../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import { isRecord } from "../core/internal-guards.js";
import { HonuaResultTruncatedError } from "../core/page-limit.js";
import { numericPathSegment, restLayerPath } from "../core/path-utils.js";
import type {
  ApplyEditsRequest,
  HonuaAddAttachmentResponse,
  HonuaApplyEditsResponse,
  HonuaAttachmentListResponse,
  HonuaDeleteAttachmentsResponse,
  HonuaEditResult,
  HonuaExtent,
  HonuaFeature,
  HonuaFieldInfo,
  HonuaQueryAttachmentsResponse,
  HonuaQueryResponse,
  HonuaRelatedRecordsResponse,
  HonuaUpdateAttachmentResponse,
  QueryMethod,
} from "../core/types.js";
import { responseExceededTransferLimit } from "../core/wire-shared.js";
import { applyToFeatures as applyFeatureEdits } from "../widget-capabilities.js";
import { CompatEventBus, resolveCompatEventBus, safeInvokeCompatListener } from "./event-bus.js";
import {
  type FeatureLayerQueryOptions,
  type FeatureLayerQueryRequest,
  queryOptionsRecord,
  toFeatureLayerQueryRequest,
} from "./feature-layer-query.js";
import { type FeatureLayerTransportClient, createFeatureLayerTransportClient } from "./feature-layer-transport.js";
import { parseFeatureLayerUrl } from "./url.js";

const DEFAULT_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface FeatureLayerCompatOptions {
  /** Service layer URL. Omit when {@link source} holds the features in memory. */
  url?: string;
  /**
   * In-memory graphics. When set without {@link url}, the layer does not call
   * a service. A non-iterable value such as `{}` is an empty client collection,
   * which is how some ArcGIS apps start a layer before `applyEdits`.
   */
  source?: readonly unknown[] | object;
  fields?: readonly unknown[];
  objectIdField?: string;
  geometryType?: string;
  id?: string;
  title?: string;
  outFields?: string | string[];
  definitionExpression?: string;
  renderer?: unknown;
  popupTemplate?: unknown;
  labelingInfo?: unknown[] | unknown;
  labelsVisible?: boolean;
  opacity?: number;
  visible?: boolean;
  minScale?: number;
  maxScale?: number;
  legendEnabled?: boolean;
  listMode?: string;
  featureEffect?: unknown;
  maxAttachmentBytes?: number;
  client?: HonuaClient;
  eventBus?: CompatEventBus;
  /** Esri options the codemod leaves on the constructor, such as fieldConfigurations. */
  [extra: string]: unknown;
}

export type { FeatureLayerQueryOptions } from "./feature-layer-query.js";

export type FeatureLayerQueryAllOptions = FeatureLayerQueryOptions & {
  pageSize?: number;
  maxPages?: number;
};

function objectIdsFromResponse(response: HonuaQueryResponse & { objectIds?: unknown[] }): number[] {
  if (Array.isArray(response.objectIds)) {
    return response.objectIds.map((value) => Number(value)).filter((value) => Number.isFinite(value));
  }
  return (response.features ?? [])
    .map((feature) => extractObjectId(feature))
    .filter((value): value is number => value !== undefined);
}

const DEFAULT_QUERY_ALL_PAGE_SIZE = 2000;
const DEFAULT_QUERY_ALL_MAX_PAGES = 100;

function positiveIntegerOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : fallback;
}

export interface FeatureLayerEditsOptions {
  adds?: unknown[];
  /** Esri `FeatureLayer.applyEdits` name for {@link adds}. */
  addFeatures?: unknown[];
  updates?: unknown[];
  /** Esri `FeatureLayer.applyEdits` name for {@link updates}. */
  updateFeatures?: unknown[];
  deletes?: number[] | string | readonly { objectId?: number }[];
  /** Esri `FeatureLayer.applyEdits` name for {@link deletes}. */
  deleteFeatures?: readonly unknown[];
  rollbackOnFailure?: boolean;
}

export interface FeatureLayerCreateQueryResult {
  where: string;
  outFields: string[];
  returnGeometry: boolean;
}

export interface FeatureLayerQueryCountOptions extends FeatureLayerQueryOptions {}

export interface FeatureLayerQueryRelatedFeaturesOptions {
  relationshipId: number;
  objectIds?: number[] | string;
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
}

export interface FeatureLayerQueryAttachmentsOptions {
  objectIds?: number[] | string;
  where?: string;
  method?: QueryMethod;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
}

export interface FeatureLayerListAttachmentsOptions {
  objectId: number;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
}

export interface FeatureLayerDeleteAttachmentsOptions {
  objectId: number;
  attachmentIds: number[] | string;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
}

export type FeatureLayerAttachmentData = Blob | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string;

export interface FeatureLayerAddAttachmentOptions {
  objectId: number;
  attachment: FeatureLayerAttachmentData;
  name?: string;
  contentType?: string;
  maxAttachmentBytes?: number;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
}

export interface FeatureLayerUpdateAttachmentOptions extends FeatureLayerAddAttachmentOptions {
  attachmentId: number;
}

export interface FeatureLayerQueryExtentResult {
  extent: HonuaExtent | null;
  count?: number;
}

export type FeatureLayerLoadStatusCompat = "not-loaded" | "loading" | "loaded" | "failed";

export interface FeatureLayerHandleCompat {
  remove(): void;
}

export class FeatureLayerCompat {
  public readonly url: string | undefined;
  public readonly source: readonly unknown[] | undefined;
  public readonly fields: readonly unknown[] | undefined;
  private readonly objectIdFieldOption: string | undefined;
  public readonly geometryType: string | undefined;
  public id: string;
  public title: string | undefined;
  public readonly serviceId: string;
  public readonly layerId: number;
  public outFields: string[] | undefined;
  public definitionExpression: string | undefined;
  public renderer: unknown;
  public popupTemplate: unknown;
  private featureEffectValue: unknown;
  public labelingInfo: unknown[];
  public labelsVisible: boolean;
  public opacity: number;
  public visible: boolean;
  public minScale: number;
  public maxScale: number;
  public legendEnabled: boolean;
  public listMode: string;
  /** Populated from layer metadata `extent` when {@link load} succeeds. */
  public fullExtent: HonuaExtent | undefined;
  public loaded: boolean;
  public loadStatus: FeatureLayerLoadStatusCompat;
  public metadata: unknown;
  public timeExtent: { start: Date; end: Date } | undefined;
  public readonly eventBus: CompatEventBus;

  private readonly client: FeatureLayerTransportClient;
  private readonly watchListeners: Map<string, Set<(value: unknown) => void>>;
  private readonly eventListeners: Map<string, Set<(event: unknown) => void>>;
  private readonly maxAttachmentBytes: number;

  public constructor(options: FeatureLayerCompatOptions) {
    const inMemory = options.source !== undefined && options.url === undefined;
    const parsed = inMemory ? undefined : parseFeatureLayerUrl(options.url ?? "");
    this.url = options.url;
    this.source = normalizeFeatureSource(options.source);
    this.fields = options.fields === undefined ? undefined : [...options.fields];
    this.objectIdFieldOption = options.objectIdField;
    this.geometryType = options.geometryType;
    this.serviceId = parsed?.serviceId ?? "memory";
    this.layerId = parsed?.layerId ?? 0;
    this.id = options.id ?? (parsed ? `${this.serviceId}-${this.layerId}` : "memory-feature-layer");
    this.title = options.title;
    this.outFields =
      options.outFields === undefined
        ? undefined
        : Array.isArray(options.outFields)
          ? [...options.outFields]
          : [options.outFields];
    this.definitionExpression = options.definitionExpression;
    this.renderer = options.renderer;
    this.featureEffectValue = options.featureEffect;
    this.popupTemplate = options.popupTemplate;
    this.labelingInfo = Array.isArray(options.labelingInfo)
      ? [...options.labelingInfo]
      : options.labelingInfo === undefined
        ? []
        : [options.labelingInfo];
    this.labelsVisible = options.labelsVisible ?? true;
    this.opacity = normalizeOpacity(options.opacity ?? 1);
    this.visible = options.visible ?? true;
    this.minScale = normalizeScale(options.minScale);
    this.maxScale = normalizeScale(options.maxScale);
    this.legendEnabled = options.legendEnabled ?? true;
    this.fullExtent = undefined;
    this.listMode = options.listMode ?? "show";
    this.loaded = false;
    this.loadStatus = "not-loaded";
    this.metadata = undefined;
    this.timeExtent = undefined;
    this.eventBus = options.eventBus ?? resolveCompatEventBus(options.client) ?? new CompatEventBus();
    this.client = options.client ?? createFeatureLayerTransportClient(parsed?.baseUrl ?? "https://memory.invalid");
    this.watchListeners = new Map();
    this.eventListeners = new Map();
    this.maxAttachmentBytes = normalizeAttachmentSizeLimit(options.maxAttachmentBytes);
  }

  /** The `objectIdField` option, else the object ID field the loaded layer metadata names. */
  public get objectIdField(): string | undefined {
    return this.objectIdFieldOption ?? objectIdFieldFromMetadata(this.metadata);
  }

  public get featureEffect(): unknown {
    return this.featureEffectValue;
  }

  public set featureEffect(value: unknown) {
    this.featureEffectValue = value;
    this.notifyWatchers("featureEffect", value);
    this.eventBus.emit("feature-layer.feature-effect-changed", { featureEffect: value }, this);
  }

  /**
   * Symbol the view should paint for one feature. A feature's own symbol wins.
   * Otherwise the renderer supplies it, and an excluded feature effect replaces
   * the color.
   */
  public symbolForFeature(feature: unknown): unknown | undefined {
    if (feature && typeof feature === "object" && (feature as { symbol?: unknown }).symbol) {
      return (feature as { symbol: unknown }).symbol;
    }
    const base = symbolFromRenderer(this.renderer, feature);
    const where = effectWhere(this.featureEffectValue);
    const excludedEffect = effectString(this.featureEffectValue, "excludedEffect");
    if (where && !featureMatchesWhere(feature, where) && excludedEffect) {
      return excludedSymbol(base, excludedEffect);
    }
    return base;
  }

  public async load(): Promise<FeatureLayerCompat> {
    if (!this.loaded) {
      this.loadStatus = "loading";
      this.notifyWatchers("loadStatus", this.loadStatus);
      this.eventBus.emit(
        "feature-layer.loading",
        { serviceId: this.serviceId, layerId: this.layerId, id: this.id },
        this,
      );
      try {
        this.metadata = this.isInMemory
          ? { fields: this.fields ?? [] }
          : await this.client.getLayerMetadata(this.serviceId, this.layerId);
        this.notifyWatchers("metadata", this.metadata);
        this.fullExtent = extentFromMetadata(this.metadata);
        this.notifyWatchers("fullExtent", this.fullExtent);
        this.loaded = true;
        this.notifyWatchers("loaded", this.loaded);
        this.loadStatus = "loaded";
        this.notifyWatchers("loadStatus", this.loadStatus);
        this.eventBus.emit(
          "feature-layer.loaded",
          { serviceId: this.serviceId, layerId: this.layerId, id: this.id },
          this,
        );
      } catch (error) {
        this.metadata = undefined;
        this.notifyWatchers("metadata", this.metadata);
        this.fullExtent = undefined;
        this.notifyWatchers("fullExtent", this.fullExtent);
        this.loaded = false;
        this.notifyWatchers("loaded", this.loaded);
        this.loadStatus = "failed";
        this.notifyWatchers("loadStatus", this.loadStatus);
        this.eventBus.emit(
          "feature-layer.failed",
          { serviceId: this.serviceId, layerId: this.layerId, id: this.id, error },
          this,
        );
        throw error;
      }
    }
    return this;
  }

  public async when(callback?: (layer: FeatureLayerCompat) => void): Promise<FeatureLayerCompat> {
    const layer = await this.load();
    if (callback) {
      callback(layer);
    }

    return layer;
  }

  public refresh(): void {
    this.loaded = false;
    this.notifyWatchers("loaded", this.loaded);
    this.loadStatus = "not-loaded";
    this.notifyWatchers("loadStatus", this.loadStatus);
    this.metadata = undefined;
    this.notifyWatchers("metadata", this.metadata);
    this.fullExtent = undefined;
    this.notifyWatchers("fullExtent", this.fullExtent);
    this.eventBus.emit(
      "feature-layer.refreshed",
      { serviceId: this.serviceId, layerId: this.layerId, id: this.id },
      this,
    );
  }

  public watch(
    propertyName: "visible" | "loaded" | "labelsVisible" | "legendEnabled",
    listener: (value: boolean) => void,
  ): FeatureLayerHandleCompat;
  public watch(
    propertyName: "opacity" | "minScale" | "maxScale",
    listener: (value: number) => void,
  ): FeatureLayerHandleCompat;
  public watch(
    propertyName: "loadStatus",
    listener: (value: FeatureLayerLoadStatusCompat) => void,
  ): FeatureLayerHandleCompat;
  public watch(propertyName: string, listener: (value: unknown) => void): FeatureLayerHandleCompat;
  public watch(propertyName: string, listener: (value: never) => void): FeatureLayerHandleCompat {
    let listeners = this.watchListeners.get(propertyName);
    if (!listeners) {
      listeners = new Set();
      this.watchListeners.set(propertyName, listeners);
    }
    listeners.add(listener as (value: unknown) => void);

    return {
      remove: () => {
        listeners?.delete(listener as (value: unknown) => void);
      },
    };
  }

  public setVisibility(visible: boolean): void {
    this.visible = visible;
    this.notifyWatchers("visible", this.visible);
    this.eventBus.emit(
      "layer.visibility-changed",
      { layerId: this.id, serviceId: this.serviceId, sublayerId: this.layerId, visible },
      this,
    );
  }

  public setOpacity(opacity: number): void {
    this.opacity = normalizeOpacity(opacity);
    this.notifyWatchers("opacity", this.opacity);
    this.eventBus.emit(
      "layer.opacity-changed",
      { layerId: this.id, serviceId: this.serviceId, sublayerId: this.layerId, opacity: this.opacity },
      this,
    );
  }

  public setRenderer(renderer: unknown): void {
    this.renderer = renderer;
    this.notifyWatchers("renderer", this.renderer);
    this.eventBus.emit("feature-layer.renderer-changed", { layerId: this.id }, this);
  }

  public setPopupTemplate(popupTemplate: unknown): void {
    this.popupTemplate = popupTemplate;
    this.notifyWatchers("popupTemplate", this.popupTemplate);
    this.eventBus.emit("feature-layer.popup-template-changed", { layerId: this.id }, this);
  }

  public setLabelingInfo(labelingInfo: readonly unknown[]): void {
    this.labelingInfo = [...labelingInfo];
    this.notifyWatchers("labelingInfo", this.labelingInfo);
    this.eventBus.emit("feature-layer.labeling-changed", { layerId: this.id }, this);
  }

  public setDefinitionExpression(definitionExpression: string | undefined): void {
    this.definitionExpression = definitionExpression;
    this.notifyWatchers("definitionExpression", this.definitionExpression);
    this.eventBus.emit("feature-layer.definition-expression-changed", { layerId: this.id, definitionExpression }, this);
  }

  public setOutFields(outFields: string | readonly string[] | undefined): void {
    this.outFields = outFields === undefined ? undefined : Array.isArray(outFields) ? [...outFields] : [outFields];
    this.notifyWatchers("outFields", this.outFields);
    this.eventBus.emit("feature-layer.out-fields-changed", { layerId: this.id, outFields: this.outFields }, this);
  }

  public setLabelsVisible(labelsVisible: boolean): void {
    this.labelsVisible = labelsVisible;
    this.notifyWatchers("labelsVisible", this.labelsVisible);
    this.eventBus.emit("feature-layer.labels-visible-changed", { layerId: this.id, labelsVisible }, this);
  }

  public setScaleRange(minScale: number | undefined, maxScale: number | undefined): void {
    this.minScale = normalizeScale(minScale);
    this.maxScale = normalizeScale(maxScale);
    this.notifyWatchers("minScale", this.minScale);
    this.notifyWatchers("maxScale", this.maxScale);
    this.eventBus.emit(
      "feature-layer.scale-range-changed",
      { layerId: this.id, minScale: this.minScale, maxScale: this.maxScale },
      this,
    );
  }

  public setLegendEnabled(legendEnabled: boolean): void {
    this.legendEnabled = legendEnabled;
    this.notifyWatchers("legendEnabled", this.legendEnabled);
    this.eventBus.emit("feature-layer.legend-enabled-changed", { layerId: this.id, legendEnabled }, this);
  }

  public setTimeExtent(extent: { start: Date; end: Date } | undefined): void {
    this.timeExtent = extent
      ? { start: new Date(extent.start.getTime()), end: new Date(extent.end.getTime()) }
      : undefined;
    this.notifyWatchers("timeExtent", this.timeExtent);
    this.eventBus.emit("feature-layer.time-extent-change", { layerId: this.id, timeExtent: this.timeExtent }, this);
  }

  public destroy(): void {
    this.watchListeners.clear();
    this.eventListeners.clear();
    this.eventBus.emit("feature-layer.destroyed", { id: this.id }, this);
  }

  public on(eventName: string, listener: (event: unknown) => void): FeatureLayerHandleCompat {
    const namespacedEvent = `feature-layer.${eventName}`;
    let listeners = this.eventListeners.get(eventName);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(eventName, listeners);
    }
    listeners.add(listener);

    const subscription = this.eventBus.on(namespacedEvent, (event) => {
      safeInvokeCompatListener(listener, event.payload);
    });

    return {
      remove: () => {
        listeners?.delete(listener);
        subscription.remove();
      },
    };
  }

  public listFields(): readonly HonuaFieldInfo[] {
    return extractFieldDefinitions(this.isInMemory ? { fields: this.fields } : this.metadata);
  }

  public getField(fieldName: string): HonuaFieldInfo | undefined {
    const normalizedFieldName = fieldName.trim();
    if (normalizedFieldName.length === 0) {
      return undefined;
    }

    return this.listFields().find((field) => {
      return field.name.trim() === normalizedFieldName;
    });
  }

  public hasField(fieldName: string): boolean {
    return this.getField(fieldName) !== undefined;
  }

  public createQuery(): FeatureLayerCreateQueryResult {
    return {
      where: this.definitionExpression ?? "1=1",
      outFields: this.outFields ? [...this.outFields] : ["*"],
      returnGeometry: true,
    };
  }

  private get isInMemory(): boolean {
    return this.source !== undefined && this.url === undefined;
  }

  private assertSupportedMemoryWhere(where: string | undefined): void {
    if (where === undefined) {
      return;
    }
    const clause = where.trim();
    if (clause.length === 0 || /^\s*1\s*=\s*1\s*$/.test(clause)) {
      return;
    }
    for (const part of splitWhereAnd(clause)) {
      if (!isSupportedWhereComparison(part)) {
        throw new HonuaCapabilityNotSupportedError("where", "in-memory", this.id);
      }
    }
  }

  private assertSupportedMemoryQuery(request: FeatureLayerQueryRequest): void {
    for (const key of Object.keys(request)) {
      if (!MEMORY_QUERY_KEYS.has(key)) throw new HonuaCapabilityNotSupportedError(key, "in-memory", this.id);
    }
    for (const key of Object.keys(request.extraParams ?? {})) {
      if (key !== "resultOffset" && key !== "resultRecordCount") {
        throw new HonuaCapabilityNotSupportedError(key, "in-memory", this.id);
      }
    }
  }

  private async queryMemory(request: FeatureLayerQueryRequest): Promise<HonuaQueryResponse> {
    request.signal?.throwIfAborted();
    this.assertSupportedMemoryQuery(request);
    this.assertSupportedMemoryWhere(this.definitionExpression);
    this.assertSupportedMemoryWhere(request.where);
    if (this.timeExtent) throw new HonuaCapabilityNotSupportedError("time", "in-memory", this.id);
    const source = ((this.source ?? []) as readonly HonuaFeature[]).filter(
      (feature) =>
        featureMatchesWhere(feature, this.definitionExpression) && featureMatchesWhere(feature, request.where),
    );
    const offset = Number(request.resultOffset ?? request.extraParams?.resultOffset ?? 0);
    const count = Number(request.resultRecordCount ?? request.extraParams?.resultRecordCount ?? source.length);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 0) {
      throw new RangeError("In-memory pagination requires nonnegative safe integers");
    }
    const requestedFields = request.outFields ?? this.outFields ?? ["*"];
    const fields = (Array.isArray(requestedFields) ? requestedFields : requestedFields.split(",")).map((f) => f.trim());
    return {
      objectIdFieldName: this.objectIdField,
      features: source.slice(offset, offset + count).map((feature) => ({
        attributes: Object.fromEntries(
          Object.entries(feature.attributes).filter(([key]) => fields.includes("*") || fields.includes(key)),
        ),
        ...(request.returnGeometry === false ? {} : { geometry: feature.geometry }),
      })),
      exceededTransferLimit: offset + count < source.length,
    };
  }

  private queryService(
    request: FeatureLayerQueryRequest,
    responseMode: Record<string, boolean> = {},
  ): Promise<HonuaQueryResponse> {
    const timeParam = buildTimeParam(this.timeExtent, request.extraParams);
    const extraParams = { ...request.extraParams, ...(timeParam ? { time: timeParam } : {}), ...responseMode };
    return this.client.queryFeatures({
      ...request,
      serviceId: this.serviceId,
      layerId: this.layerId,
      where: request.where ?? this.definitionExpression,
      extraParams: Object.keys(extraParams).length > 0 ? extraParams : undefined,
    });
  }

  public async queryFeatures(options: FeatureLayerQueryOptions = {}): Promise<HonuaQueryResponse> {
    const request = toFeatureLayerQueryRequest(options, this.id);
    if (this.isInMemory) return this.queryMemory(request);
    return this.queryService({ ...request, outFields: request.outFields ?? this.outFields });
  }

  public async queryFeaturesAll(options: FeatureLayerQueryAllOptions = {}): Promise<HonuaFeature[]> {
    const features: HonuaFeature[] = [];
    for await (const page of this.queryFeaturesStream(options)) features.push(...page);
    return features;
  }

  public async *queryFeaturesStream(
    options: FeatureLayerQueryAllOptions = {},
  ): AsyncGenerator<HonuaFeature[], void, undefined> {
    const { pageSize: requestedPageSize, maxPages: requestedMaxPages, ...queryOptions } = queryOptionsRecord(options);
    const pageSize = positiveIntegerOr(requestedPageSize, DEFAULT_QUERY_ALL_PAGE_SIZE);
    const maxPages = positiveIntegerOr(requestedMaxPages, DEFAULT_QUERY_ALL_MAX_PAGES);

    let offset = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const response = await this.queryFeatures({
        ...queryOptions,
        num: undefined,
        start: undefined,
        resultOffset: undefined,
        resultRecordCount: undefined,
        extraParams: {
          ...(queryOptions.extraParams ?? {}),
          resultOffset: offset,
          resultRecordCount: pageSize,
        },
      });

      const pageFeatures = response.features ?? [];
      if (pageFeatures.length === 0) break;

      yield pageFeatures;
      offset += pageFeatures.length;
      const serverReportedEnd = response.exceededTransferLimit === false;
      if (serverReportedEnd || (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize)) break;
    }
  }

  public async queryObjectIds(options: FeatureLayerQueryCountOptions = {}): Promise<number[]> {
    const request = { ...toFeatureLayerQueryRequest(options, this.id), outFields: undefined, returnGeometry: false };
    if (this.isInMemory) {
      const { features = [] } = await this.queryMemory({ ...request, outFields: ["*"] });
      const objectIdField = this.objectIdField;
      return features
        .map((feature) => (objectIdField ? Number(feature.attributes[objectIdField]) : extractObjectId(feature)))
        .filter((id): id is number => typeof id === "number" && Number.isFinite(id));
    }
    const response = (await this.queryService(request, { returnIdsOnly: true })) as HonuaQueryResponse & {
      objectIds?: unknown[];
    };
    const ids = objectIdsFromResponse(response);
    if (responseExceededTransferLimit(response)) throw new HonuaResultTruncatedError({ itemsRead: ids.length });
    return ids;
  }

  public async queryFeatureCount(options: FeatureLayerQueryCountOptions = {}): Promise<number> {
    const request = { ...toFeatureLayerQueryRequest(options, this.id), outFields: undefined, returnGeometry: false };
    if (this.isInMemory) return (await this.queryMemory(request)).features?.length ?? 0;
    const response = (await this.queryService(request, { returnCountOnly: true })) as HonuaQueryResponse & {
      count?: number;
    };

    if (typeof response.count === "number" && Number.isFinite(response.count)) {
      return response.count;
    }

    return response.features?.length ?? 0;
  }

  public async queryExtent(options: FeatureLayerQueryCountOptions = {}): Promise<FeatureLayerQueryExtentResult> {
    const request = toFeatureLayerQueryRequest(options, this.id);
    if (this.isInMemory) return memoryExtent((await this.queryMemory(request)).features ?? [], this.id);
    const response = (await this.queryService(
      { ...request, outFields: undefined, returnGeometry: false },
      { returnExtentOnly: true },
    )) as HonuaQueryResponse & { extent?: HonuaExtent | null; count?: number };

    const count = typeof response.count === "number" && Number.isFinite(response.count) ? response.count : undefined;
    return {
      extent: response.extent ?? null,
      count,
    };
  }

  public async applyEdits(options: FeatureLayerEditsOptions): Promise<HonuaApplyEditsResponse> {
    const adds = options.adds ?? options.addFeatures;
    const updates = options.updates ?? options.updateFeatures;
    const deleteEntries = options.deletes ?? options.deleteFeatures;
    const objectIdField = await this.editObjectIdField(deleteEntries);
    const deletes = normalizeEditDeletes(deleteEntries, objectIdField);
    const result = withEsriEditNames(
      this.isInMemory
        ? applyMemoryEdits(this.source as unknown[], objectIdField, adds, updates, deletes)
        : await this.client.applyEdits({
            serviceId: this.serviceId,
            layerId: this.layerId,
            objectIdField,
            adds: adds as ApplyEditsRequest["adds"],
            updates: updates as ApplyEditsRequest["updates"],
            deletes,
            rollbackOnFailure: options.rollbackOnFailure,
          }),
    );
    this.eventBus.emit("feature-layer.edits", editsEvent(result, this.id), this);
    return result;
  }

  private async editObjectIdField(
    deletes: FeatureLayerEditsOptions["deleteFeatures"] | string,
  ): Promise<string | undefined> {
    const needsField = Array.isArray(deletes) && deletes.some((entry) => typeof entry !== "number");
    if (this.objectIdField === undefined && needsField && !this.isInMemory) await this.load();
    return this.objectIdField;
  }

  /** Applies one attribute change to each feature through {@link applyEdits}. A named edit error rejects that feature only. */
  public applyToFeatures(
    features: readonly { attributes?: Record<string, unknown> }[],
    change: Record<string, unknown>,
  ): ReturnType<typeof applyFeatureEdits> {
    return applyFeatureEdits(features, change, async (edit) => {
      const result = await this.applyEdits({ updates: [edit.update] });
      const updates = result.updateFeatureResults ?? result.updateResults ?? [];
      const failed = updates.find((item) => item.success === false || item.error);
      if (!failed) return {};
      const reason = failed.error?.description ?? "rejected";
      return { error: reason, reason };
    });
  }

  public queryRelatedFeatures(options: FeatureLayerQueryRelatedFeaturesOptions): Promise<HonuaRelatedRecordsResponse> {
    return this.client.queryRelatedRecords({
      serviceId: this.serviceId,
      layerId: this.layerId,
      relationshipId: options.relationshipId,
      objectIds: options.objectIds,
      where: options.where,
      outFields: options.outFields ?? "*",
      returnGeometry: options.returnGeometry,
      method: options.method,
      extraParams: options.extraParams,
    });
  }

  public queryRelatedRecords(options: FeatureLayerQueryRelatedFeaturesOptions): Promise<HonuaRelatedRecordsResponse> {
    return this.queryRelatedFeatures(options);
  }

  public queryAttachments(options: FeatureLayerQueryAttachmentsOptions = {}): Promise<HonuaQueryAttachmentsResponse> {
    return this.client.request({
      method: options.method ?? "GET",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/queryAttachments`,
      responseFormat: options.responseFormat ?? "json",
      query: {
        ...(options.objectIds === undefined
          ? {}
          : {
              objectIds: Array.isArray(options.objectIds) ? options.objectIds.join(",") : options.objectIds,
            }),
        ...(options.where === undefined ? {} : { where: options.where }),
        ...(options.extraParams ?? {}),
      },
    });
  }

  public listAttachments(options: FeatureLayerListAttachmentsOptions): Promise<HonuaAttachmentListResponse> {
    return this.client.request({
      method: "GET",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/attachments`,
      responseFormat: options.responseFormat ?? "json",
      query: options.extraParams,
    });
  }

  public deleteAttachments(options: FeatureLayerDeleteAttachmentsOptions): Promise<HonuaDeleteAttachmentsResponse> {
    const params = new URLSearchParams();
    params.set("f", options.responseFormat ?? "json");
    params.set(
      "attachmentIds",
      Array.isArray(options.attachmentIds) ? options.attachmentIds.join(",") : String(options.attachmentIds),
    );
    if (options.extraParams) {
      for (const [key, value] of Object.entries(options.extraParams)) {
        params.set(key, String(value));
      }
    }

    return this.client.request({
      method: "POST",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/deleteAttachments`,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
  }

  public addAttachment(options: FeatureLayerAddAttachmentOptions): Promise<HonuaAddAttachmentResponse> {
    const maxAttachmentBytes = options.maxAttachmentBytes ?? this.maxAttachmentBytes;
    enforceAttachmentSizeLimit(options.attachment, maxAttachmentBytes);
    const formOrPromise = buildAttachmentFormData({
      ...options,
      maxAttachmentBytes,
    });
    const sendForm = (form: FormData): Promise<HonuaAddAttachmentResponse> =>
      this.client.request({
        method: "POST",
        path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/addAttachment`,
        responseFormat: options.responseFormat ?? "json",
        query: options.extraParams,
        body: form,
      });
    if (formOrPromise instanceof Promise) {
      return formOrPromise.then(sendForm);
    }
    return sendForm(formOrPromise);
  }

  public updateAttachment(options: FeatureLayerUpdateAttachmentOptions): Promise<HonuaUpdateAttachmentResponse> {
    const maxAttachmentBytes = options.maxAttachmentBytes ?? this.maxAttachmentBytes;
    enforceAttachmentSizeLimit(options.attachment, maxAttachmentBytes);
    const formOrPromise = buildAttachmentFormData({
      ...options,
      maxAttachmentBytes,
    });
    const sendForm = (form: FormData): Promise<HonuaUpdateAttachmentResponse> => {
      form.set("attachmentId", String(options.attachmentId));
      return this.client.request({
        method: "POST",
        path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/updateAttachment`,
        responseFormat: options.responseFormat ?? "json",
        query: options.extraParams,
        body: form,
      });
    };
    if (formOrPromise instanceof Promise) {
      return formOrPromise.then(sendForm);
    }
    return sendForm(formOrPromise);
  }

  private notifyWatchers(propertyName: string, value: unknown): void {
    const listeners = this.watchListeners.get(propertyName);
    if (!listeners) {
      return;
    }

    for (const listener of listeners) {
      safeInvokeCompatListener(listener, value);
    }
  }
}

const MEMORY_QUERY_KEYS = new Set([
  "where",
  "outFields",
  "returnGeometry",
  "method",
  "signal",
  "extraParams",
  "resultOffset",
  "resultRecordCount",
]);

function memoryExtent(features: readonly HonuaFeature[], layerId: string): FeatureLayerQueryExtentResult {
  let extent: HonuaExtent | null = null;
  for (const { geometry } of features) {
    if (!geometry) continue;
    const spatialReference = geometry.spatialReference as HonuaExtent["spatialReference"];
    for (const position of memoryGeometryCoordinates(geometry as Record<string, unknown>, layerId)) {
      extent = extentIncluding(extent, position, spatialReference);
    }
  }
  return { extent, count: features.length };
}

function extentIncluding(
  extent: HonuaExtent | null,
  [x, y]: number[],
  spatialReference: HonuaExtent["spatialReference"],
): HonuaExtent {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Invalid in-memory coordinates");
  const px = x as number;
  const py = y as number;
  if (!extent) return { xmin: px, ymin: py, xmax: px, ymax: py, spatialReference };
  return {
    ...extent,
    xmin: Math.min(extent.xmin, px),
    ymin: Math.min(extent.ymin, py),
    xmax: Math.max(extent.xmax, px),
    ymax: Math.max(extent.ymax, py),
  };
}

function memoryGeometryCoordinates(geometry: Record<string, unknown>, layerId: string): number[][] {
  if (typeof geometry.x === "number") return [[geometry.x, geometry.y as number]];
  if (typeof geometry.xmin === "number") {
    return [
      [geometry.xmin, geometry.ymin as number],
      [geometry.xmax as number, geometry.ymax as number],
    ];
  }
  if (Array.isArray(geometry.points)) return geometry.points;
  if (Array.isArray(geometry.paths)) return geometry.paths.flat();
  if (Array.isArray(geometry.rings)) return geometry.rings.flat();
  throw new HonuaCapabilityNotSupportedError("geometry extent", "in-memory", layerId);
}

function objectIdFieldFromMetadata(metadata: unknown): string | undefined {
  if (!isRecord(metadata)) return undefined;
  if (typeof metadata.objectIdField === "string" && metadata.objectIdField.length > 0) return metadata.objectIdField;
  const fields = Array.isArray(metadata.fields) ? metadata.fields : [];
  const oidField = fields.find((field) => isRecord(field) && field.type === "esriFieldTypeOID");
  return isRecord(oidField) && typeof oidField.name === "string" ? oidField.name : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function extentFromMetadata(metadata: unknown): HonuaExtent | undefined {
  if (!isRecord(metadata) || !isRecord(metadata.extent)) {
    return undefined;
  }
  const xmin = finiteNumber(metadata.extent.xmin);
  const ymin = finiteNumber(metadata.extent.ymin);
  const xmax = finiteNumber(metadata.extent.xmax);
  const ymax = finiteNumber(metadata.extent.ymax);
  if (xmin === undefined || ymin === undefined || xmax === undefined || ymax === undefined) {
    return undefined;
  }
  const spatialReference = isRecord(metadata.extent.spatialReference) ? metadata.extent.spatialReference : undefined;
  const wkid = spatialReference ? finiteNumber(spatialReference.wkid) : undefined;
  return {
    xmin,
    ymin,
    xmax,
    ymax,
    ...(wkid === undefined ? {} : { spatialReference: { wkid } }),
  };
}

function normalizeOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) {
    return 1;
  }
  return Math.min(Math.max(opacity, 0), 1);
}

function normalizeScale(scale: number | undefined): number {
  if (scale === undefined || !Number.isFinite(scale)) {
    return 0;
  }
  return Math.max(0, Math.trunc(scale));
}

function extractObjectId(feature: unknown): number | undefined {
  if (!isRecord(feature)) {
    return undefined;
  }

  const attributes = feature.attributes;
  if (!isRecord(attributes)) {
    return undefined;
  }

  for (const key of ["objectid", "OBJECTID", "id"]) {
    const raw = attributes[key];
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

function extractFieldDefinitions(metadata: unknown): HonuaFieldInfo[] {
  if (!isRecord(metadata)) {
    return [];
  }

  const fields = metadata.fields;
  if (!Array.isArray(fields)) {
    return [];
  }

  const records: HonuaFieldInfo[] = [];
  for (const field of fields) {
    if (!isRecord(field) || typeof field.name !== "string" || typeof field.type !== "string") {
      continue;
    }
    records.push(field as unknown as HonuaFieldInfo);
  }
  return records;
}

function buildAttachmentFormData(options: {
  attachment: FeatureLayerAttachmentData;
  name?: string;
  contentType?: string;
  maxAttachmentBytes: number;
}): FormData | Promise<FormData> {
  const attachmentName = resolveAttachmentName(options.attachment, options.name);
  const blobOrPromise = normalizeAttachmentData(options.attachment, options.contentType, options.maxAttachmentBytes);

  const buildForm = (blob: Blob): FormData => {
    const form = new FormData();
    if (options.name) {
      form.set("name", options.name);
    }
    form.set("attachment", blob, attachmentName);
    return form;
  };

  if (blobOrPromise instanceof Promise) {
    return blobOrPromise.then(buildForm);
  }
  return buildForm(blobOrPromise);
}

function normalizeAttachmentSizeLimit(maxAttachmentBytes: number | undefined): number {
  if (typeof maxAttachmentBytes !== "number" || !Number.isFinite(maxAttachmentBytes)) {
    return DEFAULT_MAX_ATTACHMENT_BYTES;
  }
  return Math.max(1, Math.trunc(maxAttachmentBytes));
}

function enforceAttachmentSizeLimit(attachment: FeatureLayerAttachmentData, maxAttachmentBytes: number): void {
  const sizeBytes = estimateAttachmentSizeBytes(attachment);
  if (sizeBytes === undefined || sizeBytes <= maxAttachmentBytes) {
    return;
  }
  throw new Error(`Attachment payload exceeds maxAttachmentBytes (${sizeBytes} > ${maxAttachmentBytes}).`);
}

function estimateAttachmentSizeBytes(attachment: FeatureLayerAttachmentData): number | undefined {
  if (attachment instanceof Blob) {
    return attachment.size;
  }

  if (typeof attachment === "string") {
    return new TextEncoder().encode(attachment).byteLength;
  }

  if (attachment instanceof ArrayBuffer) {
    return attachment.byteLength;
  }

  if (isReadableStream(attachment)) {
    return undefined;
  }

  return (attachment as ArrayBufferView).byteLength;
}

function resolveAttachmentName(attachment: FeatureLayerAttachmentData, explicitName?: string): string {
  if (explicitName && explicitName.trim().length > 0) {
    return explicitName.trim();
  }

  if (isRecord(attachment)) {
    const inferredName = attachment.name;
    if (typeof inferredName === "string" && inferredName.trim().length > 0) {
      return inferredName.trim();
    }
  }

  return "attachment.bin";
}

function buildTimeParam(
  timeExtent: { start: Date; end: Date } | undefined,
  extraParams?: Record<string, string | number | boolean>,
): string | undefined {
  if (!timeExtent) {
    return undefined;
  }
  if (extraParams && "time" in extraParams) {
    return undefined;
  }
  return `${timeExtent.start.getTime()},${timeExtent.end.getTime()}`;
}

function normalizeAttachmentData(
  attachment: FeatureLayerAttachmentData,
  contentType: string | undefined,
  maxAttachmentBytes: number,
): Blob | Promise<Blob> {
  if (attachment instanceof Blob) {
    return attachment;
  }

  if (typeof attachment === "string") {
    return new Blob([attachment], {
      type: contentType ?? "text/plain",
    });
  }

  if (attachment instanceof ArrayBuffer) {
    return new Blob([attachment], {
      type: contentType ?? "application/octet-stream",
    });
  }

  if (isReadableStream(attachment)) {
    return collectStreamToBlob(attachment, contentType ?? "application/octet-stream", maxAttachmentBytes);
  }

  if (ArrayBuffer.isView(attachment)) {
    const source = new Uint8Array(attachment.buffer, attachment.byteOffset, attachment.byteLength);
    const copy = Uint8Array.from(source);
    return new Blob([copy], {
      type: contentType ?? "application/octet-stream",
    });
  }

  throw new Error("Unsupported attachment payload type.");
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return (
    typeof value === "object" &&
    value !== null &&
    "getReader" in value &&
    typeof (value as Record<string, unknown>).getReader === "function"
  );
}

async function collectStreamToBlob(
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  maxAttachmentBytes: number,
): Promise<Blob> {
  const reader = stream.getReader();
  const chunks: ArrayBuffer[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxAttachmentBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel errors; size-limit failure is the primary error.
          }
          throw new Error(`Attachment payload exceeds maxAttachmentBytes (${totalBytes} > ${maxAttachmentBytes}).`);
        }
        chunks.push(copyToArrayBuffer(value));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: contentType });
}

function copyToArrayBuffer(chunk: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  return copy.buffer;
}

function normalizeFeatureSource(source: unknown): readonly unknown[] | undefined {
  if (source === undefined) {
    return undefined;
  }
  if (Array.isArray(source)) {
    return [...source];
  }
  if (source && typeof source === "object") {
    const record = source as { items?: unknown; toArray?: () => unknown; length?: unknown };
    if (typeof record.toArray === "function") {
      const items = record.toArray();
      return Array.isArray(items) ? [...items] : [];
    }
    if (Array.isArray(record.items)) {
      return [...record.items];
    }
    if (typeof record.length === "number" && Number.isFinite(record.length)) {
      return Array.from(source as ArrayLike<unknown>);
    }
  }
  return [];
}

function symbolFromRenderer(renderer: unknown, feature: unknown): unknown | undefined {
  if (!renderer || typeof renderer !== "object") {
    return undefined;
  }
  const record = renderer as {
    type?: unknown;
    symbol?: unknown;
    field?: unknown;
    defaultSymbol?: unknown;
    uniqueValueInfos?: unknown;
    classBreakInfos?: unknown;
  };
  const type = typeof record.type === "string" ? record.type : record.symbol ? "simple" : "";
  if (type === "simple") {
    return record.symbol;
  }
  if (type === "unique-value" && Array.isArray(record.uniqueValueInfos)) {
    const field = typeof record.field === "string" ? record.field : undefined;
    const value = field ? featureAttributes(feature)[field] : undefined;
    for (const info of record.uniqueValueInfos) {
      if (!info || typeof info !== "object") {
        continue;
      }
      const entry = info as { value?: unknown; symbol?: unknown };
      if (entry.value === value || String(entry.value) === String(value)) {
        return entry.symbol ?? record.defaultSymbol;
      }
    }
    return record.defaultSymbol ?? record.symbol;
  }
  if (type === "class-breaks" && Array.isArray(record.classBreakInfos)) {
    const field = typeof record.field === "string" ? record.field : undefined;
    const raw = field ? featureAttributes(feature)[field] : undefined;
    const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
    if (!Number.isFinite(value)) {
      return record.defaultSymbol ?? record.symbol;
    }
    for (const info of record.classBreakInfos) {
      if (!info || typeof info !== "object") {
        continue;
      }
      const entry = info as { minValue?: unknown; maxValue?: unknown; symbol?: unknown };
      const min = typeof entry.minValue === "number" ? entry.minValue : Number.NEGATIVE_INFINITY;
      const max = typeof entry.maxValue === "number" ? entry.maxValue : Number.POSITIVE_INFINITY;
      if (value >= min && value <= max) {
        return entry.symbol ?? record.defaultSymbol;
      }
    }
    return record.defaultSymbol ?? record.symbol;
  }
  return record.symbol;
}

function effectWhere(effect: unknown): string | undefined {
  if (!effect || typeof effect !== "object") {
    return undefined;
  }
  const filter = (effect as { filter?: unknown }).filter;
  if (!filter || typeof filter !== "object") {
    return undefined;
  }
  const where = (filter as { where?: unknown }).where;
  return typeof where === "string" ? where : undefined;
}

function effectString(effect: unknown, key: "includedEffect" | "excludedEffect"): string | undefined {
  if (!effect || typeof effect !== "object") {
    return undefined;
  }
  const value = (effect as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function excludedSymbol(base: unknown, excludedEffect: string): unknown {
  const opacity = opacityFromEffect(excludedEffect);
  const grayscale = /grayscale\(/i.test(excludedEffect);
  const alpha = Math.round((opacity ?? 1) * 255);
  const color = grayscale || opacity !== undefined ? [158, 158, 158, alpha] : undefined;
  if (!color) {
    return base;
  }
  if (grayscale) {
    const symbol =
      base && typeof base === "object" ? { ...(base as Record<string, unknown>) } : { type: "simple-marker", size: 12 };
    return { ...symbol, color: [158, 158, 158, alpha] };
  }
  const rgb = rgbFromColor(base && typeof base === "object" ? (base as { color?: unknown }).color : undefined);
  const next = rgb ? [rgb[0], rgb[1], rgb[2], alpha] : [158, 158, 158, alpha];
  const symbol =
    base && typeof base === "object" ? { ...(base as Record<string, unknown>) } : { type: "simple-marker", size: 12 };
  return { ...symbol, color: next };
}

function opacityFromEffect(effect: string): number | undefined {
  const match = /opacity\(\s*(\d+(?:\.\d+)?)\s*(%?)\s*\)/i.exec(effect);
  if (!match) {
    return undefined;
  }
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) {
    return undefined;
  }
  const ratio = match[2] === "%" || amount > 1 ? amount / 100 : amount;
  return Math.min(1, Math.max(0, ratio));
}

function rgbFromColor(value: unknown): [number, number, number] | undefined {
  if (Array.isArray(value) && value.length >= 3 && value.every((part) => typeof part === "number")) {
    return [value[0] as number, value[1] as number, value[2] as number];
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const hex = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!hex?.[1]) {
    return undefined;
  }
  return [
    Number.parseInt(hex[1].slice(0, 2), 16),
    Number.parseInt(hex[1].slice(2, 4), 16),
    Number.parseInt(hex[1].slice(4, 6), 16),
  ];
}

function featureAttributes(feature: unknown): Record<string, unknown> {
  if (!feature || typeof feature !== "object") {
    return {};
  }
  const attributes = (feature as { attributes?: unknown }).attributes;
  return attributes && typeof attributes === "object" ? (attributes as Record<string, unknown>) : {};
}

function featureObjectId(feature: unknown, objectIdField: string | undefined): number | undefined {
  const attributes = featureAttributes(feature);
  const raw = attributes[objectIdField ?? "OBJECTID"] ?? attributes.OBJECTID ?? attributes.objectId;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

function featureMatchesWhere(feature: unknown, where: string | undefined): boolean {
  const clause = (where ?? "1=1").trim();
  if (clause.length === 0 || clause === "1=1" || clause.replace(/\s+/g, "").toLowerCase() === "1=1") {
    return true;
  }
  return splitWhereAnd(clause).every((part) => featureMatchesComparison(feature, part));
}

function splitWhereAnd(where: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < where.length; index += 1) {
    const char = where[index] ?? "";
    if (quote) {
      current += char;
      if (char === quote) {
        if (where[index + 1] === quote) {
          current += quote;
          index += 1;
        } else {
          quote = undefined;
        }
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (where.slice(index, index + 5).toLowerCase() === " and ") {
      parts.push(current.trim());
      current = "";
      index += 4;
      continue;
    }
    current += char;
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function isSupportedWhereComparison(comparison: string): boolean {
  return /^([A-Za-z_][\w.]*)\s*(=|like)\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|-?\d+(?:\.\d+)?)$/i.test(comparison.trim());
}

function featureMatchesComparison(feature: unknown, comparison: string): boolean {
  const match = /^([A-Za-z_][\w.]*)\s*(=|like)\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|-?\d+(?:\.\d+)?)$/i.exec(
    comparison.trim(),
  );
  if (!match) {
    return false;
  }
  const field = match[1] ?? "";
  const operator = (match[2] ?? "").toLowerCase();
  const expected = unquoteWhereLiteral(match[3] ?? "");
  const attributes = featureAttributes(feature);
  const actual = Object.entries(attributes).find(([name]) => name.toLowerCase() === field.toLowerCase())?.[1];
  const actualText = actual === undefined || actual === null ? "" : String(actual);
  if (operator === "like") {
    const pattern = expected
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/%/g, ".*")
      .replace(/_/g, ".");
    return new RegExp(`^${pattern}$`, "i").test(actualText);
  }
  return (
    actualText === expected ||
    (expected !== "" && Number(actualText) === Number(expected) && Number.isFinite(Number(expected)))
  );
}

function unquoteWhereLiteral(value: string): string {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if ((quote === "'" || quote === '"') && trimmed.endsWith(quote) && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll(`${quote}${quote}`, quote);
  }
  return trimmed;
}

function normalizeEditDeletes(
  deletes: FeatureLayerEditsOptions["deletes"] | FeatureLayerEditsOptions["deleteFeatures"],
  objectIdField: string | undefined,
): number[] | string | undefined {
  if (deletes === undefined) {
    return undefined;
  }
  if (typeof deletes === "string") {
    return deletes;
  }
  return deletes.map((entry) => {
    const objectId = objectIdFromEditEntry(entry, objectIdField);
    if (objectId === undefined) {
      throw new TypeError(
        `Cannot delete a feature without an object ID in "${objectIdField ?? "OBJECTID"}"; set objectIdField or load the layer.`,
      );
    }
    return objectId;
  });
}

function objectIdFromEditEntry(entry: unknown, objectIdField: string | undefined): number | undefined {
  if (typeof entry === "number" && Number.isFinite(entry)) {
    return entry;
  }
  if (!entry || typeof entry !== "object") {
    return undefined;
  }
  const record = entry as { objectId?: unknown; attributes?: Record<string, unknown> };
  if (typeof record.objectId === "number" && Number.isFinite(record.objectId)) {
    return record.objectId;
  }
  const attributes = record.attributes;
  if (!attributes) {
    return undefined;
  }
  const raw = attributes[objectIdField ?? "OBJECTID"] ?? attributes.OBJECTID ?? attributes.objectId;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

function editsEvent(result: HonuaApplyEditsResponse, layerId: string): Record<string, unknown> {
  return {
    result,
    layerId,
    addedFeatures: succeededEdits(result.addResults),
    updatedFeatures: succeededEdits(result.updateResults),
    deletedFeatures: succeededEdits(result.deleteResults),
  };
}

function succeededEdits(
  results: readonly HonuaEditResult[] | undefined,
): { objectId: number | string; globalId?: string }[] {
  return (results ?? [])
    .filter((item) => item.success && !item.error)
    .map((item) =>
      item.globalId === undefined ? { objectId: item.objectId } : { objectId: item.objectId, globalId: item.globalId },
    );
}

function withEsriEditNames(result: HonuaApplyEditsResponse): HonuaApplyEditsResponse {
  return {
    ...result,
    addFeatureResults: result.addResults,
    updateFeatureResults: result.updateResults,
    deleteFeatureResults: result.deleteResults,
  };
}

function applyMemoryEdits(
  features: unknown[],
  objectIdField: string | undefined,
  adds: readonly unknown[] | undefined,
  updates: readonly unknown[] | undefined,
  deletes: number[] | string | undefined,
): HonuaApplyEditsResponse {
  const deleteIds = new Set(Array.isArray(deletes) ? deletes : []);
  const deleteResults = [...deleteIds].map((objectId) => {
    const index = features.findIndex((feature) => featureObjectId(feature, objectIdField) === objectId);
    if (index >= 0) {
      features.splice(index, 1);
    }
    return { objectId, success: index >= 0 };
  });
  let nextId = 0;
  for (const feature of features) {
    nextId = Math.max(nextId, featureObjectId(feature, objectIdField) ?? 0);
  }
  const addResults = (adds ?? []).map((feature) => {
    const existing = featureObjectId(feature, objectIdField);
    const objectId = existing ?? ++nextId;
    if (existing === undefined && feature && typeof feature === "object") {
      const record = feature as { attributes?: Record<string, unknown> };
      record.attributes = { ...(record.attributes ?? {}), [objectIdField ?? "OBJECTID"]: objectId };
    }
    features.push(feature);
    return { objectId, success: true };
  });
  const updateResults = (updates ?? []).map((feature) => {
    const objectId = featureObjectId(feature, objectIdField);
    if (objectId === undefined) {
      return { objectId: -1, success: false, error: { code: 400, description: "Update is missing an object id." } };
    }
    const index = features.findIndex((candidate) => featureObjectId(candidate, objectIdField) === objectId);
    if (index < 0) {
      return {
        objectId,
        success: false,
        error: { code: 404, description: "Feature was not in the in-memory source." },
      };
    }
    features[index] = feature;
    return { objectId, success: true };
  });
  return { addResults, updateResults, deleteResults };
}
