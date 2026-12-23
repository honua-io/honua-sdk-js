import type { HonuaQuery, HonuaSource, QueryResult } from "@honua/sdk";
import { isHonuaError } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { createReplica } from "@honua/sdk/offline";
import { type QueryFeature, queryAll } from "@honua/sdk/query";
import { createExplorationContext } from "@honua/ui";
import { LAYERS, SERVICE, environment, expected } from "../environment.js";
import { armFault, proxyRequests } from "../fault-proxy.js";
import { idsHash, objectIdField, objectIdOf, openLayer } from "../sources.js";
import type { Scenario, ScenarioRun } from "./scenario-run.js";

type Row = QueryFeature<Record<string, unknown>>;

const TABLE_PAGE_ROWS = 1_000;
const CALLER_CAP = 1_000;
const SLOW_STREAM_TIMEOUT_MS = 2_000;
const SLOW_STREAM_TOTAL_DELAY_MS = 3 * SLOW_STREAM_TIMEOUT_MS;
const DEFAULT_PAGE_ROWS = 1_000;

async function readTable(source: HonuaSource): Promise<Row[]> {
  const provider = createSourceAggregationProvider(source);
  const rows: Row[] = [];
  for (;;) {
    const page = await provider.queryPage({ offset: rows.length, limit: TABLE_PAGE_ROWS });
    rows.push(...page.features);
    if (!page.features.length || rows.length >= page.totalCount) return rows;
  }
}

async function readDashboard(source: HonuaSource): Promise<readonly Row[]> {
  using context = createExplorationContext();
  await context.attachSource(source);
  const { allFeatures, error } = context.getSnapshot();
  if (error) throw new Error(`The dashboard shows an error: ${error}`);
  return allFeatures as readonly Row[];
}

const READ_PATHS: Readonly<Record<string, (source: HonuaSource) => Promise<readonly Row[]>>> = {
  collect: async (source) => (await queryAll(source)).features,
  table: readTable,
  "dashboard-source": readDashboard,
};

export const readEverything: Scenario = async (run) => {
  const rows = await READ_PATHS[run.parameters.readPath](await run.open("points_50k"));
  run.observe({ rowCount: rows.length, distinctIdCount: new Set(rows.map(objectIdOf)).size, idsSha256: idsHash(rows) });
};

async function* pagesOf(source: HonuaSource, query: HonuaQuery): AsyncGenerator<QueryResult> {
  let page = await source.query(query);
  yield page;
  while (page.nextPage) {
    page = await page.nextPage();
    yield page;
  }
}

async function downloadReplica(run: ScenarioRun): Promise<{ id: string }[]> {
  const { initialLayers } = await createReplica(run.connect(), SERVICE, {
    replicaName: `page size ${run.parameters.pageSize} ${crypto.randomUUID()}`,
    layers: [LAYERS.replica],
    syncModel: "perLayer",
  });
  return (initialLayers[0].features as { attributes: { objectid: number } }[]).map(({ attributes }) => ({
    id: String(attributes.objectid),
  }));
}

export const changePageSize: Scenario = async (run) => {
  const rows: { readonly id?: string | number }[] = [];
  if (run.parameters.path === "offline-download") {
    run.notes.push("The SDK has no page size for replicas, so every page size runs the same download");
    rows.push(...(await downloadReplica(run)));
  } else {
    const source = await run.open("points_50k");
    for await (const page of pagesOf(source, { limit: Number(run.parameters.pageSize) })) rows.push(...page.features);
  }
  run.observe({ rowCount: rows.length, idsSha256: idsHash(rows) });
};

interface LargeRead {
  readonly rows: readonly Row[];
  readonly reportedPartial: boolean;
}

async function readPages(source: HonuaSource, query: HonuaQuery, received: Row[], cap = Number.POSITIVE_INFINITY) {
  let reportedPartial = false;
  for await (const page of pagesOf(source, query)) {
    received.push(...page.features);
    reportedPartial = page.truncated;
    if (received.length >= cap) break;
  }
  return { rows: received, reportedPartial };
}

async function readHundredPages(run: ScenarioRun, received: Row[]): Promise<LargeRead> {
  const { mode, pageSize } = run.parameters;
  const pageLimit = pageSize === "default" ? {} : { limit: Number(pageSize) };
  if (mode === "slow-stream") {
    const pages = expected.layers.points_100k.count / (pageLimit.limit ?? DEFAULT_PAGE_ROWS);
    await armFault({
      kind: "delay",
      milliseconds: Math.ceil(SLOW_STREAM_TOTAL_DELAY_MS / pages),
      times: "until-cleared",
    });
    const source = await run.open("points_100k", run.connect({ timeoutMs: SLOW_STREAM_TIMEOUT_MS }));
    return readPages(source, pageLimit, received);
  }
  const source = await run.open("points_100k");
  const isCapped = mode === "caller-cap";
  const order = isCapped ? { orderBy: [{ field: objectIdField(run.transport) }] } : {};
  if (pageSize !== "default") {
    return readPages(source, { ...order, ...pageLimit }, received, isCapped ? CALLER_CAP : undefined);
  }
  const { features, truncated } = await queryAll(source, { ...order, ...(isCapped ? { limit: CALLER_CAP } : {}) });
  received.push(...features);
  return { rows: features, reportedPartial: truncated };
}

function countInvalid(rows: readonly Row[]): number {
  const { firstId, lastId } = expected.layers.points_100k;
  const seen = new Set<number>();
  return rows.filter((row) => {
    const id = Number(objectIdOf(row));
    const isInvalid = seen.has(id) || id < firstId || id > lastId;
    seen.add(id);
    return isInvalid;
  }).length;
}

export const passHundredPages: Scenario = async (run) => {
  const received: Row[] = [];
  let finished: LargeRead = { rows: [], reportedPartial: false };
  let errorKind = "none";
  await run.step("read", async () => {
    try {
      finished = await readHundredPages(run, received);
    } catch (error) {
      errorKind = "other";
      throw error;
    }
    return undefined;
  });
  run.observe({
    rowCount: finished.rows.length,
    distinctIdCount: new Set(finished.rows.map(objectIdOf)).size,
    idsSha256: idsHash(finished.rows),
    invalidRowCount: countInvalid(received),
    errorKind,
    reportedPartial: finished.reportedPartial,
  });
};

export const readUnderPrefix: Scenario = async (run) => {
  const client = run.connect({ baseUrl: environment.prefixedUrl });
  const source = await openLayer({
    transport: run.transport,
    layer: "points_50k",
    client,
    base: environment.prefixedUrl,
  });
  const { features } = await queryAll(source);
  const outside = (await proxyRequests()).filter(({ path }) => !path.startsWith("/gis/"));
  run.observe({ rowCount: features.length, idsSha256: idsHash(features), outsidePrefixCount: outside.length });
};

export const discoverLayers: Scenario = async (run) => {
  const client = run.connect({ apiKey: undefined });
  run.problems.push("list the layers: the SDK has no call that lists the layers of a service without admin rights");
  await run.step("open a missing layer", async () => {
    try {
      const source =
        run.transport === "geoservices-rest" || run.transport === "grpc"
          ? client.layer(SERVICE, "no_such_layer", {
              protocol: run.transport === "grpc" ? "grpc" : "geoservices",
            })
          : await client.open(
              run.transport === "odata"
                ? { url: `${environment.proxyUrl}/odata/no_such_layer`, protocol: "odata" }
                : { url: `${environment.proxyUrl}/ogc/features/collections/no_such_layer`, protocol: "ogc" },
            );
      await source.query({ limit: 1 });
      return { missingLayerTypedError: false };
    } catch (error) {
      return { missingLayerTypedError: isHonuaError(error) };
    }
  });
};
