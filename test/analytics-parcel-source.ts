import type { AggregationMetric, Query, Result, Source } from "../src/contract/types.js";
import { createWidgetSource } from "../src/contract/widget-source.js";

const PARCELS = [
  { zone: "R1", area: 10, value: 100 },
  { zone: "R1", area: 30, value: 300 },
  { zone: "C2", area: 60, value: 900 },
];

interface SourceCall {
  readonly query: Query;
  release(): void;
}

type Attributes = Readonly<Record<string, number | string>>;

function metricValue(rows: readonly Attributes[], metric: AggregationMetric): number {
  if (metric.fn === "count") return rows.length;
  const values = rows.map((row) => Number(row[metric.field]));
  if (metric.fn === "min") return Math.min(...values);
  if (metric.fn === "max") return Math.max(...values);
  const sum = values.reduce((total, value) => total + value, 0);
  return metric.fn === "avg" ? sum / values.length : sum;
}

function aggregateRows(query: Query): readonly Record<string, unknown>[] {
  const { groupBy = [], metrics = [] } = query.aggregation ?? {};
  const groups = new Map<string, Attributes[]>();
  for (const row of PARCELS) {
    const key = groupBy.map((field) => row[field as keyof typeof row]).join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((rows) => ({
    ...Object.fromEntries(groupBy.map((field) => [field, rows[0][field]])),
    ...Object.fromEntries(metrics.map((metric) => [metric.alias ?? metric.fn, metricValue(rows, metric)])),
  }));
}

/** Parcels whose source calls wait until the test releases them, so ordering and cancellation are observable. */
export function parcelSource(options: { readonly pushdown: boolean; readonly deferred?: boolean }) {
  const calls: SourceCall[] = [];
  const capabilities = new Set<string>(options.pushdown ? ["query", "queryAggregate"] : ["query"]);
  const answer = (query: Query, result: () => Result): Promise<Result> =>
    new Promise((resolve) => {
      const call = { query, release: () => resolve(result()) };
      calls.push(call);
      if (!options.deferred) call.release();
    });
  const source = {
    descriptor: {
      id: "parcels",
      protocol: "geoservices" as const,
      locator: { url: "https://example.test/0" },
      capabilities,
    },
    capabilities,
    query: async (): Promise<Result> => ({ features: [], exceededTransferLimit: false }),
    queryAll: (query: Query) =>
      answer(query, () => ({ features: PARCELS.map((attributes) => ({ attributes })), exceededTransferLimit: false })),
    queryAggregate: (query: Query) =>
      answer(query, () => ({ features: [], exceededTransferLimit: false, aggregateRows: aggregateRows(query) })),
    supports: (capability: string) => capabilities.has(capability),
    protocol: () => undefined,
  };
  return { widgets: createWidgetSource(source as unknown as Source), calls };
}
