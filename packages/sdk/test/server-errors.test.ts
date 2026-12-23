import {
  HonuaAbortError,
  HonuaAuthError,
  type HonuaClient,
  HonuaError,
  HonuaRateLimitError,
  createHonua,
  isHonuaError,
} from "@honua/sdk";
import { createAdminClient } from "@honua/sdk/admin";
import { inspectCopcHeader, openFlatGeobufSource, openStaticCatalog } from "@honua/sdk/cloud-native";
import { fetchCoverageSubset } from "@honua/sdk/coverages";
import { callGrpcWebUnary } from "@honua/sdk/grpc-web";
import { queryODataCollection } from "@honua/sdk/odata";
import { queryAll } from "@honua/sdk/query";
import { readZarrChunk } from "@honua/sdk/zarr";
import { expect, it, vi } from "vitest";
import { findUnreadHttpErrors } from "../../../scripts/lib/request-path.mjs";
import { openArchiveTiles } from "../src/archive-tiles.js";
import { createDuckDbAggregationProvider } from "../src/duckdb/index.js";
import { clientTransport } from "../src/http.js";
import { ERROR_REPLIES, type ErrorReply, GRPC_ERRORS, grpcReply, replyWith } from "./support/error-replies.js";
import { archiveWithOneTile, createMapLibrary, rangeServer } from "./support/map-library.js";

const baseUrl = "https://gis.example.org";

const READERS: Readonly<Record<ErrorReply["from"], (client: HonuaClient) => Promise<unknown>>> = {
  geoservices: (client) => client.layer("parks", 0).query(),
  ogc: async (client) => (await client.open(`${baseUrl}/ogc/features/collections/parks/items`)).query(),
  wfs: async (client) => (await client.open({ url: `${baseUrl}/wfs?typeNames=parks`, protocol: "wfs" })).query(),
  odata: (client) => queryODataCollection(client, "Parks"),
  coverage: (client) => fetchCoverageSubset(client, "dem"),
  json: (client) => createAdminClient(client).listServices(),
};

async function rejection(work: Promise<unknown>): Promise<any> {
  const error = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(isHonuaError(error)).toBe(true);
  return error;
}

it.each(Object.keys(ERROR_REPLIES))("explains a %s", async (name) => {
  const reply = ERROR_REPLIES[name];
  const client = createHonua({ baseUrl, retries: 0, fetch: async () => replyWith(reply) });
  const error = await rejection(READERS[reply.from](client));
  const { serverCode, serverDetails = [], ...expected } = reply.expected;
  expect(error).toMatchObject(expected);
  expect(error.serverCode).toBe(serverCode);
  expect(error.serverDetails).toEqual(serverDetails);
  expect(error.receipt).toMatchObject({ kind: expected.kind, status: expected.status, method: "GET" });
  expect(error.receipt.url).toContain(baseUrl);
  expect(error instanceof HonuaAuthError).toBe(expected.kind === "auth");
  expect(JSON.stringify(error.receipt)).not.toContain("stacktrace");
});

it("keeps every field of a Honua failure receipt", async () => {
  const fieldErrors = [{ code: "range", path: "/limit", field: "limit", itemIndex: 2, message: "Too large" }];
  const versions = {
    serverFeature: "edits",
    serverVersion: "2",
    clientVersion: "1",
    expectedVersion: 4,
    conflict: [7],
  };
  const bodies = [
    { code: "honua.edit.conflict", message: "Stale", requestId: "r-1", correlationId: "c-1", fieldErrors, ...versions },
    { message: "Stale", receipt: { code: "honua.edit.conflict", requestId: "r-1", correlationId: "c-1", fieldErrors } },
    { code: "honua.edit.conflict", message: "Stale", requestId: "r-1", details: { layer: 3 } },
  ];
  const errors = [];
  for (const body of bodies) {
    const client = createHonua({ baseUrl, fetch: async () => Response.json(body, { status: 409 }) });
    errors.push(await rejection(createAdminClient(client).listServices()));
  }
  for (const error of errors)
    expect(error).toMatchObject({ kind: "conflict", code: "honua.edit.conflict", receipt: { requestId: "r-1" } });
  for (const error of errors.slice(0, 2)) {
    expect(error.receipt).toMatchObject({ correlationId: "c-1", fieldErrors });
    expect(error.message).toBe("Stale: limit: Too large");
  }
  expect(errors[0].receipt.details).toMatchObject(versions);
  expect(errors[2].receipt).toMatchObject({ correlationId: "r-1", details: { layer: 3 } });
});

it("leaves replies alone that only resemble an error", async () => {
  const replies = [
    { services: [], error: null },
    { services: [], code: 404, message: "3 services" },
    { services: [], status: "ok", title: "Services" },
    { code: "US", description: "United States" },
    { code: null, title: "Untitled" },
    { code: 4326, title: "WGS 84" },
    { code: 404, type: "station" },
    { services: [], error: [] },
    { status: "ok", code: "HEALTHY" },
    { services: [], error: "3 services were left out", code: 7 },
    { services: [], success: true, message: "3 services" },
    { status: "Ready", error: "none" },
    { success: true, error: "3 warnings", message: "3 services" },
    { code: 200, error: "none", message: "3 services" },
    { id: 1, title: "Job 42", success: false },
  ];
  for (const reply of replies) {
    const client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
    expect(await createAdminClient(client).listServices()).toEqual([]);
  }
  const file = { type: "FeatureCollection", features: [], error: "measured in metres" };
  const client = createHonua({ baseUrl, fetch: async () => Response.json(file) });
  expect((await (await client.open(`${baseUrl}/parks.geojson`)).query()).features).toEqual([]);
});

it("does not take a server's small error number for a refused sign-in", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ error: { code: 1, message: "Geometry invalid" } }),
  );
  const token = vi.fn(() => String(token.mock.calls.length));
  const error = await rejection(createHonua({ baseUrl, token, fetch }).layer("parks", 0).query());
  expect(error).toMatchObject({ kind: "http", status: 500, serverCode: "1", message: "Geometry invalid" });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("reads any XML quoting and numbered entities, also in a hostile report", async () => {
  const send = async (body: string) =>
    rejection(createAdminClient(createHonua({ baseUrl, fetch: async () => new Response(body) })).listServices());
  const report =
    "<ExceptionReport><Exception exceptionCode='MissingParameterValue'>Say &#39;f&#x27; &constructor;</Exception>";
  expect(await send(report)).toMatchObject({ serverCode: "MissingParameterValue", message: "Say 'f' &constructor;" });
  // Searching again from each of these openings takes longer than a test may run.
  await send(`<ExceptionReport><Exception>${"<![CDATA[".repeat(1_000)}</Exception>${"<Exception>".repeat(100_000)}`);
});

it("explains a refused health check and catalogue sent with 200", async () => {
  const refusal = { error: { code: 498, message: "Invalid token." } };
  const client = createHonua({ baseUrl, fetch: async () => Response.json(refusal) });
  expect(await rejection(createAdminClient(client).health())).toMatchObject({ kind: "auth" });
  expect(await rejection(openStaticCatalog(client, `${baseUrl}/catalog.json`))).toMatchObject({ kind: "auth" });
});

it("finds the refusal behind a neutral or named code", async () => {
  const refusals: [object, object][] = [
    [
      { code: 0, error: { code: 498, message: "Invalid token." } },
      { kind: "auth", status: 498 },
    ],
    [
      { code: "0", error: { code: 498, message: "Invalid token." } },
      { kind: "auth", status: 498 },
    ],
    [
      { status: 503, title: "", message: "Unavailable" },
      { status: 503, message: "Unavailable" },
    ],
    [
      { status: 503, title: "Unavailable", error: [] },
      { status: 503, message: "Unavailable" },
    ],
    [{ error: ["Invalid geometry"] }, { status: 500, message: expect.stringContaining("Invalid geometry") }],
    [
      { status: 503, title: "Unavailable", code: "UPSTREAM_DOWN" },
      { status: 503, code: "UPSTREAM_DOWN" },
    ],
  ];
  for (const [body, expected] of refusals) {
    const client = createHonua({ baseUrl, retries: 0, fetch: async () => Response.json(body) });
    expect(await rejection(createAdminClient(client).listServices())).toMatchObject(expected);
  }
});

const bareRefusal = { error: "The token has expired", code: 498 };

const BARE_REFUSALS: readonly [object, object][] = [
  [bareRefusal, { kind: "auth", status: 498, serverCode: "498", message: "The token has expired" }],
  [
    { error: "Too many rows", code: 1021 },
    { status: 500, serverCode: "1021", message: "Too many rows" },
  ],
  [
    { error: "Not found", status: 404, path: "/parks" },
    { kind: "not_found", message: "Not found" },
  ],
  [
    { error: "Forbidden", code: 403, features: [], items: [], value: [] },
    { kind: "auth", message: "Forbidden" },
  ],
  [
    { error: true, message: "Layer is offline" },
    { status: 500, message: "Layer is offline" },
  ],
  [
    { success: false, data: null, message: "Layer is offline" },
    { status: 500, message: "Layer is offline" },
  ],
];
it.each(Object.keys(READERS) as ErrorReply["from"][])(
  "rejects an error text with its code sent with 200 to %s",
  async (from) => {
    for (const [body, expected] of BARE_REFUSALS) {
      const client = createHonua({ baseUrl, retries: 0, fetch: async () => Response.json(body) });
      expect(await rejection(READERS[from](client))).toMatchObject(expected);
    }
  },
);

const FILE_READERS: Readonly<Record<string, (client: HonuaClient) => Promise<unknown>>> = {
  "a GeoJSON file": async (client) => (await client.open(`${baseUrl}/parks.geojson`)).query(),
  "a FlatGeobuf file": (client) =>
    openFlatGeobufSource(client, `${baseUrl}/parks.fgb`, { driver: { async *deserialize() {} } }).query(),
  "a GeoParquet file": async (client) =>
    (await client.geoparquet(`${baseUrl}/parks.parquet`, { driver: {} as never })).query(),
  "a PMTiles archive": async (client) => (await client.pmtiles(`${baseUrl}/parks.pmtiles`)).inspect(),
  "a COG": async (client) => (await client.cog(`${baseUrl}/dem.tif`, { driver: {} })).inspect(),
  "a COPC header": (client) => inspectCopcHeader(client, `${baseUrl}/points.copc.laz`),
  "a Zarr chunk": (client) => readZarrChunk(client, `${baseUrl}/grid.zarr`, { coords: [0] }),
  "a gRPC-Web call": (client) => callGrpcWebUnary(client, "/s/M", new Uint8Array()),
  "an event stream": async (client) => {
    const url = `${baseUrl}/events`;
    return (await client.stream(client.layer("parks", 0), { url, reconnect: false }))[Symbol.asyncIterator]().next();
  },
};
it.each(Object.keys(FILE_READERS))("rejects an error sent with 200 in place of %s", async (name) => {
  const client = createHonua({ baseUrl, retries: 0, fetch: async () => Response.json(bareRefusal) });
  expect(await rejection(FILE_READERS[name](client))).toMatchObject(BARE_REFUSALS[0][1]);
});

it.each([
  ["a GeoJSON file", FILE_READERS["a GeoJSON file"]],
  ["an event stream", FILE_READERS["an event stream"]],
])("rejects an exception report sent with 200 in place of %s", async (_name, read) => {
  const report =
    "<ServiceExceptionReport><ServiceException>Layer is offline</ServiceException></ServiceExceptionReport>";
  const client = createHonua({ baseUrl, retries: 0, fetch: async () => new Response(report) });
  expect(await rejection(read(client))).toMatchObject({ message: "Layer is offline" });
});

it.each([
  { success: false, detail: "Layer is offline" },
  { error: true, title: "Layer is offline" },
])("rejects a reply that says it failed and only explains why: %j", async (body) => {
  const client = createHonua({ baseUrl, retries: 0, fetch: async () => Response.json(body) });
  expect(await rejection(createAdminClient(client).listServices())).toMatchObject({ message: "Layer is offline" });
});

it("explains an error that a GeoJSON file address sends with an empty feature list", async () => {
  const body = { ...bareRefusal, features: [] };
  const client = createHonua({ baseUrl, retries: 0, fetch: async () => Response.json(body) });
  expect(await rejection(FILE_READERS["a GeoJSON file"](client))).toMatchObject({ message: bareRefusal.error });
});

it.each([undefined, "exact"])("explains an error sent in place of a map tile (content length: %s)", async (length) => {
  const text = JSON.stringify(bareRefusal);
  const headers = { "Content-Type": "application/json", ...(length ? { "Content-Length": String(text.length) } : {}) };
  const { serve } = rangeServer({ "/a.pmtiles": archiveWithOneTile(Uint8Array.of(1)) });
  let isRefused = false;
  const reply: typeof fetch = async (...request) => (isRefused ? new Response(text, { headers }) : serve(...request));
  const client = createHonua({ baseUrl, retries: 0, fetch: reply });
  const library = createMapLibrary();
  const access = { transport: clientTransport(client) };
  const { source } = await openArchiveTiles(library as never, { url: `${baseUrl}/a.pmtiles` }, access);
  isRefused = true;
  const [tiles] = source.tiles as string[];
  const error = await rejection(library.readTile(tiles.replace("{z}/{x}/{y}", "0/0/0")));
  expect(error).toMatchObject({ message: bareRefusal.error });
});

it("gives the server's explanation as the cause when an edit is answered with an error", async () => {
  const client = createHonua({ baseUrl, fetch: async () => Response.json(bareRefusal) });
  const error = await rejection(client.layer("parks", 0).applyEdits({ deletes: [1] }));
  expect(error).toMatchObject({ code: "honua.edit.indeterminate", cause: { message: bareRefusal.error } });
});

it("removes credentials from the server's text", async () => {
  const secret = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefgh";
  const body = { error: { code: 498, message: "Invalid token", details: [`Bearer ${secret}`] } };
  const client = createHonua({ baseUrl, fetch: async () => Response.json(body) });
  const error = await rejection(client.layer("parks", 0).query());
  expect(error.serverDetails).toHaveLength(1);
  expect(`${error.message} ${error.serverDetails} ${JSON.stringify(error.receipt)}`).not.toContain(secret);
});

it.each(GRPC_ERRORS.map(([code, name, kind, status, retryable]) => ({ code, name, kind, status, retryable })))(
  "gives gRPC status $code ($name) its own kind and retry rule",
  async ({ code, name, kind, status, retryable }) => {
    const client = createHonua({ baseUrl, fetch: async () => grpcReply(code, `${name}%3A no`) });
    const error = await rejection(callGrpcWebUnary(client, "/honua.v1.Features/Query", new Uint8Array()));
    const expected = { code: `honua.grpc.${code}`, serverCode: String(code), message: `${name}: no` };
    expect(error).toMatchObject({ kind, status, retryable, ...expected });
    expect(error instanceof HonuaRateLimitError).toBe(kind === "rate_limit");
  },
);

it("reads a gRPC message that is not percent-encoded", async () => {
  const client = createHonua({ baseUrl, fetch: async () => grpcReply(3, "100% wrong") });
  expect((await rejection(callGrpcWebUnary(client, "/s/M", new Uint8Array()))).message).toBe("100% wrong");
});

const CANCELLED: Readonly<Record<string, (signal: AbortSignal) => Promise<unknown>>> = {
  "a request": (signal) => createAdminClient(createHonua({ baseUrl })).listServices({ signal }),
  "a query of every page": async (signal) =>
    queryAll(await createHonua().open({ features: [] }), { limit: 1 }, { signal }),
  "a call the server reports as cancelled": () =>
    callGrpcWebUnary(createHonua({ baseUrl, fetch: async () => grpcReply(1, "cancelled") }), "/s/M", new Uint8Array()),
  "a local statistic": async (signal) => {
    const connection = { query: async () => ({ toArray: () => [] }) };
    return createDuckDbAggregationProvider({ connection, tableName: "parks" }).aggregate({ kind: "count", signal });
  },
};

it.each(Object.keys(CANCELLED))("reports %s that was cancelled as HonuaAbortError", async (name) => {
  for (const reason of [undefined, new Error("moved on")]) {
    const error = await rejection(CANCELLED[name](AbortSignal.abort(reason)));
    expect(error).toBeInstanceOf(HonuaAbortError);
    expect(error).toMatchObject({ kind: "aborted", retryable: false });
  }
});

it("refuses an HTTP error built outside the error reader", () => {
  const source = "throw new HonuaAuthError(message); throw new HonuaHttpError(502, text);";
  expect(findUnreadHttpErrors("packages/sdk/src/feature-source.ts", source)).toHaveLength(2);
  expect(findUnreadHttpErrors("packages/sdk/src/server-error.ts", source)).toEqual([]);
  expect(findUnreadHttpErrors("packages/sdk/src/routing/index.ts", "error instanceof HonuaHttpError")).toEqual([]);
});

it("still describes local failures with a complete receipt", () => {
  const error = new HonuaError("Broken", { kind: "network", code: "honua.custom", retryable: true });
  expect(error.receipt).toMatchObject({ kind: "network", code: "honua.custom", retryable: true, fieldErrors: [] });
});
