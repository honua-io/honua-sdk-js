import { HonuaCapabilityNotSupportedError, filter, isHonuaError } from "@honua/sdk";
import type { FilterExpr, HonuaSource, SourceField, SourceMetadata } from "@honua/sdk";
import { type SourceAggregationResult, createSourceAggregationProvider } from "@honua/sdk/analytics";
import { fieldsOnServer, searchFilter } from "@honua/sdk/cartography";
import {
  type LoadMode,
  type LoadedFeatures,
  type LoadedRows,
  type QueryFeature,
  RowLoader,
  type RowScope,
  lonLatExtent,
  requireDrawable,
  sampleFields,
} from "@honua/sdk/query";
import type { BBox, Geometry } from "geojson";
import type { WidgetAggregationProvider, WidgetAggregationRequest } from "./context-aggregation.js";

/** What the dashboard currently asks of its Layer. */
export interface FeedScope {
  readonly filter: FilterExpr | null;
  readonly geometries: readonly Geometry[];
  readonly searchText: string;
  readonly visibleArea: BBox | null;
}

export interface FeedReader {
  readonly readScope: () => FeedScope;
  /** Whether a map is about to say which area is visible. */
  readonly expectsVisibleArea: () => boolean;
}

export interface FedLayer {
  readonly metadata: SourceMetadata | null;
  /** Empty when the rows are all there is to tell the fields. */
  readonly fields: readonly SourceField[];
  readonly features: readonly QueryFeature[];
  readonly loadedRows: LoadedRows;
  /** The rows follow as soon as the map has said what it shows. */
  readonly isWaiting: boolean;
  /** Why no map can draw the rows, which have no shapes then. Reading again helps only when the check itself failed. */
  readonly drawingError: unknown;
}

export interface LayerFeedOptions {
  readonly load?: LoadMode;
  readonly label?: string;
  readonly signal?: AbortSignal;
}

type Aggregate = ReturnType<typeof createSourceAggregationProvider>["aggregate"];
type Question = Parameters<Aggregate>[0];

/** Server statistics have no answer for these. A chart draws them from the loaded rows. */
const isDistribution = ({ kind }: WidgetAggregationRequest) => kind === "histogram" || kind === "timeseries";

const allOf = (exprs: readonly (FilterExpr | null | undefined)[]): FilterExpr | null => {
  const present = exprs.filter((expr) => expr != null);
  return present.length > 1 ? filter.and(...present) : (present[0] ?? null);
};

/**
 * Loads one Layer for a dashboard. A Layer that is too large to load whole is read as a window: its rows follow the
 * filters and the visible area, and its totals come from server statistics.
 */
export class LayerFeed {
  readonly label: string | undefined;
  /** Totals of the whole Layer, for a window. */
  readonly statistics: WidgetAggregationProvider;
  readonly #source: HonuaSource<any>;
  readonly #loader: RowLoader<any>;
  readonly #stopped = new AbortController();
  readonly #signal: AbortSignal;
  readonly #unfiltered = new Map<string, Promise<SourceAggregationResult | null>>();
  #completed: { readonly own: WidgetAggregationProvider; readonly provider: WidgetAggregationProvider } | null = null;
  #newestLoad = 0;
  #metadata: SourceMetadata | null = null;
  /** The fields as some rows show them, for a source that does not list them. */
  #sampled: readonly SourceField[] = [];
  #sampledFor = "";
  /** Why rows could not show every field. */
  #unsampled: unknown = null;
  #sampling: Promise<void> | null = null;
  #described: Promise<SourceMetadata | null> | null = null;

  constructor(source: HonuaSource<any>, { load, label, signal }: LayerFeedOptions) {
    this.#source = source;
    this.#loader = new RowLoader(source, { load });
    this.#signal = signal ? AbortSignal.any([signal, this.#stopped.signal]) : this.#stopped.signal;
    this.label = label;
    const provider = createSourceAggregationProvider(source);
    this.statistics = {
      aggregate: (request) => this.#summarize(provider.aggregate, request),
      queryPage: async (request) => {
        const { offset, limit, sortBy, sortDir, fields, extent, spatialFilters = [], signal } = request;
        this.#refuseTwoAreas(spatialFilters.length, extent);
        const filters = allOf([request.filters, this.#searchedBy(request.searchText ?? "")]);
        return provider.queryPage({ offset, limit, sortBy, sortDir, fields, extent, spatialFilters, signal, filters });
      },
    };
  }

  /** The provider of the app, with the server statistics where it has no answer. */
  complete(own: WidgetAggregationProvider | null): WidgetAggregationProvider {
    if (!own) return this.statistics;
    if (this.#completed?.own !== own) this.#completed = { own, provider: this.#fillGaps(own) };
    return this.#completed.provider;
  }

  #fillGaps(own: WidgetAggregationProvider): WidgetAggregationProvider {
    const { aggregate, queryPage } = this.statistics;
    return {
      aggregate: async (request) => {
        const answer = await own.aggregate?.(request);
        if (answer || isDistribution(request) || request.signal?.aborted) return answer ?? null;
        return aggregate?.(request) ?? null;
      },
      queryPage: own.queryPage?.bind(own) ?? queryPage,
    };
  }

  get isWindow(): boolean {
    return this.#loader.mode !== null && this.#loader.mode !== "all";
  }

  get followsVisibleArea(): boolean {
    return this.#loader.followsVisibleArea;
  }

  /** Where the Layer is, including the rows that are not loaded. */
  get extent(): BBox | null {
    return lonLatExtent(this.#metadata);
  }

  /** Resolves to null when a newer load has taken over. */
  async load(reader: FeedReader): Promise<FedLayer | null> {
    this.#newestLoad += 1;
    const load = this.#newestLoad;
    const isOvertaken = () => load !== this.#newestLoad;
    try {
      const [metadata, mode] = await Promise.all([this.#describe(), this.#loader.settleMode(this.#signal)]);
      if (mode !== "all") await this.#knowFields(reader.readScope().searchText);
      // An older load that asked for its rows now would cancel the request of the newer one.
      if (isOvertaken()) return null;
      const layer = await this.#read(reader, metadata, mode);
      return isOvertaken() ? null : layer;
    } catch (error) {
      if (isOvertaken()) return null;
      throw error;
    }
  }

  async #read(
    { readScope, expectsVisibleArea }: FeedReader,
    metadata: SourceMetadata | null,
    mode: LoadMode,
  ): Promise<FedLayer | null> {
    const scope = readScope();
    if (mode === "viewport" && !scope.visibleArea && this.extent && expectsVisibleArea()) {
      const loadedRows = { rowsLoaded: 0, rowsTotal: null, partialReason: "viewport" } as const;
      return { metadata, fields: this.#fields, features: [], loadedRows, isWaiting: true, drawingError: null };
    }
    const loaded = await this.#loader.load(mode === "all" ? {} : this.#toRowScope(scope), this.#signal);
    if (!loaded) return null;
    return {
      metadata,
      fields: this.#fields,
      loadedRows: loaded.loadedRows,
      isWaiting: false,
      ...(await this.#withoutMisplacedShapes(loaded)),
    };
  }

  /** Tables and charts need no shapes, so the rows only lose those that a map would draw at a wrong place. */
  async #withoutMisplacedShapes(loaded: LoadedFeatures<any>): Promise<Pick<FedLayer, "features" | "drawingError">> {
    try {
      await requireDrawable(this.#source, loaded, this.#signal);
      return { features: loaded.features, drawingError: null };
    } catch (drawingError) {
      return { features: loaded.features.map((row) => ({ ...row, geometry: null })), drawingError };
    }
  }

  /** The data changed, so the totals must be read again. */
  forgetTotals(): void {
    this.#unfiltered.clear();
    this.#loader.forgetCount();
  }

  stop(): void {
    this.#stopped.abort();
    this.#loader.cancel();
  }

  get #fields(): readonly SourceField[] {
    return this.#metadata?.fields.length ? this.#metadata.fields : this.#sampled;
  }

  /** Asks once more for each new search while the server owes an answer, and not for every move of a map. */
  async #knowFields(searchText: string): Promise<void> {
    const isAnswered = !this.#unsampled || !searchText || searchText === this.#sampledFor;
    if (this.#fields.length && !this.#sampling && isAnswered) return;
    this.#sampledFor = searchText;
    this.#sampling ??= this.#sampleFields().finally(() => {
      this.#sampling = null;
    });
    await this.#sampling;
  }

  /** The rows can be readable all the same, so a failure only counts for a search. */
  async #sampleFields(): Promise<void> {
    this.#unsampled = null;
    try {
      this.#sampled = await sampleFields(this.#source, {
        signal: this.#signal,
        onFailure: (error) => {
          this.#unsampled = error;
        },
      });
    } catch (error) {
      this.#unsampled = error;
    }
  }

  #searchedBy(text: string): FilterExpr | null {
    const condition = searchFilter(text, fieldsOnServer(this.#fields));
    if (condition && !this.#fields.length) throw this.#unsampled ?? new Error("This Layer has no fields to search");
    return condition;
  }

  /** A Layer can be read without its description, for example when only its rows are public. */
  async #describe(): Promise<SourceMetadata | null> {
    this.#described ??= this.#askForDescription();
    this.#metadata = (await this.#described) ?? this.#metadata;
    return this.#metadata;
  }

  /** The next load asks again for what is missing for now. A source knows itself when its Layer has no fields. */
  async #askForDescription(): Promise<SourceMetadata | null> {
    try {
      const metadata = await this.#source.inspect({ signal: this.#signal, stream: false });
      if (!metadata.fields.length) this.#described = null;
      return metadata;
    } catch (error) {
      if (isHonuaError(error) && error.retryable) this.#described = null;
      return null;
    }
  }

  /** A scope that cannot be asked for still puts the load before it out of date. */
  #toRowScope({ filter: expr, geometries, searchText, visibleArea }: FeedScope): RowScope {
    try {
      this.#refuseTwoAreas(geometries.length, null);
      const search = this.#searchedBy(searchText);
      return { filter: allOf([expr, search]), intersects: geometries[0] ?? null, visibleArea };
    } catch (error) {
      this.#loader.cancel();
      throw error;
    }
  }

  #refuseTwoAreas(geometryCount: number, extent: BBox | null | undefined): void {
    if (geometryCount + (extent ? 1 : 0) < 2) return;
    throw new HonuaCapabilityNotSupportedError(
      "filtering by two areas at once",
      this.#source.protocol,
      this.#source.id,
    );
  }

  /**
   * A value compares with that of the whole Layer, and a condition of the widget with the rows that the filters leave.
   * Widgets share the values of the whole Layer, so those run until the source is left.
   */
  async #summarize(aggregate: Aggregate, request: WidgetAggregationRequest): Promise<SourceAggregationResult | null> {
    const { kind, field, valueField, stat, where, extent, spatialFilters = [], searchText = "" } = request;
    const signal = request.signal ? AbortSignal.any([request.signal, this.#signal]) : this.#signal;
    this.#refuseTwoAreas(spatialFilters.length, extent);
    const expr = allOf([request.filter, this.#searchedBy(searchText)]);
    const isNarrowed = Boolean(expr || extent || spatialFilters.length);
    const askWhole = (question: Question) => this.#summarizeUnfiltered(aggregate, question);
    const askScope = (question: Question) =>
      isNarrowed ? aggregate({ ...question, filter: expr, extent, spatialFilters, signal }) : askWhole(question);
    const question = { kind, field, valueField, stat, where, signal: this.#signal };
    if (kind === "groupBy") return askScope(question);
    const [answer, whole, rows] = await Promise.all([
      askScope(question),
      askWhole(question),
      where ? askScope({ kind: "count", signal: this.#signal }) : null,
    ]);
    return answer && { ...answer, baseline: whole?.value, totalCount: (rows ?? whole)?.count };
  }

  #summarizeUnfiltered(aggregate: Aggregate, question: Question): ReturnType<Aggregate> {
    const key = JSON.stringify(question);
    const known = this.#unfiltered.get(key);
    if (known) return known;
    const asked = aggregate(question);
    this.#unfiltered.set(key, asked);
    asked.catch(() => this.#unfiltered.get(key) === asked && this.#unfiltered.delete(key));
    return asked;
  }
}
