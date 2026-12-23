import { crsName } from "./crs.js";
import { decimalValue, joinParts } from "./decimal-value.js";
import { extractCrsString, parseGeoMetadataDoc } from "./geoparquet-meta.js";

/** One entry of a Parquet schema, which is listed depth first: the root, then each column followed by its parts. */
export interface SchemaElement {
  readonly name?: string;
  readonly type?: string;
  readonly converted_type?: string;
  readonly logical_type?: { readonly type?: string; readonly crs?: string; readonly scale?: number };
  readonly scale?: number;
  readonly num_children?: number;
  readonly repetition_type?: string;
}

export interface KeyValue {
  readonly key: string;
  readonly value?: string;
}

const isDecimal = ({ converted_type, logical_type }: SchemaElement): boolean =>
  converted_type === "DECIMAL" || logical_type?.type === "DECIMAL";

export const elementType = (element: SchemaElement): string =>
  isDecimal(element) ? "DECIMAL" : (element.logical_type?.type ?? element.type ?? "UNKNOWN");

export function topLevelColumns(schema: readonly SchemaElement[]): SchemaElement[] {
  const columns: SchemaElement[] = [];
  const endOf = (index: number): number => {
    let end = index + 1;
    for (let child = 0; child < (schema[index]?.num_children ?? 0); child++) end = endOf(end);
    return end;
  };
  for (let index = schema[0]?.num_children ? 1 : 0; index < schema.length; index = endOf(index))
    columns.push(schema[index]);
  return columns;
}

/**
 * The coordinate system in the type of a geometry column: a code, a name, a definition, or the key of the file's
 * metadata that holds a definition.
 */
export function columnCrs(
  { logical_type }: SchemaElement,
  metadata: readonly KeyValue[] | undefined,
): string | null | undefined {
  const crs = logical_type?.crs;
  if (!crs) return undefined;
  const [, form, reference] = /^(srid|projjson):(.*)$/s.exec(crs) ?? [];
  if (form === "srid") return Number(reference) ? crsName(reference) : null;
  const definition = form ? metadata?.find(({ key }) => key === reference)?.value : crs;
  if (!definition) return crs;
  return definition.trimStart().startsWith("{") ? extractCrsString(parseGeoMetadataDoc(definition)) : definition;
}

/** Reads the cells of a column from what is stored, because the library rounds a decimal with many digits. */
export type CellReader = (cell: unknown) => unknown;

const decimalReader =
  (scale: number): CellReader =>
  (cell) => {
    if (cell instanceof Uint8Array) return decimalValue(joinParts(cell, 8), scale);
    return typeof cell === "number" || typeof cell === "bigint" ? decimalValue(BigInt(cell), scale) : cell;
  };

/** The library reads lists of decimals itself, and bytes of a varying length, which it gives as text otherwise. */
const holdsStoredDecimals = (element: SchemaElement): boolean =>
  isDecimal(element) &&
  !element.num_children &&
  element.repetition_type !== "REPEATED" &&
  element.type !== "BYTE_ARRAY";

/** The schema with which the library returns decimals as they are stored, and what reads them by column. */
export function storedDecimals(schema: readonly SchemaElement[]) {
  const columns = new Set(topLevelColumns(schema).filter(holdsStoredDecimals));
  const readers = new Map<string, CellReader>();
  for (const { name, scale, logical_type } of columns)
    if (name) readers.set(name, decimalReader(scale ?? logical_type?.scale ?? 0));
  const stored = schema.map((element) =>
    columns.has(element) ? { ...element, converted_type: undefined, logical_type: undefined } : element,
  );
  return { schema: stored, readers };
}
