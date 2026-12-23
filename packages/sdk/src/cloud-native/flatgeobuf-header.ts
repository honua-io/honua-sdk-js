import type { BBox } from "geojson";
import { crsName } from "../crs.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import type { SourceField, SourceMetadata } from "../types.js";
import type { FlatGeobufHeader } from "./types.js";

const NUMBER_COLUMNS = new Set([0, 1, 3, 4, 5, 6, 7, 8, 9, 10]);
const OTHER_COLUMNS: Readonly<Record<number, SourceField["type"]>> = {
  2: "boolean",
  11: "string",
  12: "json",
  13: "date",
};
const fieldType = (type: number): SourceField["type"] =>
  NUMBER_COLUMNS.has(type) ? "number" : (OTHER_COLUMNS[type] ?? "unknown");

/** The identifier that closes the text of a coordinate system. */
const WKT_IDENTIFIER = /\b(?:ID|AUTHORITY)\["(\w+)",\s*"?(\w+)"?\](?:,\s*REMARK\["(?:[^"]|"")*"\])?\s*\]\s*$/;

/** The coordinate system that the file names, or null when it names none. */
export function headerCrs({ crs }: FlatGeobufHeader, sourceId: string): string | null {
  const code = crs?.code || crs?.code_string;
  if (code) return crsName(`${crs?.org || "EPSG"}:${code}`);
  if (!crs?.wkt) return null;
  const [, organization, identifier] = WKT_IDENTIFIER.exec(crs.wkt) ?? [];
  if (identifier) return crsName(`${organization}:${identifier}`);
  throw new HonuaCapabilityNotSupportedError("coordinate system without a code", "flatgeobuf", sourceId);
}

export const headerExtent = ({ envelope }: FlatGeobufHeader): BBox | undefined =>
  envelope?.length === 4 && Array.from(envelope).every(Number.isFinite) ? (Array.from(envelope) as BBox) : undefined;

export const headerFields = ({ columns }: FlatGeobufHeader): SourceField[] =>
  (columns ?? []).map(({ name, type }) => ({ name, type: fieldType(type) }));

export const headerMetadata = (
  header: FlatGeobufHeader,
  sourceId: string,
): Pick<SourceMetadata, "crs" | "bbox" | "featureCount" | "fields"> => ({
  crs: headerCrs(header, sourceId) ?? undefined,
  bbox: headerExtent(header),
  ...(header.featuresCount > 0 && { featureCount: header.featuresCount }),
  fields: headerFields(header),
});
