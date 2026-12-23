import { createHonua } from "@honua/sdk";

type Attributes = Readonly<Record<string, string | number>>;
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

const rowAt = (index: number): Row => ({
  attributes: {
    OBJECTID: index + 1,
    name: `${NAMES[index % NAMES.length]} ${index + 1}`,
    zone: `zone-${(index % 4) + 1}`,
    rank: (index % 7) + 1,
    amount: index % 100,
    observed: Date.UTC(2026, 0, 1 + (index % 30)),
  },
  geometry: { x: -150 + (index % COLUMNS), y: -40 + Math.floor(index / COLUMNS) * 0.4 },
});

const LITERAL = `(?:'[^']*'|-?[\\d.]+)`;
const COMPARISON = new RegExp(`"?(\\w+)"? (=|<=|>=|LIKE) (${LITERAL})`, "g");
const readLiteral = (text: string) => (text.startsWith("'") ? text.slice(1, -1) : Number(text));

/** The `AND` and `OR` combinations of comparisons that these tests send. */
function matches(where: string, attributes: Attributes): boolean {
  if (where === "1=1") return true;
  const outcome = where.replace(COMPARISON, (_match, field: string, operator: string, literal: string) => {
    const [value, wanted] = [attributes[field], readLiteral(literal)];
    if (operator === "LIKE") return String(String(value).includes(String(wanted).replaceAll("%", "")));
    if (operator === "=") return String(value === wanted);
    return String(operator === "<=" ? value <= wanted : value >= wanted);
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

function summarize(rows: readonly Row[], { statisticType, onStatisticField }: Statistic): number {
  if (statisticType === "count") return rows.length;
  const values = rows.map(({ attributes }) => Number(attributes[onStatisticField]));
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

/** A layer that pages, counts, filters and summarizes the way a GeoServices REST server does. */
export function pointLayer(rowCount: number): PointLayer {
  const rows = Array.from({ length: rowCount }, (_, index) => rowAt(index));
  const requests: URL[] = [];
  const xs = rows.map(({ geometry }) => geometry.x);
  const extent = {
    xmin: Math.min(-150, ...xs.slice(0, 1)),
    ymin: -40,
    xmax: 149,
    ymax: rows.at(-1)?.geometry.y ?? -40,
  };
  const metadata = {
    name: "Places",
    objectIdField: "OBJECTID",
    capabilities: "Query",
    extent: { ...extent, spatialReference: { wkid: 4326 } },
    fields: [
      { name: "OBJECTID", type: "esriFieldTypeOID" },
      { name: "name", type: "esriFieldTypeString" },
      { name: "zone", type: "esriFieldTypeString" },
      { name: "rank", type: "esriFieldTypeInteger" },
      { name: "amount", type: "esriFieldTypeInteger" },
      { name: "observed", type: "esriFieldTypeDate" },
    ],
  };

  function select(parameters: URLSearchParams): Row[] {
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
    const groups = new Map<string | number | undefined, Row[]>(field ? [] : [[undefined, [...selected]]]);
    for (const row of field ? selected : []) {
      const key = row.attributes[field!];
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const features = [...groups].map(([key, members]) => ({
      attributes: {
        ...(field && { [field]: key }),
        ...Object.fromEntries(statistics.map((one) => [one.outStatisticFieldName, summarize(members, one)])),
      },
    }));
    return { features };
  }

  function answer(address: string | URL): unknown {
    const url = new URL(address);
    requests.push(url);
    const parameters = url.searchParams;
    if (!url.pathname.endsWith("/query")) return metadata;
    const selected = select(parameters);
    if (parameters.get("returnCountOnly") === "true") return { count: selected.length };
    if (parameters.has("outStatistics")) return summarizeGroups(selected, parameters);
    const offset = Number(parameters.get("resultOffset") ?? 0);
    const limit = Math.min(PAGE_ROWS, Number(parameters.get("resultRecordCount") ?? PAGE_ROWS));
    const exceededTransferLimit = selected.length > offset + limit;
    const page = selected.slice(offset, offset + limit).map(({ attributes, geometry: { x, y } }) => ({
      type: "Feature",
      id: attributes.OBJECTID,
      geometry: { type: "Point", coordinates: [x, y] },
      properties: attributes,
    }));
    return { type: "FeatureCollection", features: page, properties: { exceededTransferLimit }, exceededTransferLimit };
  }

  return { rows, requests, answer, select: (test) => rows.filter(({ attributes }) => test(attributes)) };
}

const isRowRequest = ({ pathname, searchParams }: URL) =>
  pathname.endsWith("/query") && !searchParams.has("returnCountOnly") && !searchParams.has("outStatistics");

/** The requests that load features, without the ones for metadata, counts and statistics. */
export const rowRequests = ({ requests }: PointLayer): URL[] => requests.filter(isRowRequest);

/** Open a layer of this many rows through the SDK, without a network. */
export function openPointLayer(rowCount: number) {
  const layer = pointLayer(rowCount);
  const client = createHonua({
    baseUrl: "https://layers.test",
    fetch: async (address) => Response.json(layer.answer(address instanceof Request ? address.url : address)),
  });
  return { layer, client, source: client.layer("places", 0) };
}
