/**
 * Loop-safe bidirectional camera synchronization across two or more
 * duck-typed MapLibre map instances with deterministic `[Symbol.dispose]` cleanup.
 *
 * @module
 */

/** Minimal geographic point accepted from a map's `getCenter()`. */
export interface SyncMapLngLat {
  readonly lng: number;
  readonly lat: number;
}

/** Camera snapshot copied between synchronized maps. */
export interface SyncMapCamera {
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
}

/** Camera properties that can participate in synchronization. */
export type SyncMapField = "center" | "zoom" | "bearing" | "pitch";

/** Duck-typed map surface satisfied by any MapLibre `Map` instance. */
export interface SyncableMap {
  getCenter(): SyncMapLngLat;
  getZoom(): number;
  getBearing?(): number;
  getPitch?(): number;
  jumpTo(camera: {
    center?: [number, number];
    zoom?: number;
    bearing?: number;
    pitch?: number;
  }): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** Configuration for {@link syncMaps}. */
export interface SyncMapsOptions {
  /** Which camera fields to mirror. Defaults to `["center", "zoom", "bearing", "pitch"]`. */
  readonly fields?: readonly SyncMapField[];
  /** Whether to immediately align follower maps to the first map on attach (`"first"` | `"none"`). */
  readonly alignOnAttach?: "first" | "none";
  /** Initial synchronization state (`"active"` | `"paused"`). Defaults to `"active"`. */
  readonly initialState?: "active" | "paused";
}

/** Disposable handle returned by {@link syncMaps}. */
export interface SyncMapsHandle extends Disposable {
  readonly active: boolean;
  readonly mapCount: number;
  pause(): void;
  resume(): void;
  syncNow(leaderIndex?: number): void;
  dispose(): void;
}

const ALL_FIELDS: readonly SyncMapField[] = Object.freeze(["center", "zoom", "bearing", "pitch"]);
const EPSILON = 1e-9;

class MapSyncSession implements SyncMapsHandle {
  readonly #maps: readonly SyncableMap[];
  readonly #fields: ReadonlySet<SyncMapField>;
  readonly #listeners: Array<{ readonly map: SyncableMap; readonly handler: () => void }> = [];
  readonly #lastApplied = new WeakMap<SyncableMap, SyncMapCamera>();
  #active: boolean;
  #disposed = false;
  #syncing = false;

  public constructor(maps: readonly SyncableMap[], options: SyncMapsOptions) {
    this.#maps = deduplicateMaps(maps);
    this.#fields = resolveFields(options.fields);
    this.#active = options.initialState !== "paused" && this.#maps.length >= 2;
    this.#attach(options.alignOnAttach ?? "first");
  }

  public get active(): boolean {
    return this.#active && !this.#disposed;
  }

  public get mapCount(): number {
    return this.#maps.length;
  }

  public pause(): void {
    if (!this.#disposed) this.#active = false;
  }

  public resume(): void {
    if (!this.#disposed && this.#maps.length >= 2) this.#active = true;
  }

  public syncNow(leaderIndex = 0): void {
    if (this.#disposed || this.#maps.length < 2) return;
    const leader = this.#maps[leaderIndex] ?? this.#maps[0];
    const previous = this.#active;
    this.#active = true;
    this.#propagateFrom(leader);
    this.#active = previous;
  }

  public dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#active = false;
    for (const entry of this.#listeners) {
      entry.map.off("move", entry.handler);
    }
    this.#listeners.length = 0;
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  #attach(alignOnAttach: "first" | "none"): void {
    if (this.#maps.length < 2) return;
    for (const map of this.#maps) {
      const handler = (): void => this.#propagateFrom(map);
      map.on("move", handler);
      this.#listeners.push({ map, handler });
    }
    if (this.#active && alignOnAttach === "first") {
      this.#propagateFrom(this.#maps[0]);
    }
  }

  #propagateFrom(leader: SyncableMap): void {
    if (this.#disposed || !this.#active || this.#syncing) return;
    const camera = readCamera(leader);
    if (!camera) return;
    const echoed = this.#lastApplied.get(leader);
    if (echoed && camerasEqual(camera, echoed, this.#fields)) {
      this.#lastApplied.delete(leader);
      return;
    }
    this.#lastApplied.delete(leader);
    this.#syncing = true;
    try {
      propagateCamera(this.#maps, { leader, camera, fields: this.#fields, lastApplied: this.#lastApplied });
    } finally {
      this.#syncing = false;
    }
  }
}

function propagateCamera(
  maps: readonly SyncableMap[],
  input: {
    readonly leader: SyncableMap;
    readonly camera: SyncMapCamera;
    readonly fields: ReadonlySet<SyncMapField>;
    readonly lastApplied: WeakMap<SyncableMap, SyncMapCamera>;
  },
): void {
  for (const target of maps) {
    if (target === input.leader) continue;
    if (applyCamera(target, input.camera, input.fields)) {
      const settled = readCamera(target);
      if (settled) input.lastApplied.set(target, settled);
    }
  }
}

/**
 * Synchronize camera movement (`center`, `zoom`, `bearing`, `pitch`) across two
 * or more MapLibre maps without echo loops.
 */
export function syncMaps(maps: readonly SyncableMap[], options: SyncMapsOptions = {}): SyncMapsHandle {
  return new MapSyncSession(maps, options);
}

function deduplicateMaps(maps: readonly SyncableMap[]): SyncableMap[] {
  const seen = new Set<SyncableMap>();
  const result: SyncableMap[] = [];
  for (const map of maps) {
    if (map && !seen.has(map)) {
      seen.add(map);
      result.push(map);
    }
  }
  return result;
}

function resolveFields(fields: readonly SyncMapField[] | undefined): ReadonlySet<SyncMapField> {
  if (!fields || fields.length === 0) return new Set(ALL_FIELDS);
  return new Set(fields);
}

function readCamera(map: SyncableMap): SyncMapCamera | undefined {
  const center = map.getCenter?.();
  const zoom = map.getZoom?.();
  if (!center || !Number.isFinite(center.lng) || !Number.isFinite(center.lat) || !Number.isFinite(zoom)) {
    return undefined;
  }
  const bearing = map.getBearing ? map.getBearing() : 0;
  const pitch = map.getPitch ? map.getPitch() : 0;
  return {
    center: [center.lng, center.lat],
    zoom,
    bearing: Number.isFinite(bearing) ? bearing : 0,
    pitch: Number.isFinite(pitch) ? pitch : 0,
  };
}

function camerasEqual(a: SyncMapCamera, b: SyncMapCamera, fields: ReadonlySet<SyncMapField>): boolean {
  if (
    fields.has("center") &&
    (Math.abs(a.center[0] - b.center[0]) > EPSILON || Math.abs(a.center[1] - b.center[1]) > EPSILON)
  ) {
    return false;
  }
  if (fields.has("zoom") && Math.abs(a.zoom - b.zoom) > EPSILON) return false;
  if (fields.has("bearing") && Math.abs(a.bearing - b.bearing) > EPSILON) return false;
  if (fields.has("pitch") && Math.abs(a.pitch - b.pitch) > EPSILON) return false;
  return true;
}

function applyCamera(target: SyncableMap, source: SyncMapCamera, fields: ReadonlySet<SyncMapField>): boolean {
  const current = readCamera(target);
  const patch: { center?: [number, number]; zoom?: number; bearing?: number; pitch?: number } = {};
  let changed = false;
  if (
    fields.has("center") &&
    (!current ||
      Math.abs(current.center[0] - source.center[0]) > EPSILON ||
      Math.abs(current.center[1] - source.center[1]) > EPSILON)
  ) {
    patch.center = [source.center[0], source.center[1]];
    changed = true;
  }
  if (fields.has("zoom") && (!current || Math.abs(current.zoom - source.zoom) > EPSILON)) {
    patch.zoom = source.zoom;
    changed = true;
  }
  if (fields.has("bearing") && (!current || Math.abs(current.bearing - source.bearing) > EPSILON)) {
    patch.bearing = source.bearing;
    changed = true;
  }
  if (fields.has("pitch") && (!current || Math.abs(current.pitch - source.pitch) > EPSILON)) {
    patch.pitch = source.pitch;
    changed = true;
  }
  if (changed) target.jumpTo(patch);
  return changed;
}
