import type { Query, Result, Source } from "../../src/contract/types.js";
import { createWidgetSource } from "../../src/contract/widget-source.js";

const ZONE_COUNTS = [
  { zone: "R1", parcels: 2 },
  { zone: "C2", parcels: 1 },
];

export interface ZoneCall {
  readonly query: Query;
  release(): void;
  fail(error: unknown): void;
}

/** The zones a query keeps: one named by a `zone = '…'` filter, otherwise all. */
function zonesFor(query: Query) {
  const named = /zone = '([^']+)'/.exec(query.where ?? "")?.[1];
  return ZONE_COUNTS.filter((row) => named === undefined || row.zone === named);
}

function aggregateRows(query: Query): readonly Record<string, unknown>[] {
  const metric = query.aggregation?.metrics?.[0];
  const alias = metric?.alias ?? metric?.fn ?? "count";
  const zones = zonesFor(query);
  if (query.aggregation?.groupBy?.includes("zone"))
    return zones.map((row) => ({ zone: row.zone, [alias]: row.parcels }));
  return [{ [alias]: zones.reduce((total, row) => total + row.parcels, 0) }];
}

/** Parcel counts by zone; each aggregate call waits until the test releases it, so answer order is the test's. */
export function zoneSource() {
  const calls: ZoneCall[] = [];
  const capabilities = new Set(["query", "queryAggregate"]);
  const source = {
    descriptor: { id: "parcels", protocol: "geoservices", locator: { url: "https://example.test/0" }, capabilities },
    capabilities,
    query: async (): Promise<Result> => ({ features: [], exceededTransferLimit: false }),
    queryAggregate: (query: Query) =>
      new Promise<Result>((resolve, reject) => {
        const answer = { features: [], exceededTransferLimit: false, aggregateRows: aggregateRows(query) };
        calls.push({ query, release: () => resolve(answer), fail: reject });
      }),
    supports: (capability: string) => capabilities.has(capability),
    protocol: () => undefined,
  };
  const released = new Set<ZoneCall>();
  const releaseAll = (): void => {
    for (const call of calls.filter((pending) => !released.has(pending))) {
      released.add(call);
      call.release();
    }
  };
  return { widgets: createWidgetSource(source as unknown as Source), calls, releaseAll };
}
