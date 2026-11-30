/**
 * `<honua-nearby>`: what is near this place. The origin comes from the search
 * (`honua-geocode-select`), the locate control (`honua-locate-change`), a map
 * click (`honua-map-click`), or the `origin` property.
 */

import type { IsochroneContour, TravelTimeAreasUnavailable } from "../routing/isochrone.js";
import { requestTravelTimeAreas } from "../routing/isochrone.js";
import type { RoutingProvider } from "../routing/provider.js";
import { ORIGIN_EVENT_TYPES, nearbyOriginEvents, originFromEvent } from "./nearby-origin.js";
import {
  type HonuaNearbyLayer,
  type HonuaNearbyLayerResult,
  type HonuaNearbyOrigin,
  type HonuaNearbyRanking,
  type HonuaNearbyResult,
  findNearbyFeatures,
  isNearbyOrigin,
} from "./nearby-search.js";
import {
  type HonuaNearbyMessages,
  type HonuaNearbyStatus,
  nearbyResultLabel,
  renderNearbyPanel,
} from "./nearby-view.js";
import { type HonuaPanelOverlayMap, removePanelGeoJsonOverlay, showGeoJsonOverlay } from "./panel-overlay.js";

export type { HonuaNearbyOriginEvent } from "./nearby-origin.js";
export type { HonuaNearbyMessages, HonuaNearbyStatus } from "./nearby-view.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export interface HonuaNearbyChangeDetail {
  readonly status: HonuaNearbyStatus;
  readonly origin?: HonuaNearbyOrigin;
  readonly layers: readonly HonuaNearbyLayerResult[];
  /** Travel-time areas, when `isochrone-minutes` is set and the provider supports them. */
  readonly isochrones?: readonly IsochroneContour[];
  /** Why the travel-time areas failed; the nearby results are still reported. */
  readonly isochroneError?: unknown;
  /** Travel-time areas were asked for and none were computed: not offered, not entitled, no road network or busy. */
  readonly isochroneUnavailable?: TravelTimeAreasUnavailable;
  /** Limits, in minutes, within which too little of the road network is reachable to draw an area. */
  readonly isochroneUnreachable?: readonly number[];
  readonly error?: unknown;
}

export interface HonuaNearbySelectDetail {
  readonly origin: HonuaNearbyOrigin;
  readonly result: HonuaNearbyResult;
  /** Why the route could not be drawn on the map, when the map rejected it. */
  readonly routeDrawError?: unknown;
}

/** Anything with a writable `route`, such as `<honua-directions>`. */
export interface HonuaNearbyDirectionsTarget {
  route: { summary?: string; polyline?: unknown } | undefined;
}

interface SearchOutcome {
  readonly status: HonuaNearbyStatus;
  readonly layers?: readonly HonuaNearbyLayerResult[];
  readonly isochrones?: TravelTimeAreas;
  readonly error?: unknown;
}

interface TravelTimeAreas {
  readonly contours: readonly IsochroneContour[];
  readonly unreachable?: readonly number[];
  readonly error?: unknown;
  readonly unavailable?: TravelTimeAreasUnavailable;
}

const RANK_BY_ATTRIBUTE = "rank-by";
const ISOCHRONE_MINUTES_ATTRIBUTE = "isochrone-minutes";
let nearbyInstances = 0;
const OVERLAY_COLOR = "#2563eb";

export class HonuaNearbyElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", RANK_BY_ATTRIBUTE, ISOCHRONE_MINUTES_ATTRIBUTE, "locale"];
  }

  #layers: readonly HonuaNearbyLayer[] = [];
  #routing: RoutingProvider | undefined;
  #messages: HonuaNearbyMessages = {};
  #origin: HonuaNearbyOrigin | undefined;
  #status: HonuaNearbyStatus = "idle";
  #results: readonly HonuaNearbyLayerResult[] = [];
  #isochrones: TravelTimeAreas = { contours: [] };
  #error: unknown;
  #search: AbortController | undefined;
  #eventTarget: EventTarget | undefined;
  #connected = false;
  #map: HonuaPanelOverlayMap | undefined;
  readonly #routeOverlayId: string;
  readonly #isochroneOverlayId: string;

  public constructor() {
    super();
    nearbyInstances += 1;
    this.#routeOverlayId = `honua-nearby-${nearbyInstances}-route`;
    this.#isochroneOverlayId = `honua-nearby-${nearbyInstances}-isochrone`;
  }

  /** Map to draw the selected route and travel-time areas on. Replacing it clears them from the previous map. */
  public get map(): HonuaPanelOverlayMap | undefined {
    return this.#map;
  }

  public set map(map: HonuaPanelOverlayMap | undefined) {
    if (map === this.#map) return;
    this.#removeOverlays();
    this.#map = map;
    this.#drawIsochrones();
  }

  /** Directions control that receives the selected route. */
  public directions: HonuaNearbyDirectionsTarget | undefined;

  public get layers(): readonly HonuaNearbyLayer[] {
    return this.#layers;
  }

  public set layers(layers: readonly HonuaNearbyLayer[] | undefined) {
    this.#layers = layers ?? [];
    void this.#refresh();
  }

  public get routing(): RoutingProvider | undefined {
    return this.#routing;
  }

  public set routing(routing: RoutingProvider | undefined) {
    this.#routing = routing;
    void this.#refresh();
  }

  public get messages(): HonuaNearbyMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaNearbyMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  public get origin(): HonuaNearbyOrigin | undefined {
    return this.#origin;
  }

  /** Search around a WGS84 `[longitude, latitude]`; an invalid value reports an error instead of throwing. */
  public set origin(origin: HonuaNearbyOrigin | undefined) {
    this.#origin = origin;
    void this.#refresh();
  }

  public get status(): HonuaNearbyStatus {
    return this.#status;
  }

  public get results(): readonly HonuaNearbyLayerResult[] {
    return this.#results;
  }

  public connectedCallback(): void {
    this.#connected = true;
    this.#listen();
    void this.#refresh();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#unlisten();
    this.#search?.abort();
    this.#search = undefined;
    this.#removeOverlays();
  }

  #removeOverlays(): void {
    removePanelGeoJsonOverlay(this.#map, this.#routeOverlayId);
    removePanelGeoJsonOverlay(this.#map, this.#isochroneOverlayId);
  }

  public attributeChangedCallback(name: string): void {
    if (name === RANK_BY_ATTRIBUTE || name === ISOCHRONE_MINUTES_ATTRIBUTE) void this.#refresh();
    else this.render();
  }

  /** Emit `honua-nearby-select`, hand the route to the directions control and draw it. */
  public select(result: HonuaNearbyResult): void {
    const origin = this.#origin;
    if (!origin) return;
    if (result.route) {
      const line = { type: "LineString", coordinates: result.route.geometry };
      if (this.directions)
        this.directions.route = { summary: nearbyResultLabel(result, this.#wording()), polyline: line };
    }
    const routeDrawError = result.route ? this.#drawRoute(result.route.geometry) : undefined;
    this.#dispatch<HonuaNearbySelectDetail>("honua-nearby-select", {
      origin,
      result,
      ...(routeDrawError === undefined ? {} : { routeDrawError }),
    });
  }

  /** Draw the selected route; a map that rejects it (for example mid style reload) is reported, not thrown. */
  #drawRoute(coordinates: readonly (readonly number[])[]): unknown {
    try {
      showGeoJsonOverlay(this.#map, {
        id: this.#routeOverlayId,
        data: { type: "LineString", coordinates },
        paint: { color: OVERLAY_COLOR, lineWidth: 4 },
      });
      return undefined;
    } catch (error) {
      return error;
    }
  }

  /** Search again for the current origin; only while connected, so a detached panel starts no work. */
  async #refresh(): Promise<void> {
    this.#search?.abort();
    this.#search = undefined;
    if (!this.#connected) return;
    const origin = this.#origin;
    if (!origin) {
      this.#settle({ status: "idle" });
      return;
    }
    if (!isNearbyOrigin(origin)) {
      this.#settle({
        status: "error",
        error: new RangeError("Nearby origin must be a finite WGS84 [longitude, latitude]."),
      });
      return;
    }
    const search = new AbortController();
    this.#search = search;
    this.#status = "searching";
    this.render();
    try {
      const [layers, isochrones] = await Promise.all([
        findNearbyFeatures(origin, this.#layers, {
          ...(this.#routing ? { routing: this.#routing } : {}),
          rankBy: this.#ranking(),
          signal: search.signal,
        }),
        this.#requestTravelTimeAreas(origin, search.signal),
      ]);
      if (search.signal.aborted) return;
      this.#settle({ status: "ready", layers, isochrones });
    } catch (error) {
      if (search.signal.aborted) return;
      this.#settle({ status: "error", error });
    }
  }

  async #requestTravelTimeAreas(origin: HonuaNearbyOrigin, signal: AbortSignal): Promise<TravelTimeAreas> {
    const minutes = this.#isochroneMinutes();
    const routing = this.#routing;
    if (minutes.length === 0 || !routing) return { contours: [] };
    try {
      const result = await requestTravelTimeAreas(routing, {
        origin: { longitude: origin[0], latitude: origin[1] },
        minutes,
        signal,
      });
      if (result.status !== "ready") return { contours: [], unavailable: result };
      return { contours: result.contours, ...(result.unreachable ? { unreachable: result.unreachable } : {}) };
    } catch (error) {
      return { contours: [], error };
    }
  }

  #settle({ status, layers = [], isochrones = { contours: [] }, error }: SearchOutcome): void {
    this.#status = status;
    this.#results = layers;
    this.#isochrones = isochrones;
    this.#error = error;
    this.#drawIsochrones();
    this.render();
    const areas = this.#isochrones;
    this.#dispatch<HonuaNearbyChangeDetail>("honua-nearby-change", {
      status,
      ...(this.#origin ? { origin: this.#origin } : {}),
      layers,
      ...(areas.contours.length > 0 ? { isochrones: areas.contours } : {}),
      ...(areas.error === undefined ? {} : { isochroneError: areas.error }),
      ...(areas.unavailable ? { isochroneUnavailable: areas.unavailable } : {}),
      ...(areas.unreachable ? { isochroneUnreachable: areas.unreachable } : {}),
      ...(error === undefined ? {} : { error }),
    });
  }

  /** Replace the drawn travel-time areas; a map that rejects them is reported as the isochrone error. */
  #drawIsochrones(): void {
    removePanelGeoJsonOverlay(this.#map, this.#routeOverlayId);
    if (this.#isochrones.contours.length === 0) {
      removePanelGeoJsonOverlay(this.#map, this.#isochroneOverlayId);
      return;
    }
    const features = this.#isochrones.contours.map((contour) => ({
      type: "Feature",
      properties: { minutes: contour.minutes },
      geometry: contour.geometry,
    }));
    try {
      showGeoJsonOverlay(this.#map, {
        id: this.#isochroneOverlayId,
        data: { type: "FeatureCollection", features },
        paint: { color: OVERLAY_COLOR },
      });
    } catch (error) {
      this.#isochrones = { ...this.#isochrones, error };
    }
  }

  #ranking(): HonuaNearbyRanking {
    return this.getAttribute(RANK_BY_ATTRIBUTE) === "travel-time" ? "travel-time" : "distance";
  }

  #isochroneMinutes(): number[] {
    return (this.getAttribute(ISOCHRONE_MINUTES_ATTRIBUTE) ?? "")
      .split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isFinite(value) && value > 0);
  }

  readonly #onOriginEvent = (event: Event): void => {
    const origin = originFromEvent(event, nearbyOriginEvents(this.getAttribute("origin-events")));
    if (origin) this.origin = origin;
  };

  #listen(): void {
    const root = this.getRootNode?.();
    const target = root && "addEventListener" in root ? (root as EventTarget) : undefined;
    if (!target) return;
    this.#eventTarget = target;
    for (const type of ORIGIN_EVENT_TYPES) target.addEventListener(type, this.#onOriginEvent);
  }

  #unlisten(): void {
    for (const type of ORIGIN_EVENT_TYPES) this.#eventTarget?.removeEventListener(type, this.#onOriginEvent);
    this.#eventTarget = undefined;
  }

  #dispatch<D>(name: string, detail: D): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  private render(): void {
    if (!this.#connected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) return;
    renderNearbyPanel(
      this.shadowRoot,
      {
        ...this.#wording(),
        label: this.getAttribute("label") ?? this.#messages.label ?? "Nearby",
        status: this.#status,
        results: this.#results,
        error: this.#error,
        routed: this.#routing?.capabilities.includes("route") === true,
        travelTimeAreas: this.#isochrones,
      },
      (result) => this.select(result),
    );
  }

  #wording() {
    return { messages: this.#messages, locale: this.getAttribute("locale") };
  }
}

declare global {
  interface HTMLElementEventMap {
    "honua-nearby-change": CustomEvent<HonuaNearbyChangeDetail>;
    "honua-nearby-select": CustomEvent<HonuaNearbySelectDetail>;
  }
}
