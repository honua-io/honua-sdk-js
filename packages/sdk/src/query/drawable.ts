import type { BBox, Feature, Geometry } from "geojson";
import { epsgCode } from "../crs.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeFeaturesBBox } from "../filter.js";
import type { HonuaSource } from "../types.js";
import type { CollectedFeatures } from "./collect.js";
import { fitsDegrees, isLonLat } from "./degrees.js";

type Rows = Pick<CollectedFeatures<Record<string, unknown>>, "crs"> & {
  readonly features: readonly Feature<Geometry | null, Record<string, unknown>>[];
};

type DescribedSource = Pick<HonuaSource<any>, "id" | "protocol" | "inspect" | "query">;

/** Where the rows of a source are, also when the area that was read has none of them. */
async function areaOf(source: DescribedSource, { features }: Rows, signal?: AbortSignal): Promise<BBox | null> {
  const described = await source.inspect({ signal, stream: false }).catch(() => null);
  if (described?.bbox) return described.bbox;
  const known = features.length ? features : (await source.query({ limit: 1 }, { signal })).features;
  return computeFeaturesBBox(known);
}

/**
 * Refuse rows that a map would draw at a wrong place, because their coordinates are not in degrees. Rows in a system
 * without a code are judged by the area of their source.
 */
export async function requireDrawable(source: DescribedSource, rows: Rows, signal?: AbortSignal): Promise<void> {
  const { crs, features } = rows;
  const hasOnlyRowsWithoutShapes = features.length > 0 && !features.some(({ geometry }) => geometry);
  if ((crs && isLonLat(crs)) || hasOnlyRowsWithoutShapes) return;
  if (!crs || !epsgCode(crs)) {
    const area = await areaOf(source, rows, signal);
    if (!area || fitsDegrees(area)) return;
  }
  throw new HonuaCapabilityNotSupportedError(`drawing ${crs ?? "undefined"} coordinates`, source.protocol, source.id);
}
