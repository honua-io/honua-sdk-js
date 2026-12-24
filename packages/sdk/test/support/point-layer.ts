import { createHonua } from "@honua/sdk";

type Attributes = Readonly<Record<string, string | number | boolean | null>>;
interface Row {
  readonly attributes: Attributes;
  readonly geometry: { readonly x: number; readonly y: number };
}
interface Statistic {
  readonly statisticType: "count" | "sum" | "avg" | "min" | "max";
  readonly onStatisticField: string;
  readonly outStatisticFieldName: string;
}

const PAGE_ROWS = 1_000;
const COLUMNS = 300;
const NAMES = ["Harbor", "Mill", "Orchard"];

/** Rows without a condition, some with an empty text, and one condition with the name that the widgets give them. */
const CONDITIONS = ["good", null, "", "Unknown", "good"];

/** The only row with a remark, after the first rows that anyone reads. */
const REMARKED_ROW = 200;

const rowAt = (index: number): Row => ({
  attributes: {
    OBJECTID: index + 1,
    name: `${NAMES[index % NAMES.length]} ${index + 1}`,
    zone: `zone-${(index % 4) + 1}`,
    rank: (index % 7) + 1,
    amount: index % 100,
    surveyed: index % 3 === 0,
    condition: CONDITIONS[index % CONDITIONS.length],
    observed: Date.UTC(2026, 0, 1 + (index % 30)),
    remark: index === REMARKED_ROW ? "Repaired" : null,
    opened: `2026-02-${String((index % 28) + 1).padStart(2, "0")}`,
  },
  geometry: { x: -150 + (index % COLUMNS), y: -40 + Math.floor(index / COLUMNS) * 0.4 },
});

const LITERAL = `(?:'[^']*'|-?[\\d.]+|TRUE|FALSE|NULL)`;
const COMPARISON = new RegExp(
  `"?(\\w+)"? (=|<=|>=|<|>|LIKE|IS NOT|IS|IN) (\\((?:${LITERAL}(?:, ?)?)+\\)|${LITERAL})`,
  "g",
);
const RANGE = new RegExp(`("?\\w+"?) BETWEEN (${LITERAL}) AND (${LITERAL})`, "g");
const FOLDED_LIKE = /LOWER\("(\w+)"\) LIKE LOWER\('%((?:[^']|'')*)%'\)/g;
const FOLDED_POSITION = /POSITION\(LOWER\('((?:[^']|'')*)'\) IN LOWER\("(\w+)"\)\) > 0/g;
const DAY = /^\d{4}-\d\d-\d\d$/;
/** What a database answers when a text function or a comparison gets a column of another type. */
const REFUSED = { error: { code: 500, message: "Internal Server Error", details: ["Query execution failed"] } };
class RefusedByDatabase extends Error {}
const WORDS: Readonly<Record<string, boolean | null>> = { TRUE: true, FALSE: false, NULL: null };
function readLiteral(text: string) {
  if (text in WORDS) return WORDS[text];
  return text.startsWith("'") ? text.slice(1, -1) : Number(text);
}

function requireText(field: string, value: unknown): string {
  if (value !== null && (typeof value !== "string" || DAY.test(value))) throw new RefusedByDatabase(field);
  return value ?? "";
}

function compare(value: string | number, operator: string, wanted: string | number): boolean {
  if (DAY.test(String(value)) && !DAY.test(String(wanted))) throw new RefusedByDatabase(String(wanted));
  const bound = typeof value === "number" && typeof wanted === "string" ? Date.parse(wanted) : wanted;
  switch (operator) {
    case "<":
      return value < bound;
    case ">":
      return value > bound;
    case "<=":
      return value <= bound;
    default:
      return value >= bound;
  }
}

/** The `AND` and `OR` combinations of comparisons that these tests send. */
function matches(where: string, attributes: Attributes): boolean {
  if (where === "1=1") return true;
  const contains = (field: string, text: string) =>
    String(requireText(field, attributes[field]).toLowerCase().includes(text.replaceAll("''", "'").toLowerCase()));
  const outcome = where
    .replace(FOLDED_LIKE, (_match, field, text) => contains(field, text))
    .replace(FOLDED_POSITION, (_match, text, field) => contains(field, text))
    .replace(RANGE, "($1 >= $2 AND $1 <= $3)")
    .replace(COMPARISON, (_match, ...comparison: string[]) => {
      const [field, operator, literal] = comparison;
      const value = attributes[field] as string;
      if (operator === "IN") {
        return String((literal.match(new RegExp(LITERAL, "g")) ?? []).some((one) => value === readLiteral(one)));
      }
      const wanted = readLiteral(literal) as string;
      if (operator === "IS NOT") return String(value !== wanted);
      if (operator === "LIKE") return String(requireText(field, value).includes(String(wanted).replaceAll("%", "")));
      if (operator === "=" || operator === "IS") return String(value === wanted);
      return String(compare(value, operator, wanted));
    });
  let reduced = outcome;
  for (let previous = ""; previous !== reduced; ) {
    previous = reduced;
    reduced = reduced
      .replace(/\((true|false)\)/g, "$1")
      .replace(/(true|false) AND (true|false)/g, (_match, left, right) => String(left === "true" && right === "true"))
      .replace(/(true|false) OR (true|false)/g, (_match, left, right) => String(left === "true" || right === "true"));
  }
  if (!/^(?:true|false)$/.test(reduced)) throw new Error(`The test layer cannot read the filter ${where}`);
  return reduced === "true";
}

function summarize(rows: readonly Row[], { statisticType, onStatisticField }: Statistic): string | number | null {
  if (statisticType === "count" && onStatisticField === "*") return rows.length;
  const filled = rows.map(({ attributes }) => attributes[onStatisticField]).filter((value) => value !== null);
  if (statisticType === "count") return filled.length;
  if (!filled.length) return null;
  if (DAY.test(String(filled[0])))
    return filled
      .map(String)
      .sort()
      .at(statisticType === "min" ? 0 : -1)!;
  const values = filled.map(Number);
  const sum = values.reduce((total, value) => total + value, 0);
  if (statisticType === "sum") return sum;
  if (statisticType === "avg") return sum / values.length;
  return values.reduce((left, right) => Math[statisticType === "min" ? "min" : "max"](left, right));
}

export interface PointLayer {
  readonly rows: readonly Row[];
  /** Every address that was asked for, in order. */
  readonly requests: URL[];
  readonly answer: (address: string | URL) => unknown;
  /** The rows that satisfy a filter, computed without the server's paging. */
  readonly select: (test: (attributes: Attributes) => boolean) => readonly Row[];
}

function describeLayer(rows: readonly Row[]) {
  const extent = {
    xmin: -150,
    ymin: -40,
    xmax: 149,
    ymax: rows.at(-1)?.geometry.y ?? -40,
    spatialReference: { wkid: 4326 },
  };
  const fields = [
    { name: "OBJECTID", type: "esriFieldTypeOID" },
    { name: "name", type: "esriFieldTypeString" },
    { name: "zone", type: "esriFieldTypeString" },
    { name: "rank", type: "esriFieldTypeInteger" },
    { name: "amount", type: "esriFieldTypeInteger" },
    { name: "surveyed", type: "esriFieldTypeBoolean" },
    { name: "condition", type: "esriFieldTypeString" },
    { name: "observed", type: "esriFieldTypeDate" },
    { name: "remark", type: "esriFieldTypeString" },
    { name: "opened", type: "esriFieldTypeDateOnly" },
  ];
  return { name: "Places", objectIdField: "OBJECTID", capabilities: "Query", extent, fields };
}

function selectRows(rows: readonly Row[], parameters: URLSearchParams): Row[] {
  const box = JSON.parse(parameters.get("geometry") ?? "null");
  const where = parameters.get("where") ?? "1=1";
  return rows.filter(
    ({ attributes, geometry: { x, y } }) =>
      (!box || (x >= box.xmin && x <= box.xmax && y >= box.ymin && y <= box.ymax)) && matches(where, attributes),
  );
}

function summarizeGroups(selected: readonly Row[], parameters: URLSearchParams) {
  const statistics: Statistic[] = JSON.parse(parameters.get("outStatistics")!);
  const field = parameters.get("groupByFieldsForStatistics");
  const groups = field ? [...Map.groupBy(selected, (row) => row.attributes[field])] : [[undefined, selected] as const];
  const features = groups.map(([key, members]) => ({
    attributes: {
      ...(field && { [field]: key }),
      ...Object.fromEntries(statistics.map((one) => [one.outStatisticFieldName, summarize(members, one)])),
    },
  }));
  return { features };
}

function readPage(selected: readonly Row[], parameters: URLSearchParams) {
  const offset = Number(parameters.get("resultOffset") ?? 0);
  const limit = Math.min(PAGE_ROWS, Number(parameters.get("resultRecordCount") ?? PAGE_ROWS));
  const exceededTransferLimit = selected.length > offset + limit;
  const features = selected.slice(offset, offset + limit).map(({ attributes, geometry: { x, y } }) => ({
    type: "Feature",
    id: attributes.OBJECTID,
    geometry: { type: "Point", coordinates: [x, y] },
    properties: attributes,
  }));
  return { type: "FeatureCollection", features, properties: { exceededTransferLimit }, exceededTransferLimit };
}

/** A layer that pages, counts, filters and summarizes the way a GeoServices REST server does. All rows have `same`. */
export function pointLayer(rowCount: number, same: Attributes = {}): PointLayer {
  const rows = Array.from({ length: rowCount }, (_, index) => rowAt(index)).map(({ attributes, geometry }) => ({
    attributes: { ...attributes, ...same },
    geometry,
  }));
  const requests: URL[] = [];
  const answerQuery = (url: URL): unknown => {
    const selected = selectRows(rows, url.searchParams);
    if (url.searchParams.get("returnCountOnly") === "true") return { count: selected.length };
    const summarizes = url.searchParams.has("outStatistics");
    return summarizes ? summarizeGroups(selected, url.searchParams) : readPage(selected, url.searchParams);
  };
  const answer = (address: string | URL): unknown => {
    const url = new URL(address);
    requests.push(url);
    if (!url.pathname.endsWith("/query")) return describeLayer(rows);
    try {
      return answerQuery(url);
    } catch (error) {
      if (error instanceof RefusedByDatabase) return REFUSED;
      throw error;
    }
  };
  return { rows, requests, answer, select: (test) => rows.filter(({ attributes }) => test(attributes)) };
}

const isRowRequest = ({ pathname, searchParams }: URL) =>
  pathname.endsWith("/query") && !searchParams.has("returnCountOnly") && !searchParams.has("outStatistics");

/** The requests that load features, without the ones for metadata, counts and statistics. */
export const rowRequests = ({ requests }: PointLayer): URL[] => requests.filter(isRowRequest);

/** Open a layer of this many rows through the SDK, without a network. */
export function openPointLayer(rowCount: number, same?: Attributes) {
  const layer = pointLayer(rowCount, same);
  const client = createHonua({
    baseUrl: "https://layers.test",
    fetch: async (address) => Response.json(layer.answer(address instanceof Request ? address.url : address)),
  });
  return { layer, client, source: client.layer("places", 0) };
}
