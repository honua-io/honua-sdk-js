import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";

/** WGS 84 with longitude before latitude, the order of every coordinate the SDK returns. */
export const CRS84 = "OGC:CRS84";
const WGS84 = 4326;
const EPSG_SPELLINGS =
  /^(?:(?:urn:(?:x-)?ogc:def:crs:)?EPSG:(?:[\d.]*:)?|https?:\/\/www\.opengis\.net\/def\/crs\/EPSG\/[\d.]+\/)?(\d+)$/i;

/** The EPSG code in any usual spelling. CRS84 counts as 4326, because coordinates are x, y either way. */
export function epsgCode(crs: string | number): number | undefined {
  const text = String(crs)
    .trim()
    .replace(/^<(.*)>$/, "$1");
  if (/(?:^|[:/])CRS84$/i.test(text)) return WGS84;
  const code = EPSG_SPELLINGS.exec(text)?.[1];
  return code === undefined ? undefined : Number(code);
}

/** One name for every spelling of a coordinate system. A spelling that is not known stays as it is. */
export function crsName(crs: string | number): string {
  const code = epsgCode(crs);
  if (code === undefined) return String(crs);
  return code === WGS84 ? CRS84 : `EPSG:${code}`;
}

/** The EPSG code that a query asks for. */
export function requestedEpsg({ crs }: { readonly crs?: string | number }): number {
  const code = crs === undefined ? WGS84 : epsgCode(crs);
  if (!code) throw new HonuaValidationError(`Expected an EPSG coordinate system, not "${crs}"`);
  return code;
}

/** Name the system the server used. Coordinates in another one than the query asked for are never passed on. */
export function resultCrs(
  query: { readonly crs?: string | number },
  { protocol, id }: { readonly protocol: string; readonly id: string },
  named: string | undefined,
): string {
  const wanted = crsName(requestedEpsg(query));
  if (named && query.crs !== undefined && named !== wanted)
    throw new HonuaCapabilityNotSupportedError(`crs ${wanted}`, protocol, id);
  return named ?? wanted;
}

/** Refuse a query for another system than the one of the rows, which a file can leave undefined. */
export function requireRowsCrs(
  query: { readonly crs?: string | number },
  source: { readonly protocol: string; readonly id: string },
  named: string | null | undefined,
): void {
  if (query.crs !== undefined) resultCrs(query, source, named ? crsName(named) : "undefined");
}

type Payload = Readonly<Record<string, unknown>>;
const memberOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Payload)[key] : undefined;

/** The coordinate system that a GeoJSON or GeoServices object names for its coordinates. */
export function declaredCrs(value: unknown): string | undefined {
  const reference = memberOf(value, "spatialReference");
  const crs = memberOf(value, "crs");
  const declared =
    memberOf(reference, "latestWkid") || memberOf(reference, "wkid") || memberOf(memberOf(crs, "properties"), "name");
  const named = declared ?? crs;
  return typeof named === "string" || typeof named === "number" ? crsName(named) : undefined;
}
