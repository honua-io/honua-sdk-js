/**
 * The state behind `<honua-locate-control>`: geolocation requests (one fix or
 * a watch), the latest position, the status the panel shows, and the position
 * marker and accuracy ring drawn on the bound map. The element renders this
 * state and supplies the host hooks; it holds no locate logic of its own.
 *
 * Every request gets a serial number. Starting a new request, stopping a
 * watch, or disconnecting bumps it, so callbacks from an earlier request
 * never touch the state, the map, or the camera.
 *
 * @module
 */

import {
  type HonuaDistanceRankedFeature,
  type HonuaLocateFailureReason,
  type HonuaLocatePosition,
  type HonuaLocatePositionDetail,
  accuracyRingCoordinates,
  sortFeaturesByDistance,
} from "./locate-position.js";
import {
  type GeoJsonOverlay,
  type HonuaOverlayMap,
  removeGeoJsonOverlay,
  upsertGeoJsonOverlay,
} from "./map-overlay.js";
import type {
  HonuaComponentStatus,
  HonuaLocateChangeDetail,
  HonuaLocateControlMessages,
  HonuaViewportChangeDetail,
  HonuaViewportState,
} from "./types.js";

export const LOCATE_TRACK_ATTRIBUTE = "track";
export const LOCATE_SHOW_POSITION_ATTRIBUTE = "show-position";
const LOCATE_CHANGE_EVENT = "honua-locate-change";
const DEFAULT_ZOOM = 14;
const POSITION_COLOR = "#1d4ed8";
const POLYGON_FILTER = ["==", ["geometry-type"], "Polygon"];

/** The Geolocation API's `GeolocationPositionError.code` values. */
const FAILURE_REASONS_BY_CODE: Readonly<Record<number, HonuaLocateFailureReason>> = {
  1: "denied",
  2: "unavailable",
  3: "timeout",
};

const DEFAULT_FAILURE_MESSAGES: Readonly<Record<HonuaLocateFailureReason, string>> = {
  denied: "Location permission was denied.",
  unavailable: "Your position is unavailable.",
  timeout: "Locating timed out.",
};

/** What the session needs from its element. */
export interface LocateSessionHost {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  messages(): HonuaLocateControlMessages;
  dispatch<D>(type: string, detail: D): void;
  setViewport(viewport: HonuaViewportState): void;
  /** The visible state changed; re-render. */
  changed(): void;
}

let overlayCount = 0;

export class LocateSession {
  readonly #host: LocateSessionHost;
  readonly #overlay: GeoJsonOverlay;
  #status: HonuaComponentStatus = "idle";
  #message = "";
  #reason: HonuaLocateFailureReason | undefined;
  #position: HonuaLocatePosition | undefined;
  #watchId: number | undefined;
  #requestSerial = 0;
  #map: HonuaOverlayMap | undefined;
  /** Whether the map came from the element's `map` property rather than its `for` target. */
  #mapAssigned = false;

  public constructor(host: LocateSessionHost) {
    this.#host = host;
    overlayCount += 1;
    this.#overlay = positionOverlay(`honua-locate-position-${overlayCount}`);
  }

  public get status(): HonuaComponentStatus {
    return this.#status;
  }

  public get message(): string {
    return this.#message;
  }

  public get reason(): HonuaLocateFailureReason | undefined {
    return this.#reason;
  }

  public get position(): HonuaLocatePosition | undefined {
    return this.#position;
  }

  public get tracking(): boolean {
    return this.#watchId !== undefined;
  }

  public get map(): HonuaOverlayMap | undefined {
    return this.#map;
  }

  /** Whether a configured location or browser geolocation can answer a request. */
  public get supported(): boolean {
    return this.#configuredViewport() !== undefined || Boolean(globalThis.navigator?.geolocation);
  }

  /** Binds the map the element's `map` property names; it stays bound across detach and reattach. */
  public assignMap(map: HonuaOverlayMap | undefined): void {
    this.#mapAssigned = map !== undefined;
    this.#bindMap(map);
  }

  /** Binds a map resolved from the element's context, unless one was assigned. */
  public adoptMap(map: HonuaOverlayMap | undefined): void {
    if (!this.#mapAssigned) this.#bindMap(map);
  }

  /** Stops every request and takes the marker off the map; an adopted map is dropped. */
  public detach(): void {
    this.#cancelRequests();
    if (this.#map) removeGeoJsonOverlay(this.#map, this.#overlay);
    if (!this.#mapAssigned) this.#map = undefined;
  }

  public ranked<F extends { readonly geometry?: unknown }>(features: readonly F[]): HonuaDistanceRankedFeature<F>[] {
    const position = this.#position;
    if (!position) return features.map((feature) => ({ feature, distanceMeters: undefined }));
    return sortFeaturesByDistance(features, position);
  }

  /** Requests one fix, or starts a watch when `track` is set. Replaces any request in progress. */
  public locate(): void {
    this.#cancelRequests();
    const configured = this.#configuredViewport();
    if (configured) {
      this.#applyConfiguredLocation(configured);
      return;
    }
    const geolocation = globalThis.navigator?.geolocation;
    if (!geolocation) {
      this.#reportUnsupported();
      return;
    }
    this.#setStatus("loading", this.#messages().requesting ?? "Requesting location.");
    if (this.#host.hasAttribute(LOCATE_TRACK_ATTRIBUTE)) this.#watch(geolocation);
    else this.#requestOnce(geolocation);
    this.#host.changed();
  }

  /** Stops a running watch. The last position and its marker stay. */
  public stopTracking(): void {
    if (this.#watchId === undefined) return;
    this.#cancelRequests();
    if (this.#status === "ready") this.#message = this.#messages().applied ?? "Location applied.";
    this.#host.changed();
  }

  /** Draws or removes the marker to match the current position and `show-position`. */
  public syncOverlay(): void {
    const map = this.#map;
    if (!map) return;
    const position = this.#position;
    if (position && this.#host.hasAttribute(LOCATE_SHOW_POSITION_ATTRIBUTE)) {
      upsertGeoJsonOverlay(map, this.#overlay, positionGeoJson(position));
    } else {
      removeGeoJsonOverlay(map, this.#overlay);
    }
  }

  #messages(): HonuaLocateControlMessages {
    return this.#host.messages();
  }

  #bindMap(map: HonuaOverlayMap | undefined): void {
    if (this.#map === map) return;
    if (this.#map) removeGeoJsonOverlay(this.#map, this.#overlay);
    this.#map = map;
    this.syncOverlay();
  }

  #cancelRequests(): void {
    this.#requestSerial += 1;
    if (this.#watchId === undefined) return;
    globalThis.navigator?.geolocation?.clearWatch(this.#watchId);
    this.#watchId = undefined;
  }

  /** A predicate that stays true only while no newer request has started. */
  #currentRequest(): () => boolean {
    const serial = this.#requestSerial;
    return () => serial === this.#requestSerial;
  }

  #requestOnce(geolocation: Geolocation): void {
    const current = this.#currentRequest();
    geolocation.getCurrentPosition(
      (fix) => {
        if (!current()) return;
        this.#recordPosition({ position: positionFromFix(fix), tracking: false });
        if (current()) this.#applyLocation(this.#viewportAt(this.#position));
      },
      (error) => {
        if (current()) this.#fail(error);
      },
    );
  }

  /** The first fix centers the map; later fixes move only the marker. */
  #watch(geolocation: Geolocation): void {
    const current = this.#currentRequest();
    let centered = false;
    this.#watchId = geolocation.watchPosition(
      (fix) => {
        if (!current()) return;
        this.#recordPosition({ position: positionFromFix(fix), tracking: true });
        if (!current()) return;
        if (centered) {
          this.#setStatus("ready", this.#messages().tracking ?? "Tracking location.");
          this.#host.changed();
          return;
        }
        centered = true;
        this.#applyLocation(this.#viewportAt(this.#position));
      },
      (error) => {
        if (current()) this.#fail(error);
      },
      { enableHighAccuracy: true },
    );
    // A denial delivered before watchPosition returned could not clear a watch it had no id for yet.
    if (this.#reason === "denied") this.#cancelRequests();
  }

  #applyConfiguredLocation(viewport: HonuaViewportState): void {
    const [longitude, latitude] = viewport.center ?? [];
    if (longitude !== undefined && latitude !== undefined) {
      this.#recordPosition({ position: { longitude, latitude }, tracking: false });
    }
    this.#applyLocation(viewport);
  }

  #recordPosition(detail: HonuaLocatePositionDetail): void {
    this.#position = detail.position;
    this.syncOverlay();
    this.#host.dispatch<HonuaLocatePositionDetail>("honua-locate-position", detail);
  }

  #applyLocation(viewport: HonuaViewportState): void {
    const messages = this.#messages();
    this.#setStatus(
      "ready",
      this.tracking ? (messages.tracking ?? "Tracking location.") : (messages.applied ?? "Location applied."),
    );
    this.#host.setViewport(viewport);
    const position = this.#position;
    this.#host.dispatch<HonuaLocateChangeDetail>(LOCATE_CHANGE_EVENT, {
      status: "ready",
      viewport,
      ...(position ? { position } : {}),
    });
    this.#host.dispatch<HonuaViewportChangeDetail>("honua-viewport-change", viewport);
    this.#host.changed();
  }

  #reportUnsupported(): void {
    this.#setStatus("unsupported", this.#messages().unavailable ?? "Geolocation is unavailable.");
    this.#host.dispatch<HonuaLocateChangeDetail>(LOCATE_CHANGE_EVENT, {
      status: "unsupported",
      message: this.#message,
    });
    this.#host.changed();
  }

  #fail(error: GeolocationPositionError): void {
    const reason = FAILURE_REASONS_BY_CODE[error.code];
    if (reason === "denied") this.#cancelRequests();
    this.#setStatus("error", failureMessage(this.#messages(), error, reason));
    this.#reason = reason;
    this.#host.dispatch<HonuaLocateChangeDetail>(LOCATE_CHANGE_EVENT, {
      status: "error",
      error,
      message: error.message,
      ...(reason ? { reason } : {}),
    });
    this.#host.changed();
  }

  /** Sets the status and message and clears the failure reason. */
  #setStatus(status: HonuaComponentStatus, message: string): void {
    this.#status = status;
    this.#message = message;
    this.#reason = undefined;
  }

  #viewportAt(position: HonuaLocatePosition | undefined): HonuaViewportState {
    const zoom = this.#zoom();
    return position ? { center: [position.longitude, position.latitude], zoom } : { zoom };
  }

  /** The `latitude` / `longitude` pair, when both attributes hold finite numbers. */
  #configuredViewport(): HonuaViewportState | undefined {
    const declaredLatitude = this.#host.getAttribute("latitude");
    const declaredLongitude = this.#host.getAttribute("longitude");
    if (!declaredLatitude?.trim() || !declaredLongitude?.trim()) return undefined;
    const latitude = Number(declaredLatitude);
    const longitude = Number(declaredLongitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
    return { center: [longitude, latitude], zoom: this.#zoom() };
  }

  #zoom(): number {
    const zoom = Number(this.#host.getAttribute("zoom"));
    return Number.isFinite(zoom) ? zoom : DEFAULT_ZOOM;
  }
}

/** Caller message first, then the reason's message, then the browser's text, then an English default. */
function failureMessage(
  messages: HonuaLocateControlMessages,
  error: GeolocationPositionError,
  reason: HonuaLocateFailureReason | undefined,
): string {
  const declared = messages.error?.(error);
  if (declared !== undefined) return declared;
  if (!reason) return error.message;
  const byReason = { denied: messages.denied, unavailable: messages.positionUnavailable, timeout: messages.timeout };
  return byReason[reason] ?? (error.message || DEFAULT_FAILURE_MESSAGES[reason]);
}

function positionFromFix(fix: GeolocationPosition): HonuaLocatePosition {
  const { longitude, latitude, accuracy } = fix.coords;
  return {
    longitude,
    latitude,
    ...(Number.isFinite(accuracy) && accuracy > 0 ? { accuracy } : {}),
    ...(Number.isFinite(fix.timestamp) ? { timestamp: fix.timestamp } : {}),
  };
}

function positionOverlay(sourceId: string): GeoJsonOverlay {
  return {
    sourceId,
    layers: [
      {
        id: `${sourceId}-accuracy-fill`,
        type: "fill",
        filter: POLYGON_FILTER,
        paint: { "fill-color": POSITION_COLOR, "fill-opacity": 0.12 },
      },
      {
        id: `${sourceId}-accuracy-line`,
        type: "line",
        filter: POLYGON_FILTER,
        paint: { "line-color": POSITION_COLOR, "line-width": 1 },
      },
      {
        id: `${sourceId}-marker`,
        type: "circle",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": POSITION_COLOR,
          "circle-radius": 7,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      },
    ],
  };
}

/** The accuracy ring (when the fix reports an accuracy) under the position point. */
function positionGeoJson(position: HonuaLocatePosition): unknown {
  const point = {
    type: "Feature",
    properties: { kind: "position" },
    geometry: { type: "Point", coordinates: [position.longitude, position.latitude] },
  };
  if (position.accuracy === undefined) return { type: "FeatureCollection", features: [point] };
  const ring = {
    type: "Feature",
    properties: { kind: "accuracy", accuracy: position.accuracy },
    geometry: { type: "Polygon", coordinates: [accuracyRingCoordinates(position, position.accuracy)] },
  };
  return { type: "FeatureCollection", features: [ring, point] };
}
