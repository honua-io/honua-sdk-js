/**
 * Guided flyover: a camera tour through named stops, defined as data in the bookmark format. The tour plays,
 * pauses, resumes and jumps; any user gesture on the map pauses it, and a reduced-motion preference replaces
 * each flight with a cut. Every arrival is published to the shared exploration state and announced.
 *
 * @module
 */

import type { ExplorationTourStop, SetTourStopIntent } from "../exploration/types.js";

/** Camera for a stop, as bookmarks store it: WGS84 `center`, MapLibre zoom, optional pitch and bearing. */
export interface FlyoverViewport {
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
}

/** One named stop. A bookmark (`{ id, label, viewport }`) is a stop with the default dwell and no caption. */
export interface FlyoverStop {
  readonly id: string;
  readonly label: string;
  readonly viewport: FlyoverViewport;
  readonly caption?: string;
  /** How long the tour stays at this stop after arriving. */
  readonly dwellMs?: number;
}

export interface Flyover {
  readonly id: string;
  readonly stops: readonly FlyoverStop[];
}

type CameraOptions = { center: [number, number]; zoom: number; pitch?: number; bearing?: number };

/** User input that pauses the tour. Camera-start events count only when they carry the input event. */
export type FlyoverGestureEvent =
  | "mousedown"
  | "touchstart"
  | "wheel"
  | "dragstart"
  | "zoomstart"
  | "rotatestart"
  | "pitchstart";

/** The parts of a MapLibre map the player drives and listens to. */
export interface FlyoverCameraTarget {
  flyTo(options: CameraOptions & { duration: number; essential?: boolean }): unknown;
  jumpTo(options: CameraOptions): unknown;
  /** Stop a camera animation in progress, so a paused tour does not keep flying. */
  stop?(): unknown;
  on(type: FlyoverGestureEvent, listener: (event?: { readonly originalEvent?: unknown }) => void): unknown;
  off(type: FlyoverGestureEvent, listener: (event?: { readonly originalEvent?: unknown }) => void): unknown;
}

export type FlyoverStatus = "idle" | "playing" | "paused" | "ended";

export interface FlyoverPlayerState {
  readonly status: FlyoverStatus;
  /** Zero-based index of the current stop; -1 before the tour starts. */
  readonly index: number;
  readonly stop?: FlyoverStop;
  /** Why the tour last paused. */
  readonly pausedBy?: "user" | "gesture";
}

export interface CreateFlyoverPlayerOptions {
  readonly flyover: Flyover;
  readonly camera: FlyoverCameraTarget;
  /** Shared exploration context (or view) the current stop is published to. */
  readonly exploration?: { dispatch(intent: SetTourStopIntent): unknown };
  /** Receives the text announced on arrival at each stop, for a live region. */
  readonly announce?: (message: string) => void;
  /** @default the `prefers-reduced-motion: reduce` media query */
  readonly prefersReducedMotion?: () => boolean;
  /** @default 4000 */
  readonly flightMs?: number;
  /** Dwell for stops that set none. @default 6000 */
  readonly defaultDwellMs?: number;
}

export interface FlyoverPlayer {
  readonly state: FlyoverPlayerState;
  /** Start from the first stop, or resume a paused tour. */
  play(): void;
  pause(): void;
  /** Move to the current stop again and carry on from it. */
  resume(): void;
  /** Move to a stop by id or index; a playing tour keeps playing from there. */
  jumpTo(stop: string | number): void;
  subscribe(listener: (state: FlyoverPlayerState) => void): () => void;
  /** Stop, release the gesture listeners and clear the published stop. */
  dispose(): void;
}

const DEFAULT_FLIGHT_MS = 4000;
const DEFAULT_DWELL_MS = 6000;
const GESTURES: readonly FlyoverGestureEvent[] = [
  "mousedown",
  "touchstart",
  "wheel",
  "dragstart",
  "zoomstart",
  "rotatestart",
  "pitchstart",
];
const INPUT_EVENTS = new Set<FlyoverGestureEvent>(["mousedown", "touchstart", "wheel"]);

/** Create a player for `options.flyover` on `options.camera`. Nothing moves until `play()`. */
export function createFlyoverPlayer(options: CreateFlyoverPlayerOptions): FlyoverPlayer {
  assertFlyover(options.flyover);
  const tour = new FlyoverTour(options);
  return {
    get state() {
      return tour.state;
    },
    play: () => tour.play(),
    pause: () => tour.pause("user"),
    resume: () => tour.resume(),
    jumpTo: (stop) => tour.jumpTo(stop),
    subscribe: (listener) => tour.subscribe(listener),
    dispose: () => tour.dispose(),
  };
}

class FlyoverTour {
  state: FlyoverPlayerState = { status: "idle", index: -1 };
  readonly #options: CreateFlyoverPlayerOptions;
  readonly #listeners = new Set<(state: FlyoverPlayerState) => void>();
  readonly #gestureListeners = new Map<FlyoverGestureEvent, (event?: { readonly originalEvent?: unknown }) => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;

  constructor(options: CreateFlyoverPlayerOptions) {
    this.#options = options;
    for (const type of GESTURES) {
      const listener = (event?: { readonly originalEvent?: unknown }) => {
        if (INPUT_EVENTS.has(type) || event?.originalEvent !== undefined) this.pause("gesture");
      };
      this.#gestureListeners.set(type, listener);
      options.camera.on(type, listener);
    }
  }

  play(): void {
    if (this.state.status === "playing") return;
    if (this.state.status === "paused") this.resume();
    else this.#arrive(0, "playing");
  }

  pause(pausedBy: "user" | "gesture"): void {
    if (this.state.status !== "playing") return;
    this.#clearTimer();
    this.#options.camera.stop?.();
    this.#setState({ ...this.state, status: "paused", pausedBy });
  }

  resume(): void {
    if (this.state.status !== "paused") return;
    this.#arrive(this.state.index, "playing");
  }

  jumpTo(stop: string | number): void {
    const stops = this.#options.flyover.stops;
    const index = typeof stop === "number" ? stop : stops.findIndex((candidate) => candidate.id === stop);
    if (!Number.isInteger(index) || index < 0 || index >= stops.length) {
      throw new RangeError(`Flyover ${this.#options.flyover.id} has no stop ${String(stop)}.`);
    }
    this.#arrive(index, this.state.status === "playing" ? "playing" : "paused");
  }

  subscribe(listener: (state: FlyoverPlayerState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#clearTimer();
    this.#options.camera.stop?.();
    for (const [type, listener] of this.#gestureListeners) this.#options.camera.off(type, listener);
    this.#gestureListeners.clear();
    if (this.state.index >= 0) this.#options.exploration?.dispatch({ kind: "set-tour-stop", tourStop: undefined });
    this.#listeners.clear();
  }

  /**
   * Move to stop `index`, publish and announce it, and when playing schedule the next stop, unless a listener
   * or the announcer paused, moved or disposed the tour in the meantime.
   */
  #arrive(index: number, status: "playing" | "paused"): void {
    if (this.#disposed) return;
    this.#clearTimer();
    const stop = this.#options.flyover.stops[index] as FlyoverStop;
    const flightMs = this.#moveTo(stop);
    this.#setState({ status, index, stop });
    this.#publish(index, stop);
    const unchanged =
      !this.#disposed && this.#timer === undefined && this.state.status === "playing" && this.state.index === index;
    if (status !== "playing" || !unchanged) return;
    const dwellMs = stop.dwellMs ?? this.#options.defaultDwellMs ?? DEFAULT_DWELL_MS;
    this.#timer = setTimeout(() => this.#advance(), flightMs + dwellMs);
  }

  #advance(): void {
    this.#timer = undefined;
    const next = this.state.index + 1;
    if (next < this.#options.flyover.stops.length) this.#arrive(next, "playing");
    else this.#setState({ ...this.state, status: "ended" });
  }

  /** Fly, or cut when reduced motion is preferred; returns how long the move takes. */
  #moveTo({ viewport }: FlyoverStop): number {
    const camera: CameraOptions = {
      center: [viewport.center[0], viewport.center[1]],
      zoom: viewport.zoom,
      ...(viewport.pitch !== undefined ? { pitch: viewport.pitch } : {}),
      ...(viewport.bearing !== undefined ? { bearing: viewport.bearing } : {}),
    };
    if ((this.#options.prefersReducedMotion ?? prefersReducedMotion)()) {
      this.#options.camera.jumpTo(camera);
      return 0;
    }
    const duration = this.#options.flightMs ?? DEFAULT_FLIGHT_MS;
    this.#options.camera.flyTo({ ...camera, duration });
    return duration;
  }

  #publish(index: number, stop: FlyoverStop): void {
    const count = this.#options.flyover.stops.length;
    const tourStop: ExplorationTourStop = {
      tourId: this.#options.flyover.id,
      stopId: stop.id,
      index,
      count,
      label: stop.label,
      ...(stop.caption !== undefined ? { caption: stop.caption } : {}),
    };
    this.#options.exploration?.dispatch({ kind: "set-tour-stop", tourStop });
    this.#options.announce?.(flyoverAnnouncement(tourStop));
  }

  #setState(state: FlyoverPlayerState): void {
    this.state = state;
    for (const listener of [...this.#listeners]) listener(state);
  }

  #clearTimer(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}

/** `"Stop 2 of 5: Harbor. Container cranes and the fuel pier."` */
export function flyoverAnnouncement(stop: ExplorationTourStop): string {
  const heading = `Stop ${stop.index + 1} of ${stop.count}: ${stop.label}.`;
  return stop.caption ? `${heading} ${stop.caption}` : heading;
}

export interface FlyoverLiveRegion {
  /** Pass to the player's `announce` option. */
  readonly announce: (message: string) => void;
  readonly element: HTMLElement;
  remove(): void;
}

/** A visually hidden, polite `role=status` region appended to `host`, for the player's announcements. */
export function createFlyoverLiveRegion(host: HTMLElement): FlyoverLiveRegion {
  const element = host.ownerDocument.createElement("div");
  element.setAttribute("role", "status");
  element.setAttribute("aria-live", "polite");
  element.setAttribute("aria-atomic", "true");
  Object.assign(element.style, {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  });
  host.append(element);
  return {
    element,
    announce: (message) => {
      element.textContent = message;
    },
    remove: () => element.remove(),
  };
}

function prefersReducedMotion(): boolean {
  const media = (globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia;
  return typeof media === "function" && media("(prefers-reduced-motion: reduce)").matches;
}

/** The flyover as bookmarks: the same `{ id, label, viewport }` records `<honua-bookmarks>` lists. */
export function flyoverToBookmarks(flyover: Flyover): FlyoverStop[] {
  return flyover.stops.map((stop) => ({ ...stop, viewport: { ...stop.viewport } }));
}

/** Read a flyover from bookmarks (an array, or its JSON). Bookmarks without caption or dwell keep the defaults. */
export function flyoverFromBookmarks(id: string, bookmarks: unknown): Flyover {
  const records = typeof bookmarks === "string" ? (JSON.parse(bookmarks) as unknown) : bookmarks;
  if (!Array.isArray(records)) throw new TypeError("Flyover bookmarks must be an array.");
  const flyover = { id, stops: records.map(stopFromBookmark) };
  assertFlyover(flyover);
  return flyover;
}

function stopFromBookmark(record: unknown): FlyoverStop {
  const { id, label, viewport, caption, dwellMs } = (record ?? {}) as Record<string, unknown>;
  const { center, zoom, pitch, bearing } = (viewport ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || typeof label !== "string" || !Array.isArray(center) || typeof zoom !== "number") {
    throw new TypeError("Each flyover bookmark needs a string id and label and a viewport with center and zoom.");
  }
  return {
    id,
    label,
    viewport: {
      center: [Number(center[0]), Number(center[1])],
      zoom,
      ...(typeof pitch === "number" ? { pitch } : {}),
      ...(typeof bearing === "number" ? { bearing } : {}),
    },
    ...(typeof caption === "string" ? { caption } : {}),
    ...(typeof dwellMs === "number" ? { dwellMs } : {}),
  };
}

function assertFlyover(flyover: Flyover): void {
  if (flyover.stops.length === 0) throw new RangeError(`Flyover ${flyover.id} needs at least one stop.`);
  const ids = new Set(flyover.stops.map((stop) => stop.id));
  if (ids.size !== flyover.stops.length) throw new RangeError(`Flyover ${flyover.id} stop ids must be unique.`);
  for (const { id, viewport, dwellMs } of flyover.stops) {
    const [longitude, latitude] = viewport.center;
    const placed = Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(latitude) <= 90;
    if (!placed || !Number.isFinite(viewport.zoom) || (dwellMs !== undefined && !(dwellMs >= 0))) {
      throw new RangeError(`Flyover stop ${id} needs a WGS84 center, a finite zoom and a non-negative dwell.`);
    }
  }
}
