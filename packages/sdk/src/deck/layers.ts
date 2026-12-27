import { HonuaValidationError } from "../errors.js";
import { resolvePalette, samplePalette } from "../style.js";
import { completeRows, isPosition } from "./complete-rows.js";
import type {
  ArcLayerOptions,
  DeckLayerInput,
  DeckLayerType,
  DeckPaletteInput,
  H3LayerOptions,
  HexbinLayerOptions,
  QuadbinLayerOptions,
  QuadbinTile,
  RgbaColor,
  SharedDeckLayerOptions,
  TripsLayerOptions,
} from "./types.js";

const DEFAULT_FALLBACK_RGBA: RgbaColor = [148, 163, 184, 255];

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** Convert a `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` hex string into a deck.gl `[r, g, b, a]` tuple. */
export function hexToRgba(hex: string, alpha?: number): RgbaColor {
  const clean = hex.trim().replace(/^#/, "");
  const fallbackAlpha = alpha === undefined ? 255 : clampByte(alpha);
  if (/^[0-9a-f]{3,4}$/i.test(clean)) {
    const r = Number.parseInt(clean[0] + clean[0], 16);
    const g = Number.parseInt(clean[1] + clean[1], 16);
    const b = Number.parseInt(clean[2] + clean[2], 16);
    const a = alpha !== undefined ? fallbackAlpha : clean.length === 4 ? Number.parseInt(clean[3] + clean[3], 16) : 255;
    return [r, g, b, a];
  }
  if (/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = alpha !== undefined ? fallbackAlpha : clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
    return [r, g, b, a];
  }
  return [DEFAULT_FALLBACK_RGBA[0], DEFAULT_FALLBACK_RGBA[1], DEFAULT_FALLBACK_RGBA[2], fallbackAlpha];
}

/** Resolve any Honua named palette (or hex array) into deck.gl `[r, g, b, a]` color tuples. */
export function paletteToRgba(palette?: DeckPaletteInput, count?: number, alpha = 255): readonly RgbaColor[] {
  const hexes = resolvePalette(palette);
  const sampled = count !== undefined ? samplePalette(hexes, count) : hexes;
  return sampled.map((c) => hexToRgba(c, alpha));
}

/** Map a MapLibre zoom level (`0–22`) to an H3 resolution (`0–11`), clamped to `[minRes, maxRes]`. */
export function resolveH3Resolution(
  zoom: number,
  opts?: { readonly minRes?: number; readonly maxRes?: number; readonly offset?: number },
): number {
  const minRes = opts?.minRes ?? 0;
  const maxRes = opts?.maxRes ?? 11;
  const offset = opts?.offset ?? 0;
  const safeZoom = Number.isFinite(zoom) ? Math.max(0, zoom) : 0;
  return Math.max(minRes, Math.min(maxRes, Math.floor(safeZoom / 2) + offset));
}

function parseQuadbinIndex(cell: string | bigint): bigint {
  if (typeof cell === "bigint") return cell;
  const clean = cell.trim();
  if (/^0x/i.test(clean)) return BigInt(clean);
  if (/^[0-9a-f]{15,16}$/i.test(clean)) return BigInt(`0x${clean}`);
  return BigInt(clean);
}

/** Encode a Web Mercator `{ x, y, z }` tile (`z` in `0..26`) into a 64-bit Quadbin index. */
export function tileToQuadbin(x: number, y: number, z: number): bigint {
  if (!Number.isInteger(z) || z < 0 || z > 26) {
    throw new HonuaValidationError(`Quadbin resolution z must be an integer in 0..26 (got ${z})`);
  }
  let q = 0n;
  for (let i = 0; i < z; i += 1) {
    if ((x >> i) & 1) q |= 1n << BigInt(2 * i);
    if ((y >> i) & 1) q |= 1n << BigInt(2 * i + 1);
  }
  const shift = BigInt(52 - 2 * z);
  const trailing = shift > 0n ? (1n << shift) - 1n : 0n;
  const header = (0x480n | BigInt(z)) << 52n;
  return header | (q << shift) | trailing;
}

/** Decode a 64-bit Quadbin cell (`bigint` or hex string) into its `{ x, y, z }` tile coordinates. */
export function quadbinToTile(cell: string | bigint): QuadbinTile {
  const index = parseQuadbinIndex(cell);
  const z = Number((index >> 52n) & 0x1fn);
  if (z > 26) {
    throw new HonuaValidationError(`Invalid Quadbin resolution z=${z}`);
  }
  const shift = BigInt(52 - 2 * z);
  const q = (index & 0x000fffffffffffffn) >> shift;
  let x = 0;
  let y = 0;
  for (let i = 0; i < z; i += 1) {
    if ((q >> BigInt(2 * i)) & 1n) x |= 1 << i;
    if ((q >> BigInt(2 * i + 1)) & 1n) y |= 1 << i;
  }
  return { x, y, z };
}

/** Decode a Quadbin cell (`bigint` or hex string) into a WGS84 `[west, south, east, north]` bounding box. */
export function quadbinToBBox(cell: string | bigint): readonly [number, number, number, number] {
  const { x, y, z } = quadbinToTile(cell);
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return [west, south, east, north];
}

function readDatumField(datum: unknown, field: string): unknown {
  if (!datum || typeof datum !== "object") return undefined;
  const rec = datum as Record<string, unknown>;
  if (Object.hasOwn(rec, field)) return rec[field];
  const props = rec.properties;
  if (props && typeof props === "object" && Object.hasOwn(props, field)) {
    return (props as Record<string, unknown>)[field];
  }
  return undefined;
}

/** A number, or null for a missing one. */
function readNumber(raw: unknown): number | null {
  const isMissing =
    raw === null || raw === undefined || typeof raw === "boolean" || (typeof raw === "string" && !raw.trim());
  const number = isMissing ? Number.NaN : Number(raw);
  return Number.isFinite(number) ? number : null;
}

const readNumericField = (datum: unknown, field: string): number | null => readNumber(readDatumField(datum, field));

function buildValueColorAccessor<T>(
  data: readonly T[],
  field: string,
  ramp: readonly RgbaColor[],
): (d: T) => RgbaColor {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const item of data) {
    const v = readNumericField(item, field);
    if (v === null) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = Number.isFinite(min) && Number.isFinite(max) && max > min ? max - min : 0;
  const lastIdx = Math.max(0, ramp.length - 1);
  return (d: T): RgbaColor => {
    if (ramp.length === 0) return DEFAULT_FALLBACK_RGBA;
    if (span === 0) return ramp[Math.floor(lastIdx / 2)];
    const value = readNumericField(d, field);
    if (value === null) return DEFAULT_FALLBACK_RGBA;
    const t = Math.max(0, Math.min(1, (value - min) / span));
    return ramp[Math.min(lastIdx, Math.round(t * lastIdx))];
  };
}

function buildLayer(
  type: DeckLayerType,
  props: Record<string, unknown>,
  options: SharedDeckLayerOptions,
): DeckLayerInput {
  const Ctor = options.LayerCtor ?? options.layers?.[type];
  if (Ctor) return Reflect.construct(Ctor, [props]) as object;
  return { __honuaDeckLayer: true, type, props };
}

/** Build a deck.gl `ArcLayer` descriptor or instance for 3D origin-destination flows. */
export function arcLayer<T = Record<string, unknown>>(options: ArcLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "ink-vermilion", undefined, options.alpha ?? 220);
  const { valueField, getSourcePosition, getTargetPosition } = options;
  const data = completeRows(
    options.data,
    options,
    (row) =>
      isPosition(getSourcePosition(row)) &&
      isPosition(getTargetPosition(row)) &&
      (!valueField || readNumericField(row, valueField) !== null),
  );
  const colorByValue = valueField ? buildValueColorAccessor(data, valueField, ramp) : null;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-arc-layer",
    data,
    getSourcePosition,
    getTargetPosition,
    getSourceColor: colorByValue ?? ramp[0] ?? DEFAULT_FALLBACK_RGBA,
    getTargetColor: colorByValue ?? ramp[ramp.length - 1] ?? DEFAULT_FALLBACK_RGBA,
    getWidth: typeof options.width === "function" ? options.width : () => options.width ?? 2,
    greatCircle: options.greatCircle ?? false,
    ...(options.tilt !== undefined ? { getTilt: options.tilt } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("ArcLayer", props, options);
}

/** Build a deck.gl `TripsLayer` descriptor or instance for GPU animated trajectories. */
export function tripsLayer<T = Record<string, unknown>>(options: TripsLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "cyan-glow", undefined, options.alpha ?? 235);
  const color = ramp[ramp.length - 1] ?? DEFAULT_FALLBACK_RGBA;
  const { getPath } = options;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-trips-layer",
    data: completeRows(options.data, options, (row) => getPath(row)?.length > 0),
    getPath,
    getTimestamps: options.getTimestamps,
    currentTime: options.currentTime,
    trailLength: options.trailLength ?? 180,
    fadeTrail: options.fadeTrail ?? true,
    getColor: color,
    getWidth: typeof options.width === "function" ? options.width : (options.width ?? 2),
    widthMinPixels: typeof options.width === "number" ? options.width : 2,
    pickable: options.pickable ?? false,
    ...options.props,
  };
  return buildLayer("TripsLayer", props, options);
}

const hasCellAndValue = (row: unknown, cell: unknown, valueField: string): boolean =>
  cell !== "" && cell !== null && cell !== undefined && readNumericField(row, valueField) !== null;

/** Build a deck.gl `H3HexagonLayer` descriptor or instance for H3 spatial index cells. */
export function h3Layer<T = Record<string, unknown>>(options: H3LayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "marine-phosphor", undefined, options.alpha ?? 215);
  const getHexagon =
    options.getHexagon ??
    ((d: T) => String(readDatumField(d, "h3") ?? readDatumField(d, "hexagon") ?? readDatumField(d, "index") ?? ""));
  const extruded = options.extruded ?? false;
  const data = completeRows(options.data, options, (row) => hasCellAndValue(row, getHexagon(row), options.valueField));
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-h3-layer",
    data,
    getHexagon,
    getFillColor: buildValueColorAccessor(data, options.valueField, ramp),
    filled: true,
    wireframe: false,
    extruded,
    elevationScale: options.elevationScale ?? 1,
    ...(extruded ? { getElevation: (d: T) => readNumericField(d, options.valueField) } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("H3HexagonLayer", props, options);
}

/** Build a deck.gl `QuadbinLayer` descriptor or instance for quadbin spatial index cells. */
export function quadbinLayer<T = Record<string, unknown>>(options: QuadbinLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "alpine-slate", undefined, options.alpha ?? 215);
  const getQuadbin =
    options.getQuadbin ?? ((d: T) => String(readDatumField(d, "quadbin") ?? readDatumField(d, "index") ?? ""));
  const extruded = options.extruded ?? false;
  const data = completeRows(options.data, options, (row) => hasCellAndValue(row, getQuadbin(row), options.valueField));
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-quadbin-layer",
    data,
    getQuadbin,
    getPolygon: (d: T) => {
      const [w, s, e, n] = quadbinToBBox(getQuadbin(d));
      return [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ];
    },
    getFillColor: buildValueColorAccessor(data, options.valueField, ramp),
    filled: true,
    extruded,
    elevationScale: options.elevationScale ?? 1,
    ...(extruded ? { getElevation: (d: T) => readNumericField(d, options.valueField) } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("QuadbinLayer", props, options);
}

function defaultGetPosition(datum: unknown): readonly number[] | null {
  if (!datum || typeof datum !== "object") return null;
  const rec = datum as Record<string, unknown>;
  if (Array.isArray(rec.position)) return rec.position as readonly number[];
  const geom = rec.geometry as { type?: string; coordinates?: unknown } | undefined;
  if (geom?.type === "Point" && Array.isArray(geom.coordinates)) return geom.coordinates as readonly number[];
  const [lng, lat] = [readNumber(rec.lng ?? rec.lon ?? rec.longitude), readNumber(rec.lat ?? rec.latitude)];
  return lng === null || lat === null ? null : [lng, lat];
}

/** Build a deck.gl `HexagonLayer` descriptor or instance for GPU point-cloud hexagon aggregation. */
export function hexbinLayer<T = Record<string, unknown>>(options: HexbinLayerOptions<T>): DeckLayerInput {
  const getPosition = options.getPosition ?? defaultGetPosition;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-hexbin-layer",
    data: completeRows(options.data, options, (row) => isPosition(getPosition(row))),
    getPosition,
    radius: options.radius ?? 500,
    colorRange: paletteToRgba(options.palette ?? "parchment-ochre", undefined, options.alpha ?? 220),
    extruded: options.extruded ?? true,
    elevationScale: options.elevationScale ?? 4,
    coverage: options.coverage ?? 0.88,
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("HexagonLayer", props, options);
}
