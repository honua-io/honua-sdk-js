import type { HonuaQuery, HonuaSource, QueryResult, SourceLocator } from "@honua/sdk";
import { isHonuaError } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { createReplica } from "@honua/sdk/offline";
import { type QueryFeature, queryAll } from "@honua/sdk/query";
import { LAYERS, SERVICE, SERVICE_PATH, environment, expected } from "../environment.js";
import { type Fault, armFault, armedFaults, clearFaults, firedCount, proxyRequests } from "../fault-proxy.js";
import { idsHash, objectIdField, objectIdOf, openLayer } from "../sources.js";
import { readDashboard } from "./browser.js";
import { type Scenario, type ScenarioRun, describeError } from "./scenario-run.js";

type Row = QueryFeature<Record<string, unknown>>;

const TABLE_PAGE_ROWS = 1_000;
const CALLER_CAP = 1_000;
const SLOW_STREAM_TIMEOUT_MS = 2_000;
const SLOW_STREAM_TOTAL_DELAY_MS = 3 * SLOW_STREAM_TIMEOUT_MS;
const DEFAULT_PAGE_ROWS = 1_000;
const SILENT_CAP: Fault = { kind: "cap", rows: 1_000, times: "until-cleared", match: { path: "/query$" } };

async function readTable(source: HonuaSource): Promise<Row[]> {
  const provider = createSourceAggregationProvider(source);
  const rows: Row[] = [];
  for (;;) {
    const page = await provider.queryPage({ offset: rows.length, limit: TABLE_PAGE_ROWS });
    rows.push(...page.features);
    if (!page.features.length || rows.length >= page.totalCount) return rows;
  }
}

const READ_PATHS: Readonly<Record<string, (source: HonuaSource) => Promise<readonly Row[]>>> = {
  collect: async (source) => (await queryAll(source)).features,
  table: readTable,
};

const describeRows = (rows: readonly Row[]) => ({
  rowCount: rows.length,
  distinctIdCount: new Set(rows.map(objectIdOf)).size,
  idsSha256: idsHash(rows),
});

const readThroughPath = async (run: ScenarioRun) => READ_PATHS[run.parameters.readPath](await run.open("points_50k"));

const readRows: Scenario = async (run) => run.observe(describeRows(await readThroughPath(run)));

export const readEverything: Scenario = (run) =>
  run.parameters.readPath === "dashboard-source" ? readDashboard(run) : readRows(run);

export const readPastSilentCap: Scenario = async (run) => {
  await armFault(SILENT_CAP);
  let rows: readonly Row[] = [];
  let typedError = false;
  try {
    rows = await readThroughPath(run);
  } catch (error) {
    typedError = isHonuaError(error);
    (typedError ? run.notes : run.problems).push(`read: ${describeError(error)}`);
  }
  run.observe({
    faultWasArmed: (await armedFaults("cap")).length > 0,
    cappedReplyCount: await firedCount("cap"),
    typedError,
    ...describeRows(rows),
  });
  await clearFaults();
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

type Page = Pick<QueryResult, "features" | "truncated">;

async function openSlowly(run: ScenarioRun, pageRows = DEFAULT_PAGE_ROWS): Promise<HonuaSource> {
  const pages = expected.layers.points_100k.count / pageRows;
  await armFault({
    kind: "delay",
    milliseconds: Math.ceil(SLOW_STREAM_TOTAL_DELAY_MS / pages),
    times: "until-cleared",
  });
  return run.open("points_100k", run.connect({ timeoutMs: SLOW_STREAM_TIMEOUT_MS }));
}

/** What the caller receives, page by page. A whole-layer read arrives in one piece. */
async function* readHundredPages(run: ScenarioRun): AsyncGenerator<Page> {
  const { mode, pageSize } = run.parameters;
  const pageLimit = pageSize === "default" ? {} : { limit: Number(pageSize) };
  const order = mode === "caller-cap" ? { orderBy: [{ field: objectIdField(run.transport) }] } : {};
  if (mode === "slow-stream") {
    yield* pagesOf(await openSlowly(run, pageLimit.limit), pageLimit);
  } else if (pageLimit.limit) {
    yield* pagesOf(await run.open("points_100k"), { ...order, ...pageLimit });
  } else {
    const cap = mode === "caller-cap" ? { limit: CALLER_CAP } : {};
    yield await queryAll(await run.open("points_100k"), { ...order, ...cap });
  }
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
  const rowLimit = run.parameters.mode === "caller-cap" ? CALLER_CAP : Number.POSITIVE_INFINITY;
  const rows: Row[] = [];
  let reportedPartial = false;
  let errorKind = "none";
  const start = performance.now();
  try {
    for await (const page of readHundredPages(run)) {
      rows.push(...page.features);
      reportedPartial = page.truncated;
      if (rows.length >= rowLimit) break;
    }
  } catch (error) {
    errorKind = "other";
    run.problems.push(`read: ${describeError(error)}`);
  }
  const elapsedMs = performance.now() - start;
  run.observe({
    ...describeRows(rows),
    invalidRowCount: countInvalid(rows),
    errorKind,
    reportedPartial,
    outlastedTimeout: elapsedMs > SLOW_STREAM_TIMEOUT_MS && (await firedCount("delay")) > 0,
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

const MISSING_LAYER_ADDRESSES: Readonly<Record<string, SourceLocator>> = {
  "geoservices-rest": { url: `${environment.proxyUrl}/${SERVICE_PATH}/no_such_layer`, protocol: "geoservices" },
  grpc: { url: `${environment.proxyUrl}/${SERVICE_PATH}/no_such_layer`, protocol: "grpc" },
  odata: { url: `${environment.proxyUrl}/odata/no_such_layer`, protocol: "odata" },
  "ogc-features": { url: `${environment.proxyUrl}/ogc/features/collections/no_such_layer`, protocol: "ogc" },
};

export const discoverLayers: Scenario = async (run) => {
  const client = run.connect({ apiKey: undefined });
  run.problems.push("list the layers: the SDK has no call that lists the layers of a service without admin rights");
  try {
    await (await client.open(MISSING_LAYER_ADDRESSES[run.transport])).query({ limit: 1 });
    run.observe({ missingLayerTypedError: false });
  } catch (error) {
    run.notes.push(describeError(error));
    run.observe({ missingLayerTypedError: isHonuaError(error) });
  }
};
