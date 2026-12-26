import type { Feature, Geometry, Position } from "geojson";
import { instantText } from "./cell-value.js";
import { CRS84, crsName } from "./crs.js";
import { pointInRing } from "./filter.js";
import type { QueryResult, SourceProtocol } from "./types.js";

export function makeQueryResult<P extends Record<string, unknown>>(
  meta: {
    readonly sourceId: string;
    readonly protocol: SourceProtocol;
    readonly start: number;
    readonly pushdown: string[];
    /** Defaults to longitude and latitude. */
    readonly crs?: string | null;
  },
  applied: {
    readonly features: Feature<Geometry | null, P>[];
    readonly truncated: boolean;
    readonly nextOffset?: number;
  },
): QueryResult<P> {
  return {
    type: "FeatureCollection",
    features: applied.features,
    crs: meta.crs === null ? null : crsName(meta.crs ?? CRS84),
    truncated: applied.truncated,
    ...(applied.nextOffset !== undefined ? { nextOffset: applied.nextOffset } : {}),
    receipt: {
      sourceId: meta.sourceId,
      protocol: meta.protocol,
      durationMs: Math.round(performance.now() - meta.start),
      featureCount: applied.features.length,
      truncated: applied.truncated,
      pushdown: meta.pushdown,
      timestamp: new Date().toISOString(),
    },
  };
}

const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object");
const isId = (v: unknown): v is string | number => isStr(v) || typeof v === "number";

/** Twice the area of a ring; negative when it runs clockwise, as the outer rings of GeoServices do. */
const signedArea = (ring: readonly Position[]): number =>
  ring.reduce((area, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return area + x * nextY - nextX * y;
  }, 0);

function fromRings(rings: Position[][]): Geometry {
  const nonEmpty = rings.filter((ring) => ring.length > 0);
  const outer = nonEmpty.filter((ring) => signedArea(ring) < 0);
  if (outer.length < 2) return { type: "Polygon", coordinates: nonEmpty };
  const bySize = [...outer].sort((a, b) => signedArea(b) - signedArea(a));
  const parts = new Map(outer.map((ring) => [ring, [ring]]));
  for (const hole of nonEmpty.filter((ring) => !parts.has(ring))) {
    const shell = bySize.find((ring) => pointInRing(hole[0], ring)) ?? outer[0];
    parts.get(shell)?.push(hole);
  }
  return { type: "MultiPolygon", coordinates: [...parts.values()] };
}

function fromGsGeom(raw: unknown): Geometry | null {
  if (!isObj(raw)) return null;
  if (isStr(raw.type)) return raw as unknown as Geometry;
  if (typeof raw.x === "number" && typeof raw.y === "number") {
    return { type: "Point", coordinates: typeof raw.z === "number" ? [raw.x, raw.y, raw.z] : [raw.x, raw.y] };
  }
  const { points, paths, rings } = raw;
  if (Array.isArray(points)) return { type: "MultiPoint", coordinates: points as Position[] };
  if (Array.isArray(paths)) {
    return paths.length === 1
      ? { type: "LineString", coordinates: paths[0] as Position[] }
      : { type: "MultiLineString", coordinates: paths as Position[][] };
  }
  return Array.isArray(rings) ? fromRings(rings as Position[][]) : null;
}

/** Write dates as GeoJSON replies do. */
function withIsoDates(attributes: Record<string, unknown>, dateFields: readonly string[]): Record<string, unknown> {
  const dates = dateFields.flatMap((name) => {
    const value = attributes[name];
    return typeof value === "number" ? [[name, instantText(value)]] : [];
  });
  return dates.length ? { ...attributes, ...Object.fromEntries(dates) } : attributes;
}

export function dateFieldsOf(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  return fields.flatMap((field) =>
    String(field?.type).endsWith("FieldTypeDate") && isStr(field.name) ? [field.name] : [],
  );
}

export function extractFeatures<P extends Record<string, unknown>>(payload: unknown): Feature<Geometry | null, P>[] {
  if (!isObj(payload)) return [];
  if (Array.isArray(payload.features)) {
    const oidField = isStr(payload.objectIdFieldName) ? payload.objectIdFieldName : undefined;
    const dateFields = dateFieldsOf(payload.fields);
    return (payload.features as Record<string, unknown>[]).map((f) => {
      if (f?.type === "Feature") return f as unknown as Feature<Geometry | null, P>;
      const attrs = (f?.attributes ?? f?.properties ?? {}) as Record<string, unknown>;
      const fid = oidField
        ? (attrs[oidField] ?? Object.entries(attrs).find(([key]) => key.toLowerCase() === oidField.toLowerCase())?.[1])
        : (attrs.OBJECTID ?? attrs.objectid ?? attrs.FID ?? attrs.id);
      return {
        type: "Feature",
        ...(isId(fid) ? { id: fid } : {}),
        geometry: fromGsGeom(f?.geometry),
        properties: withIsoDates(attrs, dateFields) as P,
      };
    });
  }
  return [];
}
