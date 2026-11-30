/**
 * Coordinate conversion with explicit systems and precision that refuses, in
 * words, whatever it cannot do exactly as asked: a missing or unknown system,
 * a missing precision, unreadable or out-of-range input, and any path that
 * would need a transform or datum shift nobody registered.
 *
 * @module
 */

import {
  type HonuaCoordinateTextFormat,
  coordinateAxisNames,
  formatCoordinateText,
  parseCoordinateText,
} from "./coordinate-text.js";
import {
  HONUA_BUILT_IN_COORDINATE_SYSTEMS,
  HONUA_BUILT_IN_COORDINATE_TRANSFORMS,
  type HonuaCoordinatePosition,
  type HonuaCoordinateReferenceSystem,
  type HonuaCoordinateTransform,
  normalizeCoordinateSystemId,
} from "./reference-systems.js";

export type HonuaCoordinateRefusalCode =
  | "crs-required"
  | "crs-unknown"
  | "precision-required"
  | "precision-out-of-range"
  | "invalid-coordinate"
  | "out-of-range"
  | "transform-unavailable"
  | "datum-shift-unavailable";

export interface HonuaCoordinateRefusal {
  readonly status: "refused";
  readonly code: HonuaCoordinateRefusalCode;
  readonly message: string;
}

export interface HonuaCoordinateConversion {
  readonly status: "converted";
  readonly source: { readonly system: HonuaCoordinateReferenceSystem; readonly position: HonuaCoordinatePosition };
  /** The computed position, before rounding. */
  readonly target: { readonly system: HonuaCoordinateReferenceSystem; readonly position: HonuaCoordinatePosition };
  /** The target position rounded to the requested precision, in the target's axis order. */
  readonly text: string;
  readonly axes: readonly [string, string];
  readonly steps: readonly string[];
  /** Positional error the transforms add, in metres; `0` for exact conversions. */
  readonly accuracyMeters: number;
  /** Largest offset rounding introduces, in metres (projected metres for a projected target). */
  readonly roundingMeters: number;
  readonly datumShift?: { readonly from: string; readonly to: string };
  /** What was done, one sentence each: axis order, method, accuracy, datum and rounding. */
  readonly notes: readonly string[];
}

export type HonuaCoordinateConversionResult = HonuaCoordinateConversion | HonuaCoordinateRefusal;

export interface HonuaCoordinateConversionRequest {
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  /** Decimal places of the output: of degrees or metres, or of seconds for `dms`. */
  readonly precision?: number;
  readonly format?: HonuaCoordinateTextFormat;
  /** Text in the source system's axis order, or a position in `x`/`y` terms. */
  readonly input: string | HonuaCoordinatePosition;
}

export interface HonuaCoordinateSystems {
  readonly systems: readonly HonuaCoordinateReferenceSystem[];
  resolve(id: string): HonuaCoordinateReferenceSystem | undefined;
  convert(request: HonuaCoordinateConversionRequest): HonuaCoordinateConversionResult;
}

export interface CreateHonuaCoordinateSystemsOptions {
  /** Systems beyond the built-in `CRS:84`, `EPSG:4326` and `EPSG:3857`. */
  readonly systems?: readonly HonuaCoordinateReferenceSystem[];
  /** Transforms beyond the built-in exact ones; a datum change needs `datumShift: true`. */
  readonly transforms?: readonly HonuaCoordinateTransform[];
}

const MAX_DECIMAL_PRECISION = 12;
const MAX_DMS_PRECISION = 6;
/** Upper bound of one degree of latitude on the ground (at the poles), in metres. */
const METERS_PER_DEGREE_BOUND = 111_700;
const SECONDS_PER_DEGREE = 3600;

interface Edge {
  readonly to: string;
  readonly method: string;
  readonly accuracyMeters: number;
  readonly datumShift: boolean;
  readonly step: (position: HonuaCoordinatePosition) => HonuaCoordinatePosition;
}

function refuse(code: HonuaCoordinateRefusalCode, message: string): HonuaCoordinateRefusal {
  return { status: "refused", code, message };
}

function edgesFrom(transforms: readonly HonuaCoordinateTransform[]): Map<string, Edge[]> {
  const graph = new Map<string, Edge[]>();
  const add = (from: string, edge: Edge): void => {
    graph.set(from, [...(graph.get(from) ?? []), edge]);
  };
  for (const transform of transforms) {
    const from = normalizeCoordinateSystemId(transform.from);
    const to = normalizeCoordinateSystemId(transform.to);
    const shared = {
      method: transform.method,
      accuracyMeters: transform.accuracyMeters,
      datumShift: transform.datumShift === true,
    };
    add(from, { ...shared, to, step: (position) => transform.forward(position) });
    const inverse = transform.inverse;
    if (inverse) add(to, { ...shared, to: from, step: (position) => inverse.call(transform, position) });
  }
  return graph;
}

/** Shortest chain of steps from `from` to `to`, using only edges `usable` admits. */
function findPath(
  graph: Map<string, Edge[]>,
  { from, to }: { readonly from: string; readonly to: string },
  usable: (edge: Edge, at: string) => boolean,
) {
  const previous = new Map<string, { at: string; edge: Edge }>();
  const queue = [from];
  const seen = new Set([from]);
  const visitFrom = (at: string): void => {
    for (const edge of graph.get(at) ?? []) {
      if (seen.has(edge.to) || !usable(edge, at)) continue;
      seen.add(edge.to);
      previous.set(edge.to, { at, edge });
      queue.push(edge.to);
    }
  };
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index] ?? "";
    if (at === to) break;
    visitFrom(at);
  }
  if (!seen.has(to)) return undefined;
  const path: Edge[] = [];
  for (let node = to; node !== from; ) {
    const link = previous.get(node);
    if (!link) return undefined;
    path.unshift(link.edge);
    node = link.at;
  }
  return path;
}

function checkPrecision(request: HonuaCoordinateConversionRequest): HonuaCoordinateRefusal | undefined {
  const { precision } = request;
  if (precision === undefined) {
    return refuse("precision-required", "Choose how many decimal places to show; nothing is rounded implicitly.");
  }
  const max = request.format === "dms" ? MAX_DMS_PRECISION : MAX_DECIMAL_PRECISION;
  if (!Number.isInteger(precision) || precision < 0 || precision > max) {
    return refuse("precision-out-of-range", `Precision must be a whole number from 0 to ${max}, not ${precision}.`);
  }
  return undefined;
}

function readInput(
  input: string | HonuaCoordinatePosition,
  system: HonuaCoordinateReferenceSystem,
): HonuaCoordinatePosition | HonuaCoordinateRefusal {
  let position: HonuaCoordinatePosition;
  try {
    position = typeof input === "string" ? parseCoordinateText(input, system) : input;
  } catch (error) {
    return refuse("invalid-coordinate", error instanceof Error ? error.message : String(error));
  }
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return refuse("invalid-coordinate", "Both coordinates must be finite numbers.");
  }
  const { bounds } = system;
  if (position.x < bounds.minX || position.x > bounds.maxX || position.y < bounds.minY || position.y > bounds.maxY) {
    const [first, second] = coordinateAxisNames(system);
    return refuse(
      "out-of-range",
      `${first} and ${second} must lie within ${system.label} (${system.id}): x ${bounds.minX} to ${bounds.maxX}, y ${bounds.minY} to ${bounds.maxY}. Values are never wrapped.`,
    );
  }
  return position;
}

function roundingMeters(
  target: HonuaCoordinateReferenceSystem,
  precision: number,
  format: HonuaCoordinateTextFormat,
): number {
  const halfUnit = 0.5 * 10 ** -precision;
  if (target.kind === "projected") return halfUnit;
  return halfUnit * (format === "dms" ? METERS_PER_DEGREE_BOUND / SECONDS_PER_DEGREE : METERS_PER_DEGREE_BOUND);
}

function describeMeters(meters: number): string {
  return `${Number(meters.toPrecision(2))} m`;
}

interface Converted {
  readonly source: HonuaCoordinateReferenceSystem;
  readonly target: HonuaCoordinateReferenceSystem;
  readonly path: readonly Edge[];
}

function notesFor({ source, target, path }: Converted, rounding: number, precision: number): string[] {
  const axes = coordinateAxisNames(target);
  const accuracy = path.reduce((sum, edge) => sum + edge.accuracyMeters, 0);
  const unit = target.kind === "projected" ? "projected metres" : "on the ground";
  return [
    `Written as ${axes[0]}, ${axes[1]}, the axis order of ${target.id}.`,
    path.length === 0
      ? `${source.id} and ${target.id} are the same system; no transform was applied.`
      : `Converted by ${path.map((edge) => edge.method).join(", then ")}.`,
    accuracy === 0
      ? "Exact conversion: the transform adds no positional error."
      : `The transform is accurate to about ${describeMeters(accuracy)}.`,
    ...(path.some((edge) => edge.datumShift) ? [`Datum shifted from ${source.datum} to ${target.datum}.`] : []),
    `Rounded to ${precision} decimal places: within ${describeMeters(rounding)} ${unit} of the computed position.`,
  ];
}

function runPath(
  path: readonly Edge[],
  start: HonuaCoordinatePosition,
): HonuaCoordinatePosition | HonuaCoordinateRefusal {
  try {
    return path.reduce((position, edge) => edge.step(position), start);
  } catch (error) {
    return refuse("out-of-range", error instanceof Error ? error.message : String(error));
  }
}

function isRefusal(value: unknown): value is HonuaCoordinateRefusal {
  return typeof value === "object" && value !== null && (value as { status?: unknown }).status === "refused";
}

interface SystemCatalog {
  readonly graph: Map<string, Edge[]>;
  resolve(id: string): HonuaCoordinateReferenceSystem | undefined;
}

function route(
  catalog: SystemCatalog,
  source: HonuaCoordinateReferenceSystem,
  target: HonuaCoordinateReferenceSystem,
): readonly Edge[] | HonuaCoordinateRefusal {
  const from = normalizeCoordinateSystemId(source.id);
  const to = normalizeCoordinateSystemId(target.id);
  const datumOf = (id: string) => catalog.resolve(id)?.datum;
  const keepsDatum = (edge: Edge, at: string) => edge.datumShift || datumOf(at) === datumOf(edge.to);
  const path = findPath(catalog.graph, { from, to }, keepsDatum);
  if (path) return path;
  if (findPath(catalog.graph, { from, to }, () => true)) {
    return refuse(
      "datum-shift-unavailable",
      `No datum transformation from ${source.datum} to ${target.datum} is registered, so ${source.id} cannot be converted to ${target.id} without silently ignoring the datum shift.`,
    );
  }
  return refuse("transform-unavailable", `No transform from ${source.id} to ${target.id} is registered.`);
}

function requireSystem(
  catalog: SystemCatalog,
  role: "source" | "target",
  id: string | undefined,
): HonuaCoordinateReferenceSystem | HonuaCoordinateRefusal {
  if (!id?.trim()) return refuse("crs-required", `Name the ${role} coordinate system; it is never assumed.`);
  return (
    catalog.resolve(id) ??
    refuse("crs-unknown", `The ${role} coordinate system "${id}" is not registered for conversion.`)
  );
}

function convertWith(
  catalog: SystemCatalog,
  request: HonuaCoordinateConversionRequest,
): HonuaCoordinateConversionResult {
  const source = requireSystem(catalog, "source", request.sourceCrs);
  if (isRefusal(source)) return source;
  const target = requireSystem(catalog, "target", request.targetCrs);
  if (isRefusal(target)) return target;
  const precisionRefusal = checkPrecision(request);
  if (precisionRefusal) return precisionRefusal;
  const start = readInput(request.input, source);
  if (isRefusal(start)) return start;
  const path = route(catalog, source, target);
  if (isRefusal(path)) return path;
  const end = runPath(path, start);
  if (isRefusal(end)) return end;
  return converted({ source, target, path }, { start, end }, request);
}

/** Build the set of systems and transforms a conversion may use. */
export function createHonuaCoordinateSystems(
  options: CreateHonuaCoordinateSystemsOptions = {},
): HonuaCoordinateSystems {
  const systems = [...HONUA_BUILT_IN_COORDINATE_SYSTEMS, ...(options.systems ?? [])];
  const byId = new Map<string, HonuaCoordinateReferenceSystem>();
  for (const system of systems) {
    for (const id of [system.id, ...(system.aliases ?? [])]) byId.set(normalizeCoordinateSystemId(id), system);
  }
  const catalog: SystemCatalog = {
    graph: edgesFrom([...HONUA_BUILT_IN_COORDINATE_TRANSFORMS, ...(options.transforms ?? [])]),
    resolve: (id) => byId.get(normalizeCoordinateSystemId(id)),
  };
  return {
    systems: Object.freeze(systems),
    resolve: catalog.resolve,
    convert: (request) => convertWith(catalog, request),
  };
}

function converted(
  route: Converted,
  { start, end }: { readonly start: HonuaCoordinatePosition; readonly end: HonuaCoordinatePosition },
  request: HonuaCoordinateConversionRequest,
): HonuaCoordinateConversion {
  const precision = request.precision ?? 0;
  const format = request.format ?? "decimal";
  const rounding = roundingMeters(route.target, precision, format);
  const shifted = route.path.some((edge) => edge.datumShift);
  return {
    status: "converted",
    source: { system: route.source, position: start },
    target: { system: route.target, position: end },
    text: formatCoordinateText(end, route.target, { precision, format }),
    axes: coordinateAxisNames(route.target),
    steps: route.path.map((edge) => edge.method),
    accuracyMeters: route.path.reduce((sum, edge) => sum + edge.accuracyMeters, 0),
    roundingMeters: rounding,
    ...(shifted ? { datumShift: { from: route.source.datum, to: route.target.datum } } : {}),
    notes: notesFor(route, rounding, precision),
  };
}

const BUILT_IN = createHonuaCoordinateSystems();

/** Convert with the built-in systems, or with `systems` from {@link createHonuaCoordinateSystems}. */
export function convertCoordinate(
  request: HonuaCoordinateConversionRequest,
  systems: HonuaCoordinateSystems = BUILT_IN,
): HonuaCoordinateConversionResult {
  return systems.convert(request);
}
