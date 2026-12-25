import { HonuaCapabilityNotSupportedError, type HonuaSource } from "@honua/sdk";
import type { LoadedRows } from "@honua/sdk/query";
import type { BBox } from "geojson";
import { type WidgetAggregationProvider, errMsg } from "./context-aggregation.js";
import type { FedLayer, FeedScope, LayerFeed } from "./layer-feed.js";
import type { AttachSourceOptions } from "./types.js";

type OpenSource = () => Promise<HonuaSource<any>>;

type Origin = { readonly options: AttachSourceOptions } & (
  | { readonly open: OpenSource }
  | { readonly source: HonuaSource<any> }
);

/** The dashboard that shows a source, told about every turn of its loading. */
export interface SourceFollower {
  readonly readScope: () => FeedScope;
  /** The id is not known while the source is still being opened. */
  readonly showLoading: (options: AttachSourceOptions, source?: HonuaSource<any>) => void;
  readonly showRefreshing: () => void;
  readonly showLayer: (layer: FedLayer, label?: string) => void;
  readonly showFailure: (message: string) => void;
  readonly showUnopened: (message: string) => void;
}

/** Follows one source at a time. Nothing that an earlier one still sends reaches the dashboard. */
export class FollowedSource {
  readonly #follower: SourceFollower;
  #origin: Origin | null = null;
  #feed: LayerFeed | null = null;
  /** How much of the Layer is loaded, when that is only a part. */
  #window: LoadedRows | null = null;
  #expectedViews = 0;
  /** What the last map showed before it left. Only another area is a sign of a map then. */
  #abandonedArea: BBox | null = null;
  #drawingError: unknown = null;
  #isWaitingForMap = false;
  #hasFailed = false;
  #isDisposed = false;

  constructor(follower: SourceFollower) {
    this.#follower = follower;
  }

  get isActive(): boolean {
    return this.#origin !== null;
  }

  get isWindow(): boolean {
    return this.#window !== null;
  }

  get loadedRows(): LoadedRows | null {
    return this.#isWaitingForMap ? null : this.#window;
  }

  /** Where the whole Layer is, when only a part of it is loaded. */
  get layerExtent(): BBox | null {
    return this.#window && this.#feed ? this.#feed.extent : null;
  }

  completeProvider(own: WidgetAggregationProvider | null): WidgetAggregationProvider | null {
    return this.#window && this.#feed ? this.#feed.complete(own) : own;
  }

  async open(open: OpenSource, options: AttachSourceOptions): Promise<void> {
    const origin = this.#start({ open, options });
    this.#follower.showLoading(options);
    try {
      const source = await open();
      if (this.#isCurrent(origin)) await this.attach(source, options);
    } catch (error) {
      if (!this.#isCurrent(origin)) return;
      this.#follower.showUnopened(errMsg(error));
      throw error;
    }
  }

  async attach(source: HonuaSource<any>, options: AttachSourceOptions): Promise<void> {
    const origin = this.#start({ source, options });
    this.#follower.showLoading(options, source);
    const { LayerFeed } = await import("./layer-feed.js");
    if (!this.#isCurrent(origin)) return;
    this.#feed = new LayerFeed(source, options);
    await this.#loadRows(this.#feed);
  }

  /** Load what another one followed. False when that was nothing. */
  restart(previous: FollowedSource): boolean {
    const origin = previous.#origin;
    if (!origin) return false;
    const options = { ...origin.options, signal: undefined };
    if ("open" in origin) void this.open(origin.open, options).catch(() => {});
    else void this.attach(origin.source, options);
    return true;
  }

  leave(): void {
    this.#feed?.stop();
    this.#origin = this.#feed = this.#window = this.#drawingError = null;
    this.#isWaitingForMap = this.#hasFailed = false;
  }

  /** Stops for good. What was followed stays known, so that another one can restart it. */
  dispose(): void {
    this.#isDisposed = true;
    this.#feed?.stop();
    this.#feed = null;
  }

  /** Read the rows again when they are a window on the Layer, or when they could not be read. */
  refresh(): void {
    if (!this.#feed || (!this.#feed.isWindow && !this.#hasFailed)) return;
    this.#reload(this.#feed);
  }

  followVisibleArea(): void {
    if (this.#feed?.followsVisibleArea) this.refresh();
  }

  forgetTotals(): void {
    this.#feed?.forgetTotals();
  }

  expectVisibleArea(): () => void {
    this.#expectedViews += 1;
    if (this.#drawingError) this.#follower.showFailure(errMsg(this.#drawingError));
    let isExpected = true;
    return () => {
      if (!isExpected) return;
      isExpected = false;
      this.#expectedViews -= 1;
      if (this.#expectedViews === 0) this.#continueWithoutMap();
    };
  }

  #continueWithoutMap(): void {
    this.#abandonedArea = this.#follower.readScope().visibleArea;
    if (this.#feed && this.#drawingError) this.#reload(this.#feed);
    else if (!this.#abandonedArea) this.followVisibleArea();
  }

  #hasMap(): boolean {
    const { visibleArea } = this.#follower.readScope();
    return this.#expectedViews > 0 || (visibleArea !== null && visibleArea !== this.#abandonedArea);
  }

  #reload(feed: LayerFeed): void {
    this.#follower.showRefreshing();
    void this.#loadRows(feed);
  }

  #start(origin: Origin): Origin {
    this.leave();
    this.#origin = origin;
    return origin;
  }

  #isCurrent(origin: Origin): boolean {
    return !this.#isDisposed && this.#origin === origin;
  }

  /** Every outcome of a load goes through here. One that a newer load has overtaken changes nothing. */
  async #loadRows(feed: LayerFeed): Promise<void> {
    const { readScope } = this.#follower;
    try {
      const layer = await feed.load({ readScope, expectsVisibleArea: () => this.#expectedViews > 0 });
      if (!layer || this.#feed !== feed) return;
      this.#isWaitingForMap = layer.isWaiting;
      this.#drawingError = layer.drawingError;
      this.#hasFailed =
        Boolean(layer.drawingError) && !(layer.drawingError instanceof HonuaCapabilityNotSupportedError);
      if (layer.drawingError && this.#hasMap()) {
        this.#follower.showFailure(errMsg(layer.drawingError));
        return;
      }
      if (layer.drawingError) console.warn("The rows are shown without their shapes", layer.drawingError);
      this.#window = feed.isWindow ? layer.loadedRows : null;
      this.#follower.showLayer(layer, feed.label ?? layer.metadata?.name);
    } catch (error) {
      if (this.#feed !== feed) return;
      this.#isWaitingForMap = false;
      this.#hasFailed = true;
      this.#drawingError = null;
      this.#follower.showFailure(errMsg(error));
    }
  }
}
