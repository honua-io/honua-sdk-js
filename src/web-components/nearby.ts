/**
 * `<honua-nearby>`: what is near this place. The origin comes from the search
 * (`honua-geocode-select`), the locate control (`honua-locate-change`), a map
 * click (`honua-map-click`), or the `origin` property.
 */

import { escapeHtml } from "../controls/element-utils.js";
import type { IsochroneContour } from "../routing/isochrone.js";
import { requestIsochrone } from "../routing/isochrone.js";
import type { RoutingProvider } from "../routing/provider.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import { type HonuaOverlayMap, removeGeoJsonOverlay, showGeoJsonOverlay } from "./map-overlay.js";
import {
  type HonuaNearbyLayer,
  type HonuaNearbyLayerResult,
  type HonuaNearbyOrigin,
  type HonuaNearbyRanking,
  type HonuaNearbyResult,
  findNearbyFeatures,
  isNearbyOrigin,
} from "./nearby-search.js";
import { localeNumberFormat } from "./number-format.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export type HonuaNearbyStatus = "idle" | "searching" | "ready" | "error";

/** Origin events the control listens for, set with the space-separated `origin-events` attribute. */
export type HonuaNearbyOriginEvent = "search" | "locate" | "click";

/** Replaceable user-visible text. */
export interface HonuaNearbyMessages {
  readonly label?: string;
  readonly idle?: string;
  readonly searching?: string;
  readonly distanceOnly?: string;
  readonly empty?: string;
  readonly error?: (error: unknown) => string;
  readonly layerError?: (layerTitle: string) => string;
  readonly distance?: (meters: number) => string;
  readonly travelTime?: (seconds: number) => string;
}

export interface HonuaNearbyChangeDetail {
  readonly status: HonuaNearbyStatus;
  readonly origin?: HonuaNearbyOrigin;
  readonly layers: readonly HonuaNearbyLayerResult[];
  /** Travel-time areas, when `isochrone-minutes` is set and the provider supports them. */
  readonly isochrones?: readonly IsochroneContour[];
  /** Why the travel-time areas failed; the nearby results are still reported. */
  readonly isochroneError?: unknown;
  readonly error?: unknown;
}

export interface HonuaNearbySelectDetail {
  readonly origin: HonuaNearbyOrigin;
  readonly result: HonuaNearbyResult;
}

/** Anything with a writable `route`, such as `<honua-directions>`. */
export interface HonuaNearbyDirectionsTarget {
  route: { summary?: string; polyline?: unknown } | undefined;
}

interface TravelTimeAreas {
  readonly contours: readonly IsochroneContour[];
  readonly error?: unknown;
}

let nearbyInstances = 0;
const OVERLAY_COLOR = "#2563eb";

const STYLES = `
:host { display: block; }
section { display: grid; gap: 0.5rem; }
h3, h4, p { margin: 0; }
ol { margin: 0; padding-inline-start: 1.25rem; }
button { font: inherit; text-align: start; }
`;

export class HonuaNearbyElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "rank-by", "isochrone-minutes", "locale"];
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
  #map: HonuaOverlayMap | undefined;
  readonly #routeOverlayId: string;
  readonly #isochroneOverlayId: string;

  public constructor() {
    super();
    nearbyInstances += 1;
    this.#routeOverlayId = `honua-nearby-${nearbyInstances}-route`;
    this.#isochroneOverlayId = `honua-nearby-${nearbyInstances}-isochrone`;
  }

  /** Map to draw the selected route and travel-time areas on. Replacing it clears them from the previous map. */
  public get map(): HonuaOverlayMap | undefined {
    return this.#map;
  }

  public set map(map: HonuaOverlayMap | undefined) {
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
    removeGeoJsonOverlay(this.#map, this.#routeOverlayId);
    removeGeoJsonOverlay(this.#map, this.#isochroneOverlayId);
  }

  public attributeChangedCallback(name: string): void {
    if (name === "rank-by" || name === "isochrone-minutes") void this.#refresh();
    else this.render();
  }

  /** Emit `honua-nearby-select`, hand the route to the directions control and draw it. */
  public select(result: HonuaNearbyResult): void {
    const origin = this.#origin;
    if (!origin) return;
    if (result.route) {
      const line = { type: "LineString", coordinates: result.route.geometry };
      if (this.directions) this.directions.route = { summary: this.#resultLabel(result), polyline: line };
      showGeoJsonOverlay(this.#map, {
        id: this.#routeOverlayId,
        data: line,
        paint: { color: OVERLAY_COLOR, lineWidth: 4 },
      });
    }
    this.#dispatch<HonuaNearbySelectDetail>("honua-nearby-select", { origin, result });
  }

  /** Search again for the current origin; only while connected, so a detached panel starts no work. */
  async #refresh(): Promise<void> {
    this.#search?.abort();
    this.#search = undefined;
    if (!this.#connected) return;
    const origin = this.#origin;
    if (!origin) {
      this.#settle("idle", [], { contours: [] });
      return;
    }
    if (!isNearbyOrigin(origin)) {
      this.#settle(
        "error",
        [],
        { contours: [] },
        new RangeError("Nearby origin must be a finite WGS84 [longitude, latitude]."),
      );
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
      this.#settle("ready", layers, isochrones);
    } catch (error) {
      if (search.signal.aborted) return;
      this.#settle("error", [], { contours: [] }, error);
    }
  }

  async #requestTravelTimeAreas(origin: HonuaNearbyOrigin, signal: AbortSignal): Promise<TravelTimeAreas> {
    const minutes = this.#isochroneMinutes();
    const routing = this.#routing;
    if (minutes.length === 0 || !routing?.capabilities.includes("isochrone")) return { contours: [] };
    try {
      const result = await requestIsochrone(routing, {
        origin: { longitude: origin[0], latitude: origin[1] },
        minutes,
        signal,
      });
      return { contours: result.contours };
    } catch (error) {
      return { contours: [], error };
    }
  }

  #settle(
    status: HonuaNearbyStatus,
    layers: readonly HonuaNearbyLayerResult[],
    isochrones: TravelTimeAreas,
    error?: unknown,
  ): void {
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
      ...(error === undefined ? {} : { error }),
    });
  }

  /** Replace the drawn travel-time areas; a map that rejects them is reported as the isochrone error. */
  #drawIsochrones(): void {
    removeGeoJsonOverlay(this.#map, this.#routeOverlayId);
    if (this.#isochrones.contours.length === 0) {
      removeGeoJsonOverlay(this.#map, this.#isochroneOverlayId);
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
    return this.getAttribute("rank-by") === "travel-time" ? "travel-time" : "distance";
  }

  #isochroneMinutes(): number[] {
    return (this.getAttribute("isochrone-minutes") ?? "")
      .split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isFinite(value) && value > 0);
  }

  #originEvents(): ReadonlySet<HonuaNearbyOriginEvent> {
    const configured = (this.getAttribute("origin-events") ?? "search locate").split(/\s+/);
    return new Set(
      configured.filter((name): name is HonuaNearbyOriginEvent => ["search", "locate", "click"].includes(name)),
    );
  }

  readonly #onOriginEvent = (event: Event): void => {
    const origin = originFromEvent(event, this.#originEvents());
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
    const root = this.shadowRoot;
    if (!root) return;
    const label = this.getAttribute("label") ?? this.#messages.label ?? "Nearby";
    renderCspSafeShadowHtml(
      root,
      `<style>${STYLES}</style><section part="nearby" aria-label="${escapeHtml(label)}" aria-busy="${String(
        this.#status === "searching",
      )}" data-status="${this.#status}"><h3 part="label">${escapeHtml(label)}</h3>${this.#statusLine()}${this.#layerLists()}</section>`,
    );
    root.querySelectorAll<HTMLButtonElement>("button[data-result]").forEach((button) => {
      button.addEventListener("click", () => {
        const [layerIndex, resultIndex] = (button.dataset.result ?? "").split(":").map(Number);
        const result = this.#results[layerIndex ?? -1]?.results[resultIndex ?? -1];
        if (result) this.select(result);
      });
    });
  }

  #statusLine(): string {
    const role = this.#status === "error" ? "alert" : "status";
    return `<p part="status" role="${role}" aria-live="polite">${escapeHtml(this.#statusText())}</p>`;
  }

  #statusText(): string {
    const messages = this.#messages;
    switch (this.#status) {
      case "idle":
        return messages.idle ?? "Choose a place to see what is nearby.";
      case "searching":
        return messages.searching ?? "Searching nearby…";
      case "error":
        return messages.error?.(this.#error) ?? "Nearby features could not be found.";
      case "ready":
        if (this.#results.every((layer) => layer.results.length === 0 && layer.error === undefined)) {
          return messages.empty ?? "Nothing was found nearby.";
        }
        return this.#routing?.capabilities.includes("route")
          ? ""
          : (messages.distanceOnly ?? "Straight-line distances; no routing provider is configured.");
    }
  }

  #layerLists(): string {
    if (this.#status !== "ready") return "";
    return this.#results
      .map((layer, layerIndex) => {
        const heading = `<h4 part="layer-title">${escapeHtml(layer.title)}</h4>`;
        if (layer.error !== undefined) {
          const text = this.#messages.layerError?.(layer.title) ?? `${layer.title} could not be searched.`;
          return `${heading}<p part="layer-error" role="alert">${escapeHtml(text)}</p>`;
        }
        const items = layer.results
          .map(
            (result, resultIndex) =>
              `<li><button type="button" part="result" data-result="${layerIndex}:${resultIndex}">${escapeHtml(
                this.#resultLabel(result),
              )}</button></li>`,
          )
          .join("");
        return `${heading}<ol part="results">${items}</ol>`;
      })
      .join("");
  }

  #resultLabel(result: HonuaNearbyResult): string {
    const parts = [result.title, this.#formatDistance(result.distanceMeters)];
    if (result.route) parts.push(this.#formatTravelTime(result.route.durationSeconds));
    return parts.join(" · ");
  }

  #formatDistance(meters: number): string {
    if (this.#messages.distance) return this.#messages.distance(meters);
    const locale = this.getAttribute("locale");
    return meters < 1000
      ? localeNumberFormat(locale, { style: "unit", unit: "meter", maximumFractionDigits: 0 }).format(meters)
      : localeNumberFormat(locale, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }).format(
          meters / 1000,
        );
  }

  #formatTravelTime(seconds: number): string {
    if (this.#messages.travelTime) return this.#messages.travelTime(seconds);
    return localeNumberFormat(this.getAttribute("locale"), {
      style: "unit",
      unit: "minute",
      maximumFractionDigits: 0,
    }).format(Math.max(1, Math.round(seconds / 60)));
  }
}

const ORIGIN_EVENT_TYPES = ["honua-geocode-select", "honua-locate-change", "honua-map-click"] as const;

/** Read a WGS84 origin from a search, locate or map-click event the control is configured to follow. */
export function originFromEvent(
  event: Event,
  accepted: ReadonlySet<HonuaNearbyOriginEvent>,
): HonuaNearbyOrigin | undefined {
  const detail = (event as CustomEvent<Record<string, unknown>>).detail;
  if (!detail || typeof detail !== "object") return undefined;
  if (event.type === "honua-geocode-select" && accepted.has("search")) {
    const candidate = detail.candidate as { longitude?: unknown; latitude?: unknown } | undefined;
    const origin = [candidate?.longitude, candidate?.latitude];
    return isNearbyOrigin(origin) ? origin : undefined;
  }
  if (event.type === "honua-locate-change" && accepted.has("locate") && detail.status === "ready") {
    const center = (detail.viewport as { center?: unknown } | undefined)?.center;
    return isNearbyOrigin(center) ? center : undefined;
  }
  if (event.type === "honua-map-click" && accepted.has("click")) {
    return isNearbyOrigin(detail.lngLat) ? detail.lngLat : undefined;
  }
  return undefined;
}

declare global {
  interface HTMLElementEventMap {
    "honua-nearby-change": CustomEvent<HonuaNearbyChangeDetail>;
    "honua-nearby-select": CustomEvent<HonuaNearbySelectDetail>;
  }
}
