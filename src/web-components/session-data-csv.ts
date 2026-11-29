/** CSV with a header row and latitude/longitude columns, read into point features. */

import {
  type HonuaSessionFeature,
  type HonuaSessionFeatureCollection,
  invalidContent,
  tooManyFeatures,
} from "./session-data-types.js";
import { isWgs84Position } from "./wgs84.js";

const LATITUDE_COLUMNS = ["latitude", "lat", "y"];
const LONGITUDE_COLUMNS = ["longitude", "lon", "lng", "long", "x"];

/** Parse CSV with a header row and latitude/longitude columns into point features. */
export function parseCsvFeatures(
  name: string,
  text: string,
  maxFeatures: number,
): { readonly data: HonuaSessionFeatureCollection; readonly skippedRows: number } {
  const [header, ...rows] = parseCsvRows(name, text).filter((row) => row.some((cell) => cell.trim() !== ""));
  const columns = (header ?? []).map((cell) => cell.trim());
  const latitudeIndex = columnIndex(columns, LATITUDE_COLUMNS);
  const longitudeIndex = columnIndex(columns, LONGITUDE_COLUMNS);
  if (latitudeIndex < 0 || longitudeIndex < 0) {
    throw invalidContent(`"${name}" needs latitude and longitude columns (for example "lat" and "lon").`);
  }
  if (rows.length > maxFeatures) throw tooManyFeatures(name, maxFeatures, "rows");
  const features = rows
    .map((row) => csvPointFeature(columns, row, { latitudeIndex, longitudeIndex }))
    .filter((feature): feature is HonuaSessionFeature => feature !== undefined);
  if (features.length === 0) {
    throw invalidContent(`"${name}" has no rows with valid coordinates.`);
  }
  return { data: { type: "FeatureCollection", features }, skippedRows: rows.length - features.length };
}

function csvPointFeature(
  columns: readonly string[],
  row: readonly string[],
  { latitudeIndex, longitudeIndex }: { readonly latitudeIndex: number; readonly longitudeIndex: number },
): HonuaSessionFeature | undefined {
  const coordinates = [csvCoordinate(row[longitudeIndex]), csvCoordinate(row[latitudeIndex])];
  if (!isWgs84Position(coordinates)) return undefined;
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates },
    properties: Object.fromEntries(columns.map((column, index) => [column, csvValue(row[index])])),
  };
}

function columnIndex(columns: readonly string[], candidates: readonly string[]): number {
  const lower = columns.map((column) => column.toLowerCase());
  for (const candidate of candidates) {
    const index = lower.indexOf(candidate);
    if (index >= 0) return index;
  }
  return -1;
}

function csvCoordinate(cell: string | undefined): number {
  return cell === undefined || cell.trim() === "" ? Number.NaN : Number(cell);
}

function csvValue(cell: string | undefined): string | number | null {
  if (cell === undefined || cell === "") return null;
  const number = Number(cell);
  return cell.trim() !== "" && Number.isFinite(number) ? number : cell;
}

/** One RFC 4180 field (quoted fields may hold commas, doubled quotes and line breaks) and the separator after it. */
const CSV_FIELD = /("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r\n|\n|\r|$)/y;

/** Split RFC 4180 text into rows; a stray quote inside an unquoted field is refused rather than skipped. */
function parseCsvRows(name: string, source: string): string[][] {
  const text = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const rows: string[][] = [];
  let row: string[] = [];
  let index = 0;
  while (index < text.length || row.length > 0) {
    CSV_FIELD.lastIndex = index;
    const match = CSV_FIELD.exec(text);
    if (!match) throw invalidContent(`"${name}" has a malformed quoted field near character ${index + 1}.`);
    const [whole, field = "", separator = ""] = match;
    row.push(field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field);
    index += whole.length;
    if (separator === ",") continue;
    rows.push(row);
    row = [];
    if (separator === "") break;
  }
  return rows;
}
