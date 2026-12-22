import type { Feature, Geometry, Position } from "geojson";
import type { QueryResult, SourceProtocol } from "./types.js";

export function makeQueryResult<P extends Record<string, unknown>>(
  meta: {
    readonly sourceId: string;
    readonly protocol: SourceProtocol;
    readonly start: number;
    readonly pushdown: string[];
  },
  applied: { readonly features: Feature<Geometry, P>[]; readonly truncated: boolean; readonly nextOffset?: number },
): QueryResult<P> {
  return {
    type: "FeatureCollection",
    features: applied.features,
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
  return Array.isArray(rings) ? { type: "Polygon", coordinates: rings as Position[][] } : null;
}

export function extractFeatures<P extends Record<string, unknown>>(payload: unknown): Feature<Geometry, P>[] {
  if (!isObj(payload)) return [];
  if (Array.isArray(payload.features)) {
    const oidField = isStr(payload.objectIdFieldName) ? payload.objectIdFieldName : undefined;
    return (payload.features as Record<string, unknown>[]).map((f) => {
      if (f?.type === "Feature") return f as unknown as Feature<Geometry, P>;
      const attrs = (f?.attributes ?? f?.properties ?? {}) as Record<string, unknown>;
      const fid = oidField
        ? (attrs[oidField] ?? Object.entries(attrs).find(([key]) => key.toLowerCase() === oidField.toLowerCase())?.[1])
        : (attrs.OBJECTID ?? attrs.objectid ?? attrs.FID ?? attrs.id);
      return {
        type: "Feature",
        ...(isId(fid) ? { id: fid } : {}),
        geometry: fromGsGeom(f?.geometry) as Geometry,
        properties: attrs as P,
      };
    });
  }
  if (Array.isArray(payload.value)) {
    return (payload.value as Record<string, unknown>[]).map((row, idx) => ({
      type: "Feature",
      id: (row.id ?? row.Id ?? idx) as string | number,
      geometry: (row.geometry ?? row.Geometry ?? null) as Geometry,
      properties: Object.fromEntries(Object.entries(row).filter(([k]) => !/^([Gg]eometry|@odata\.)/.test(k))) as P,
    }));
  }
  return [];
}
