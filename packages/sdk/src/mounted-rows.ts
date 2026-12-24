import type { BBox, FeatureCollection } from "geojson";
import { hasGeometry } from "./filter.js";
import { requireDrawable } from "./query/drawable.js";
import { type LoadOptions, RowLoader, type RowScope, lonLatExtent } from "./query/row-loader.js";
import type { FilterExpr, HonuaMapLike, HonuaQuery, HonuaSource, LoadedRows } from "./types.js";

const MOVE_SETTLE_MS = 200;

export interface MountedRowsOptions {
  readonly query: HonuaQuery & LoadOptions;
  readonly signal?: AbortSignal;
  readonly show: (drawable: FeatureCollection, loadedRows: LoadedRows) => void;
  readonly reportError: (error: Error) => void;
}

const isSameArea = (left: BBox | null, right: BBox | null) =>
  left === right || Boolean(left && right && left.every((value, index) => value === right[index]));

/** Nobody waits for a refresh after a move, and `reportError` has already told the app. */
const ignoreReported = (): void => {};

/** The rows of one mounted source. Every request is built from its query, its filter and the visible area. */
export class MountedRows {
  readonly #map: HonuaMapLike;
  readonly #source: HonuaSource<any>;
  readonly #options: MountedRowsOptions;
  readonly #loader: RowLoader<any>;
  #filter: FilterExpr | null = null;
  #requestedArea: BBox | null = null;
  #requestNumber = 0;
  /** The newest load, or null while the rows on the map are not these. */
  #latest: Promise<void> | null = null;
  #moveTimer: ReturnType<typeof setTimeout> | undefined;
  #loadedRows: LoadedRows | null = null;

  constructor(map: HonuaMapLike, source: HonuaSource<any>, options: MountedRowsOptions) {
    this.#map = map;
    this.#source = source;
    this.#options = options;
    this.#loader = new RowLoader(source, options.query);
    map.on?.("moveend", this.#onMoveEnd);
  }

  get loadedRows(): LoadedRows | null {
    return this.#loadedRows;
  }

  /** Where the rows are, when they load by visible area and the map must first go there. */
  async extentToVisit(): Promise<BBox | null> {
    const { signal } = this.#options;
    if ((await this.#loader.settleMode(signal)) !== "viewport") return null;
    return lonLatExtent(await this.#source.inspect({ signal, stream: false }).catch(() => null));
  }

  setFilter(filter: FilterExpr | null): Promise<void> {
    this.#filter = filter;
    return this.refresh();
  }

  /** Load again for the current filter and visible area. Settles when the newest load has. */
  refresh(): Promise<void> {
    clearTimeout(this.#moveTimer);
    this.#latest = this.#loadAndShow();
    return this.#latest;
  }

  /** The app shows its own features now, so a load in flight must not replace them. */
  release(): void {
    clearTimeout(this.#moveTimer);
    this.#requestNumber += 1;
    this.#loader.cancel();
    this.#latest = this.#loadedRows = null;
  }

  dispose(): void {
    this.release();
    this.#map.off?.("moveend", this.#onMoveEnd);
  }

  readonly #onMoveEnd = (): void => {
    if (!this.#latest || !this.#loader.followsVisibleArea) return;
    clearTimeout(this.#moveTimer);
    if (isSameArea(this.#requestedArea, this.#visibleArea())) return;
    this.#moveTimer = setTimeout(() => void this.refresh().catch(ignoreReported), MOVE_SETTLE_MS);
  };

  #visibleArea(): BBox | null {
    const bounds = this.#map.getBounds?.();
    const [southWest, northEast] = [bounds?.getSouthWest?.(), bounds?.getNorthEast?.()];
    return southWest && northEast ? [southWest.lng, southWest.lat, northEast.lng, northEast.lat] : null;
  }

  /** The rows for this request, or null when a newer one or the app has replaced it. */
  async #loadDrawable(scope: RowScope, requestNumber: number) {
    const { signal } = this.#options;
    const loaded = await this.#loader.load(scope, signal);
    const isReplaced = () => requestNumber !== this.#requestNumber;
    if (!loaded) return null;
    try {
      await requireDrawable(this.#source, loaded, signal);
    } catch (error) {
      if (!isReplaced()) throw error;
    }
    return isReplaced() ? null : loaded;
  }

  async #loadAndShow(): Promise<void> {
    this.#requestNumber += 1;
    const requestNumber = this.#requestNumber;
    this.#requestedArea = this.#visibleArea();
    const scope = { filter: this.#filter, visibleArea: this.#requestedArea };
    const { signal, reportError } = this.#options;
    const loaded = await this.#loadDrawable(scope, requestNumber).catch((error) => {
      this.#requestedArea = null;
      if (!signal?.aborted) reportError(error);
      throw error;
    });
    if (!loaded) return requestNumber === this.#requestNumber ? undefined : (this.#latest ?? undefined);
    this.#loadedRows = loaded.loadedRows;
    this.#options.show({ type: "FeatureCollection", features: loaded.features.filter(hasGeometry) }, loaded.loadedRows);
    this.#onMoveEnd();
  }
}
