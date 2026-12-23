import { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
}

export interface RecordingServer {
  readonly origin: string;
  readonly requests: RecordedRequest[];
  close(): Promise<void>;
}

interface Reply {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

type Route = (request: { readonly url: URL; readonly linkRoot: string }) => Reply;

const json = (body: unknown): Reply => ({
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const place = {
  type: "Feature",
  id: 1,
  geometry: { type: "Point", coordinates: [0, 0] },
  properties: { name: "Park" },
};
const placeChange = {
  operation: "update",
  objectId: place.id,
  geometry: place.geometry,
  attributes: place.properties,
};
const places = { type: "FeatureCollection", features: [place] };

function pmtilesHeader(): Uint8Array {
  const bytes = new Uint8Array(127);
  bytes.set(new TextEncoder().encode("PMTiles"));
  bytes[7] = 3;
  return bytes;
}

function lasHeader(): Uint8Array {
  const bytes = new Uint8Array(400);
  bytes.set(new TextEncoder().encode("LASF"));
  return bytes;
}

function tiffHeader(): Uint8Array {
  return Uint8Array.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
}

const CONTENT: Readonly<Record<string, Route>> = {
  "/places.geojson": () => json(places),
  "/places.fgb": () => ({ body: new Uint8Array(8) }),
  "/places.parquet": () => ({ headers: { "Accept-Ranges": "bytes" }, body: new Uint8Array(64) }),
  "/tiles.pmtiles": () => ({ body: pmtilesHeader() }),
  "/image.tif": () => ({ body: tiffHeader() }),
  "/points.copc.laz": () => ({ body: lasHeader() }),
  "/grid.zarr/zarr.json": () =>
    json({ zarr_format: 3, node_type: "array", shape: [1], chunk_grid: { configuration: { chunk_shape: [1] } } }),
  "/grid.zarr/c/0": () => ({ body: new Uint8Array(4) }),
  "/collections/places/items": ({ url, linkRoot }) =>
    json({
      type: "FeatureCollection",
      features: [{ ...place, id: url.searchParams.has("page") ? 2 : 1 }],
      links: url.searchParams.has("page") ? [] : [{ rel: "next", href: `${linkRoot}/collections/places/items?page=2` }],
    }),
  "/odata/Places": ({ url, linkRoot }) =>
    json({
      value: [{ Id: url.searchParams.has("page") ? 2 : 1 }],
      ...(url.searchParams.has("page") ? {} : { "@odata.nextLink": `${linkRoot}/odata/Places?page=2` }),
    }),
  "/stac/items": ({ linkRoot }) => json({ links: [{ rel: "item", href: `${linkRoot}/places.geojson` }] }),
  "/catalog.json": ({ linkRoot }) =>
    json({ type: "Catalog", id: "places", links: [{ rel: "child", href: `${linkRoot}/collection.json` }] }),
  "/collection.json": ({ linkRoot }) =>
    json({ type: "Collection", id: "places", assets: { data: { href: `${linkRoot}/places.geojson` } } }),
  "/api/v1/exports/places/current.json": ({ linkRoot }) =>
    json({ type: "Collection", id: "places", assets: { data: { href: `${linkRoot}/places.geojson` } } }),
  "/rest/services/places/FeatureServer/0/query": ({ url }) =>
    json({
      features: [
        { attributes: url.searchParams.has("outStatistics") ? { stat_value: 5, stat_count: 1 } : { OBJECTID: 1 } },
      ],
    }),
  "/rest/services/places/FeatureServer/0/applyEdits": () => json({ addResults: [{ objectId: 1, success: true }] }),
  "/rest/services/places/FeatureServer/createReplica": () => json({ replicaID: "r1", serverGen: 1, layers: [] }),
  "/rest/services/GeocodeServer/findAddressCandidates": () => json({ candidates: [] }),
  "/api/v1/routing/travel-time-areas": () => json({ areas: [] }),
  "/api/v1/admin/services": () => json({ data: { items: [] } }),
  "/events": () => ({
    headers: { "Content-Type": "text/event-stream" },
    body: `event: feature-change\nid: place-1\ndata: ${JSON.stringify(placeChange)}\n\n`,
  }),
  "/ogc/coverages/collections/dem": () => json({ id: "dem" }),
  "/ogc/coverages/collections/dem/coverage": () => json({ type: "Coverage" }),
  "/ogc/features/collections/places/clusters": () => json({ type: "FeatureCollection", features: [] }),
  "/translate": () => json({ summary: "Parks" }),
  "/places.Service/Get": () => ({ headers: { "grpc-status": "0" }, body: new Uint8Array(5) }),
};

const ALLOWED_HEADERS =
  "accept,authorization,content-type,range,x-api-key,x-grpc-web,x-source-key,x-tenant,last-event-id,idempotency-key";

function writeReply(res: ServerResponse, reply: Reply, request: IncomingMessage): void {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": ALLOWED_HEADERS,
    "Access-Control-Allow-Methods": "GET,HEAD,POST",
    "Access-Control-Expose-Headers": "accept-ranges,content-length,content-range,grpc-status",
    ...reply.headers,
  };
  const bytes = typeof reply.body === "string" ? new TextEncoder().encode(reply.body) : reply.body;
  res.writeHead(reply.status ?? 200, { ...headers, ...(bytes ? { "Content-Length": String(bytes.byteLength) } : {}) });
  res.end(request.method === "HEAD" ? undefined : bytes);
}

export const REDIRECT_STATUS = 307;

/**
 * Serve one fixture of every request kind and record who asked. Three path prefixes change how a server answers:
 * `/moved` redirects to the peer, `/stay` redirects within the same server, `/linked` writes peer addresses into links.
 */
export async function startRecordingServer(
  peerOrigin: () => string,
  extraContent: Readonly<Record<string, Route>> = {},
): Promise<RecordingServer> {
  const requests: RecordedRequest[] = [];
  const content = { ...CONTENT, ...extraContent };

  const reply = (path: string, origin: string): Reply => {
    const redirectTo = path.startsWith("/moved/") ? peerOrigin() : path.startsWith("/stay/") ? origin : undefined;
    if (redirectTo) {
      return { status: REDIRECT_STATUS, headers: { Location: redirectTo + path.replace(/^\/\w+/, "") } };
    }
    const linksToPeer = path.startsWith("/linked/");
    const url = new URL(linksToPeer ? path.replace("/linked", "") : path, origin);
    const route = content[url.pathname];
    return route ? route({ url, linkRoot: linksToPeer ? peerOrigin() : origin }) : { status: 404 };
  };

  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (req.method === "OPTIONS") return writeReply(res, { status: 204 }, req);
    requests.push({ method: req.method ?? "GET", path, headers: req.headers });
    writeReply(res, reply(path, `http://${req.headers.host}`), req);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
