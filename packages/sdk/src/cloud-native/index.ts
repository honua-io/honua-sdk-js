import type { BBox, Feature, Geometry } from "geojson";
import { createCogSource } from "../cog-source.js";
import { HonuaCapabilityNotSupportedError, HonuaHttpError, HonuaValidationError } from "../errors.js";
import { evaluateFilter } from "../filter.js";
import { createGeoParquetSource } from "../geoparquet.js";
import { CLIENT_TRANSPORTS, type HttpTransport, createHttpTransport } from "../http.js";
import { createPMTilesSource } from "../pmtiles.js";
import { createRemoteFeatureSource } from "../protocols.js";
import type {
  HonuaClient,
  HonuaOptions,
  HonuaQuery,
  HonuaSource,
  OpenOptions,
  QueryResult,
  SourceMetadata,
} from "../types.js";
import { type ZarrStore, openZarrStore } from "../zarr/index.js";

export type CloudNativeAssetKind =
  | "cog"
  | "geoparquet"
  | "pmtiles"
  | "flatgeobuf"
  | "zarr"
  | "copc"
  | "parquet"
  | "geojson"
  | "unknown";

export interface RawStacAsset {
  readonly href: string;
  readonly type?: string;
  readonly title?: string;
  readonly roles?: readonly string[];
}

export interface ClassifiedCloudNativeAsset {
  readonly key: string;
  readonly href: string;
  readonly kind: CloudNativeAssetKind;
  readonly mediaType?: string;
  readonly title?: string;
  readonly roles: readonly string[];
  readonly itemId?: string;
  readonly collectionId?: string;
}

export interface StacNodeSummary {
  readonly id: string;
  readonly url: string;
  readonly type: "Catalog" | "Collection" | "Feature";
  readonly title?: string;
  readonly description?: string;
  readonly bbox?: BBox;
  readonly assets: readonly ClassifiedCloudNativeAsset[];
  readonly raw: Record<string, unknown>;
}

export type LayerBundleMode = "hybrid" | "visual-only" | "data-only";

export interface ResolvedLayerBundle {
  readonly mode: LayerBundleMode;
  readonly visual: ClassifiedCloudNativeAsset | null;
  readonly data: ClassifiedCloudNativeAsset | null;
  readonly styleAsset: ClassifiedCloudNativeAsset | null;
  readonly thumbnailAsset: ClassifiedCloudNativeAsset | null;
  readonly assets: readonly ClassifiedCloudNativeAsset[];
}

export interface CloudNativeLayerBundle<P extends Record<string, unknown> = Record<string, unknown>>
  extends HonuaSource<P> {
  readonly mode: LayerBundleMode;
  readonly visualAsset: ClassifiedCloudNativeAsset | null;
  readonly dataAsset: ClassifiedCloudNativeAsset | null;
  readonly styleAsset: ClassifiedCloudNativeAsset | null;
  readonly thumbnailAsset: ClassifiedCloudNativeAsset | null;
  readonly visualSource: HonuaSource<Record<string, unknown>> | ZarrStore | null;
  readonly dataSource: HonuaSource<P> | null;
  readonly tileUrl: string | null;
  readonly renderProtocol: "pmtiles" | "cog" | "zarr" | null;
  readonly readme?: string;
  readonly agents?: string;
  readonly versions?: unknown;
  metadata(options?: { readonly refresh?: boolean; readonly signal?: AbortSignal }): Promise<SourceMetadata>;
}

export interface StaticCatalogOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly maxDepth?: number;
  readonly maxItems?: number;
  readonly bbox?: BBox;
  readonly includeDocs?: boolean;
}

export interface StaticCatalogHandle {
  readonly url: string;
  readonly id: string;
  readonly title?: string;
  readonly description?: string;
  readonly readme?: string;
  readonly agents?: string;
  readonly versions?: unknown;
  readonly collections: readonly StacNodeSummary[];
  readonly items: readonly StacNodeSummary[];
  readonly assets: readonly ClassifiedCloudNativeAsset[];
  openAsset(
    asset: ClassifiedCloudNativeAsset,
    client?: HonuaClient | HonuaOptions,
    options?: OpenOptions,
  ): Promise<HonuaSource<Record<string, unknown>> | ZarrStore>;
  openBundle<P extends Record<string, unknown> = Record<string, unknown>>(
    itemOrCollection:
      | StacNodeSummary
      | { readonly assets: readonly ClassifiedCloudNativeAsset[] | Readonly<Record<string, RawStacAsset>> },
    client?: HonuaClient | HonuaOptions,
    options?: OpenLayerBundleOptions,
  ): Promise<CloudNativeLayerBundle<P>>;
}

export interface OpenLayerBundleOptions extends OpenOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly readme?: string;
  readonly agents?: string;
  readonly versions?: unknown;
  readonly drivers?: {
    readonly pmtiles?: unknown;
    readonly geotiff?: unknown;
    readonly hyparquet?: unknown;
    readonly flatgeobuf?: unknown;
  };
}

export interface OpenHonuaExportOptions {
  readonly version?: string;
  readonly includeDocs?: boolean;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
  readonly drivers?: OpenLayerBundleOptions["drivers"];
}

export interface FlatGeobufDriverLike {
  deserialize(
    url: string,
    rect?: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
  ): AsyncIterable<Feature>;
}

export interface FlatGeobufOptions extends OpenOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly driver?: FlatGeobufDriverLike;
}

export interface CopcVlrInfo {
  readonly center: readonly [number, number, number];
  readonly halfsize: number;
  readonly spacing: number;
  readonly rootHierarchyOffset: number;
  readonly rootHierarchySize: number;
}

export interface CopcHeaderInfo {
  readonly url: string;
  readonly version: string;
  readonly pointCount: number;
  readonly pointDataFormat: number;
  readonly bbox: BBox;
  readonly zRange: readonly [number, number];
  readonly isCopc: boolean;
  readonly copc?: CopcVlrInfo;
}

/** Classify any STAC/cloud-native asset URL, media type, and roles into a canonical cloud-native format. */
export function classifyCloudNativeAsset(
  href: string,
  mediaType?: string,
  roles: readonly string[] = [],
): CloudNativeAssetKind {
  const cleanPath = href.split(/[?#]/)[0].toLowerCase();
  const mime = (mediaType ?? "").toLowerCase();
  const roleSet = new Set(roles.map((r) => r.toLowerCase()));

  if (cleanPath.endsWith(".copc.laz") || mime.includes("copc")) return "copc";
  if (cleanPath.endsWith(".pmtiles") || mime.includes("pmtiles")) return "pmtiles";
  if (cleanPath.endsWith(".fgb") || mime.includes("flatgeobuf")) return "flatgeobuf";
  if (
    cleanPath.endsWith(".zarr") ||
    cleanPath.endsWith("/zarr.json") ||
    cleanPath.endsWith("/.zmetadata") ||
    mime.includes("zarr")
  ) {
    return "zarr";
  }
  if (
    cleanPath.endsWith(".geoparquet") ||
    mime.includes("geoparquet") ||
    mime.includes("geo+parquet") ||
    roleSet.has("geoparquet")
  ) {
    return "geoparquet";
  }
  if (cleanPath.endsWith(".parquet") || mime.includes("parquet")) {
    return roleSet.has("table") || roleSet.has("tabular") ? "parquet" : "geoparquet";
  }
  if (
    cleanPath.endsWith(".tif") ||
    cleanPath.endsWith(".tiff") ||
    cleanPath.endsWith(".cog") ||
    mime.includes("geotiff") ||
    mime.includes("cloud-optimized") ||
    mime.includes("image/tiff")
  ) {
    return "cog";
  }
  if (cleanPath.endsWith(".geojson") || mime.includes("geo+json")) return "geojson";
  return "unknown";
}

function isStyleAsset(asset: ClassifiedCloudNativeAsset): boolean {
  const path = asset.href.split(/[?#]/)[0].toLowerCase();
  const mime = (asset.mediaType ?? "").toLowerCase();
  return (
    asset.key.toLowerCase() === "style" ||
    path.endsWith("/style.json") ||
    path === "style.json" ||
    mime.includes("style+json") ||
    asset.roles.some((r) => r.toLowerCase() === "style")
  );
}

function isThumbnailAsset(asset: ClassifiedCloudNativeAsset): boolean {
  const mime = (asset.mediaType ?? "").toLowerCase();
  return (
    asset.key.toLowerCase() === "thumbnail" ||
    asset.roles.some((r) => r.toLowerCase() === "thumbnail" || r.toLowerCase() === "overview") ||
    (mime.startsWith("image/") && asset.kind === "unknown")
  );
}

function normalizeAssetList(
  input: readonly ClassifiedCloudNativeAsset[] | Readonly<Record<string, RawStacAsset>>,
  baseUrl?: string,
  meta?: { readonly itemId?: string; readonly collectionId?: string },
): readonly ClassifiedCloudNativeAsset[] {
  if (Array.isArray(input)) return input;
  return Object.entries(input).map(([key, raw]) => {
    const href = baseUrl ? new URL(raw.href, baseUrl).href : raw.href;
    const roles = Array.isArray(raw.roles) ? raw.roles : [];
    return {
      key,
      href,
      kind: classifyCloudNativeAsset(href, raw.type, roles),
      mediaType: raw.type,
      title: raw.title,
      roles,
      itemId: meta?.itemId,
      collectionId: meta?.collectionId,
    };
  });
}

/** Pair visual tiled assets (`pmtiles > cog > zarr`) with analytical assets (`geoparquet > flatgeobuf > geojson > parquet`). */
export function resolveLayerBundle(
  assetsInput: readonly ClassifiedCloudNativeAsset[] | Readonly<Record<string, RawStacAsset>>,
  baseUrl?: string,
): ResolvedLayerBundle {
  const assets = normalizeAssetList(assetsInput, baseUrl);
  const pick = (order: readonly CloudNativeAssetKind[]): ClassifiedCloudNativeAsset | null => {
    for (const kind of order) {
      const hit = assets.find((a) => a.kind === kind);
      if (hit) return hit;
    }
    return null;
  };
  const visual = pick(["pmtiles", "cog", "zarr"]);
  const data = pick(["geoparquet", "flatgeobuf", "geojson", "parquet"]);
  const styleAsset = assets.find(isStyleAsset) ?? null;
  const thumbnailAsset = assets.find(isThumbnailAsset) ?? null;
  const mode: LayerBundleMode = visual && data ? "hybrid" : visual ? "visual-only" : "data-only";
  return { mode, visual, data, styleAsset, thumbnailAsset, assets };
}

function bboxesOverlap(a: BBox, b: BBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function extractNodeBBox(doc: Record<string, unknown>): BBox | undefined {
  if (Array.isArray(doc.bbox) && doc.bbox.length >= 4) {
    return [Number(doc.bbox[0]), Number(doc.bbox[1]), Number(doc.bbox[2]), Number(doc.bbox[3])];
  }
  const spatial = (doc.extent as { spatial?: { bbox?: unknown[] } } | undefined)?.spatial?.bbox;
  if (Array.isArray(spatial) && Array.isArray(spatial[0]) && spatial[0].length >= 4) {
    const b = spatial[0];
    return [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])];
  }
  return undefined;
}

function resolveTransport(
  client?: HonuaClient | HonuaOptions,
  options?: { readonly fetch?: typeof globalThis.fetch; readonly headers?: Readonly<Record<string, string>> },
): HttpTransport {
  if (client) {
    const existing = CLIENT_TRANSPORTS.get(client as object);
    if (existing) return existing;
    return createHttpTransport(client as HonuaOptions);
  }
  return createHttpTransport({ fetch: options?.fetch, headers: options?.headers });
}

/** Lightweight `HonuaSource` wrapper for HTTP range-request FlatGeobuf (`.fgb`) files with bbox spatial pushdown. */
export function openFlatGeobufSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  options: FlatGeobufOptions = {},
): HonuaSource<P> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.fgb$/i, "") ||
      "flatgeobuf");

  async function loadDriver(): Promise<FlatGeobufDriverLike> {
    if (options.driver) return options.driver;
    const pkg = "flatgeobuf/lib/mjs/geojson.js";
    const mod = (await import(/* @vite-ignore */ pkg).catch(() => null)) as FlatGeobufDriverLike | null;
    if (!mod || typeof mod.deserialize !== "function") {
      throw new HonuaCapabilityNotSupportedError("flatgeobuf", "flatgeobuf", id);
    }
    return mod;
  }

  async function collectFeatures(query: HonuaQuery = {}): Promise<Feature<Geometry, P>[]> {
    const driver = await loadDriver();
    const rect = query.bbox
      ? { minX: query.bbox[0], minY: query.bbox[1], maxX: query.bbox[2], maxY: query.bbox[3] }
      : undefined;
    const out: Feature<Geometry, P>[] = [];
    for await (const feat of driver.deserialize(url, rect)) {
      if (query.filter && !evaluateFilter(feat, query.filter)) continue;
      out.push(feat as Feature<Geometry, P>);
    }
    return out;
  }

  return {
    id,
    protocol: "geojson",
    url,
    async inspect(): Promise<SourceMetadata> {
      return {
        id,
        protocol: "geojson",
        url,
        crs: "OGC:CRS84",
        fields: [],
        capabilities: {
          query: true,
          filter: true,
          spatialFilter: true,
          pagination: true,
          count: true,
          extent: true,
          edit: false,
          stream: false,
          vectorTiles: false,
          rasterTiles: false,
        },
      };
    },
    async query(query = {}): Promise<QueryResult<P>> {
      const start = Date.now();
      const all = await collectFeatures(query);
      const offset = query.offset ?? 0;
      const limit = query.limit ?? all.length;
      const sliced = all.slice(offset, offset + limit);
      const truncated = offset + sliced.length < all.length;
      return {
        type: "FeatureCollection",
        features: sliced,
        truncated,
        ...(truncated ? { nextOffset: offset + sliced.length } : {}),
        receipt: {
          sourceId: id,
          protocol: "geojson",
          durationMs: Date.now() - start,
          featureCount: sliced.length,
          truncated,
          pushdown: query.bbox ? ["bbox"] : [],
          timestamp: new Date().toISOString(),
        },
      };
    },
    async count(query = {}) {
      return (await collectFeatures(query)).length;
    },
    async extent(query = {}) {
      const features = await collectFeatures(query);
      let [minX, minY, maxX, maxY] = [
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];
      const visit = (coords: unknown): void => {
        if (!Array.isArray(coords)) return;
        if (typeof coords[0] === "number" && typeof coords[1] === "number") {
          if (coords[0] < minX) minX = coords[0];
          if (coords[0] > maxX) maxX = coords[0];
          if (coords[1] < minY) minY = coords[1];
          if (coords[1] > maxY) maxY = coords[1];
        } else {
          for (const c of coords) visit(c);
        }
      };
      for (const f of features) {
        if (f.geometry && "coordinates" in f.geometry) visit(f.geometry.coordinates);
      }
      return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
    },
    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "flatgeobuf", id);
    },
    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "flatgeobuf", id);
    },
  };
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset + length;
  while (end > offset && bytes[end - 1] === 0) end -= 1;
  let out = "";
  for (let i = offset; i < end; i += 1) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** Parse a LAS 1.4 + COPC VLR header directly from a `.copc.laz` file via HTTP Range (`bytes=0-1023`). */
export async function inspectCopcHeader(
  url: string,
  options: {
    readonly fetch?: typeof globalThis.fetch;
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
    readonly buffer?: ArrayBuffer | Uint8Array;
  } = {},
): Promise<CopcHeaderInfo> {
  let bytes: Uint8Array;
  if (options.buffer) {
    bytes = options.buffer instanceof Uint8Array ? options.buffer : new Uint8Array(options.buffer);
  } else {
    const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    const res = await fetchImpl(url, {
      headers: { Range: "bytes=0-1023", ...options.headers },
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
    bytes = new Uint8Array(await res.arrayBuffer());
  }

  if (bytes.byteLength < 227) {
    throw new HonuaValidationError("COPC/LAS header truncated (expected at least 227 bytes)");
  }
  const magic = readAscii(bytes, 0, 4);
  if (magic !== "LASF") {
    throw new HonuaValidationError(`Invalid LAS/COPC signature "${magic}" (expected "LASF")`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionMajor = bytes[24];
  const versionMinor = bytes[25];
  const headerSize = view.getUint16(94, true);
  const numberOfVlrs = view.getUint32(100, true);
  const pointDataFormat = bytes[104] & 0x3f;
  const legacyCount = view.getUint32(107, true);
  const maxX = view.getFloat64(179, true);
  const minX = view.getFloat64(187, true);
  const maxY = view.getFloat64(195, true);
  const minY = view.getFloat64(203, true);
  const maxZ = view.getFloat64(211, true);
  const minZ = view.getFloat64(219, true);
  const extCount =
    versionMajor === 1 && versionMinor >= 4 && bytes.byteLength >= 255 ? Number(view.getBigUint64(247, true)) : 0;
  const pointCount = extCount > 0 ? extCount : legacyCount;

  let copc: CopcVlrInfo | undefined;
  let offset = headerSize;
  for (let i = 0; i < numberOfVlrs && offset + 54 <= bytes.byteLength; i += 1) {
    const userId = readAscii(bytes, offset + 2, 16);
    const recordId = view.getUint16(offset + 18, true);
    const recLen = view.getUint16(offset + 20, true);
    const bodyStart = offset + 54;
    if (userId === "copc" && recordId === 1 && bodyStart + 56 <= bytes.byteLength) {
      copc = {
        center: [
          view.getFloat64(bodyStart, true),
          view.getFloat64(bodyStart + 8, true),
          view.getFloat64(bodyStart + 16, true),
        ],
        halfsize: view.getFloat64(bodyStart + 24, true),
        spacing: view.getFloat64(bodyStart + 32, true),
        rootHierarchyOffset: Number(view.getBigUint64(bodyStart + 40, true)),
        rootHierarchySize: Number(view.getBigUint64(bodyStart + 48, true)),
      };
      break;
    }
    offset = bodyStart + recLen;
  }

  return {
    url,
    version: `${versionMajor}.${versionMinor}`,
    pointCount,
    pointDataFormat,
    bbox: [minX, minY, maxX, maxY],
    zRange: [minZ, maxZ],
    isCopc: Boolean(copc),
    ...(copc ? { copc } : {}),
  };
}

async function openClassifiedAsset(
  asset: ClassifiedCloudNativeAsset,
  client?: HonuaClient | HonuaOptions,
  options: OpenLayerBundleOptions = {},
): Promise<HonuaSource<Record<string, unknown>> | ZarrStore> {
  const transport = resolveTransport(client, options);
  const mergedOpts: OpenOptions = {
    id: options.id ?? asset.key,
    headers: options.headers,
    signal: options.signal,
  };
  switch (asset.kind) {
    case "pmtiles":
      return createPMTilesSource(asset.href, transport, {
        ...mergedOpts,
        driver: options.drivers?.pmtiles ?? options.driver,
      });
    case "cog":
      return createCogSource(asset.href, transport, {
        ...mergedOpts,
        driver: options.drivers?.geotiff ?? options.driver,
      });
    case "geoparquet":
    case "parquet":
      return createGeoParquetSource(asset.href, transport, {
        ...mergedOpts,
        driver: options.drivers?.hyparquet ?? options.driver,
      });
    case "flatgeobuf":
      return openFlatGeobufSource(asset.href, {
        ...mergedOpts,
        fetch: transport.fetchImpl,
        driver: (options.drivers?.flatgeobuf ?? options.driver) as FlatGeobufDriverLike | undefined,
      });
    case "zarr":
      return openZarrStore(asset.href, {
        fetch: transport.fetchImpl,
        headers: options.headers,
        signal: options.signal,
      });
    case "geojson":
      return createRemoteFeatureSource(asset.href, "geojson", transport, mergedOpts);
    default:
      throw new HonuaCapabilityNotSupportedError(`openAsset(${asset.kind})`, asset.kind, asset.key);
  }
}

/** Open a unified hybrid `CloudNativeLayerBundle` pairing fast tiled visualization with analytical queries. */
export async function openLayerBundle<P extends Record<string, unknown> = Record<string, unknown>>(
  itemOrAssets:
    | ResolvedLayerBundle
    | StacNodeSummary
    | {
        readonly id?: string;
        readonly assets: readonly ClassifiedCloudNativeAsset[] | Readonly<Record<string, RawStacAsset>>;
      }
    | readonly ClassifiedCloudNativeAsset[],
  client?: HonuaClient | HonuaOptions,
  options: OpenLayerBundleOptions = {},
): Promise<CloudNativeLayerBundle<P>> {
  const resolved: ResolvedLayerBundle =
    "mode" in itemOrAssets && "visual" in itemOrAssets && "data" in itemOrAssets
      ? itemOrAssets
      : "assets" in itemOrAssets
        ? resolveLayerBundle(itemOrAssets.assets, options.baseUrl)
        : resolveLayerBundle(itemOrAssets, options.baseUrl);

  const visualSource = resolved.visual
    ? await openClassifiedAsset(resolved.visual, client, { ...options, id: resolved.visual.key })
    : null;
  const dataSource = resolved.data
    ? ((await openClassifiedAsset(resolved.data, client, { ...options, id: resolved.data.key })) as HonuaSource<P>)
    : null;

  const primaryHonua =
    dataSource ?? (visualSource && "query" in visualSource ? (visualSource as HonuaSource<P>) : null);
  const id =
    options.id ??
    ("id" in itemOrAssets && typeof itemOrAssets.id === "string" ? itemOrAssets.id : undefined) ??
    resolved.data?.key ??
    resolved.visual?.key ??
    "cloud-native-bundle";

  const renderProtocol =
    resolved.visual?.kind === "pmtiles" || resolved.visual?.kind === "cog" || resolved.visual?.kind === "zarr"
      ? resolved.visual.kind
      : null;

  const inspectFn = async (opts?: {
    readonly refresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<SourceMetadata> => {
    if (primaryHonua) return primaryHonua.inspect(opts);
    return {
      id,
      protocol: "stac",
      url: resolved.visual?.href ?? resolved.data?.href,
      fields: [],
      capabilities: {
        query: false,
        filter: false,
        spatialFilter: false,
        pagination: false,
        count: false,
        extent: false,
        edit: false,
        stream: false,
        vectorTiles: renderProtocol === "pmtiles",
        rasterTiles: renderProtocol === "cog" || renderProtocol === "zarr",
      },
    };
  };

  return {
    id,
    protocol: dataSource?.protocol ?? primaryHonua?.protocol ?? "stac",
    url: resolved.data?.href ?? resolved.visual?.href,
    mode: resolved.mode,
    visualAsset: resolved.visual,
    dataAsset: resolved.data,
    styleAsset: resolved.styleAsset,
    thumbnailAsset: resolved.thumbnailAsset,
    visualSource,
    dataSource,
    tileUrl: resolved.visual?.href ?? null,
    renderProtocol,
    ...(options.readme !== undefined ? { readme: options.readme } : {}),
    ...(options.agents !== undefined ? { agents: options.agents } : {}),
    ...(options.versions !== undefined ? { versions: options.versions } : {}),
    inspect: inspectFn,
    metadata: inspectFn,
    async query(query, opts) {
      if (!primaryHonua) throw new HonuaCapabilityNotSupportedError("query", "cloud-native", id);
      return primaryHonua.query(query, opts);
    },
    async count(query, opts) {
      if (!primaryHonua) throw new HonuaCapabilityNotSupportedError("count", "cloud-native", id);
      return primaryHonua.count(query, opts);
    },
    async extent(query, opts) {
      if (!primaryHonua) return null;
      return primaryHonua.extent(query, opts);
    },
    stream(opts) {
      if (!primaryHonua) throw new HonuaCapabilityNotSupportedError("stream", "cloud-native", id);
      return primaryHonua.stream(opts);
    },
    async applyEdits(edits, opts) {
      if (!primaryHonua) throw new HonuaCapabilityNotSupportedError("edit", "cloud-native", id);
      return primaryHonua.applyEdits(edits, opts);
    },
  };
}

async function fetchOptionalText(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  headers?: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const res = await fetchImpl(url, { headers, signal });
    if (!res.ok) return undefined;
    return await res.text();
  } catch {
    return undefined;
  }
}

/** Traverse a static STAC `catalog.json` / `collection.json` directly over HTTP with bbox pruning and companion docs. */
export async function openStaticCatalog(
  catalogUrl: string,
  options: StaticCatalogOptions = {},
): Promise<StaticCatalogHandle> {
  const cleanUrl = catalogUrl.trim();
  if (!cleanUrl) throw new HonuaValidationError("catalogUrl must not be empty");
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const maxDepth = options.maxDepth ?? 3;
  const maxItems = options.maxItems ?? 200;
  const includeDocs = options.includeDocs ?? true;

  const visited = new Set<string>();
  const collections: StacNodeSummary[] = [];
  const items: StacNodeSummary[] = [];
  const allAssets: ClassifiedCloudNativeAsset[] = [];

  async function fetchJson(url: string): Promise<{ doc: Record<string, unknown>; finalUrl: string }> {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json", ...options.headers },
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
    return { doc: (await res.json()) as Record<string, unknown>, finalUrl: res.url || url };
  }

  async function walk(url: string, depth: number, parentCollectionId?: string): Promise<StacNodeSummary | null> {
    if (visited.has(url) || depth > maxDepth || items.length >= maxItems) return null;
    visited.add(url);
    const { doc, finalUrl } = await fetchJson(url);
    const nodeType = (doc.type === "Feature" ? "Feature" : doc.type === "Collection" ? "Collection" : "Catalog") as
      | "Catalog"
      | "Collection"
      | "Feature";
    const bbox = extractNodeBBox(doc);
    if (options.bbox && bbox && !bboxesOverlap(options.bbox, bbox)) return null;

    const id = String(doc.id ?? finalUrl.split("/").pop() ?? "stac");
    const collectionId = nodeType === "Collection" ? id : parentCollectionId;
    const rawAssets = (doc.assets && typeof doc.assets === "object" ? doc.assets : {}) as Record<string, RawStacAsset>;
    const nodeAssets = normalizeAssetList(rawAssets, finalUrl, {
      itemId: nodeType === "Feature" ? id : undefined,
      collectionId,
    });
    allAssets.push(...nodeAssets);

    const summary: StacNodeSummary = {
      id,
      url: finalUrl,
      type: nodeType,
      title: typeof doc.title === "string" ? doc.title : undefined,
      description: typeof doc.description === "string" ? doc.description : undefined,
      bbox,
      assets: nodeAssets,
      raw: doc,
    };
    if (nodeType === "Collection") collections.push(summary);
    else if (nodeType === "Feature") items.push(summary);

    const links = Array.isArray(doc.links) ? (doc.links as Array<{ rel?: string; href?: string }>) : [];
    for (const link of links) {
      if (!link?.href || (link.rel !== "child" && link.rel !== "item")) continue;
      if (items.length >= maxItems) break;
      const childUrl = new URL(link.href, finalUrl).href;
      await walk(childUrl, depth + 1, collectionId);
    }
    return summary;
  }

  const root = await walk(cleanUrl, 0);
  const rootUrl = root?.url ?? cleanUrl;

  let readme: string | undefined;
  let agents: string | undefined;
  let versions: unknown;
  if (includeDocs) {
    const [rTxt, aTxt, vTxt] = await Promise.all([
      fetchOptionalText(fetchImpl, new URL("README.md", rootUrl).href, options.headers, options.signal),
      fetchOptionalText(fetchImpl, new URL("AGENTS.md", rootUrl).href, options.headers, options.signal),
      fetchOptionalText(fetchImpl, new URL("versions.json", rootUrl).href, options.headers, options.signal),
    ]);
    readme = rTxt;
    agents = aTxt;
    if (vTxt) {
      try {
        versions = JSON.parse(vTxt);
      } catch {
        versions = vTxt;
      }
    }
  }

  return {
    url: rootUrl,
    id: root?.id ?? "catalog",
    title: root?.title,
    description: root?.description,
    ...(readme !== undefined ? { readme } : {}),
    ...(agents !== undefined ? { agents } : {}),
    ...(versions !== undefined ? { versions } : {}),
    collections,
    items,
    assets: allAssets,
    openAsset(asset, client, openOpts) {
      return openClassifiedAsset(asset, client, {
        ...openOpts,
        fetch: options.fetch,
        headers: { ...options.headers, ...openOpts?.headers },
      });
    },
    openBundle(itemOrCollection, client, bundleOpts) {
      return openLayerBundle(itemOrCollection, client, {
        ...bundleOpts,
        baseUrl: "url" in itemOrCollection ? itemOrCollection.url : rootUrl,
        fetch: options.fetch,
        headers: { ...options.headers, ...bundleOpts?.headers },
        readme,
        agents,
        versions,
      });
    },
  };
}

/**
 * Open a Honua Server cloud-native export bundle via `/api/v1/exports/{exportId}/current.json`
 * (or pinned `/{version}/collection.json`), following redirects and forwarding client auth headers.
 */
export async function openHonuaExport<P extends Record<string, unknown> = Record<string, unknown>>(
  client: HonuaClient | HonuaOptions,
  exportId: string,
  options: OpenHonuaExportOptions = {},
): Promise<CloudNativeLayerBundle<P>> {
  const cleanId = exportId.trim();
  if (!cleanId) throw new HonuaValidationError("exportId must be a non-empty string");
  const transport = resolveTransport(client);
  const path = options.version
    ? `/api/v1/exports/${encodeURIComponent(cleanId)}/${encodeURIComponent(options.version)}/collection.json`
    : `/api/v1/exports/${encodeURIComponent(cleanId)}/current.json`;

  const response = await transport.request(path, {
    method: "GET",
    headers: { Accept: "application/json", ...options.headers },
    signal: options.signal,
  });
  const finalUrl = response.url || transport.resolveUrl(path);
  const doc = (await response.json()) as Record<string, unknown>;
  const rawAssets = (doc.assets && typeof doc.assets === "object" ? doc.assets : {}) as Record<string, RawStacAsset>;
  const bundleSpec = resolveLayerBundle(rawAssets, finalUrl);

  let readme: string | undefined;
  let agents: string | undefined;
  if (options.includeDocs !== false) {
    const authHeaders = await transport.buildHeaders(options.headers);
    [readme, agents] = await Promise.all([
      fetchOptionalText(transport.fetchImpl, new URL("README.md", finalUrl).href, authHeaders, options.signal),
      fetchOptionalText(transport.fetchImpl, new URL("AGENTS.md", finalUrl).href, authHeaders, options.signal),
    ]);
  }

  return openLayerBundle<P>(bundleSpec, client, {
    id: typeof doc.id === "string" ? doc.id : cleanId,
    baseUrl: finalUrl,
    headers: options.headers,
    signal: options.signal,
    readme,
    agents,
    drivers: options.drivers,
  });
}
