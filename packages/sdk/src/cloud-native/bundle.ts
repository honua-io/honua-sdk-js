import { createCogSource } from "../cog-source.js";
import { headersWithinOrigin } from "../credential-scope.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { createRemoteFeatureSource } from "../feature-source.js";
import { createGeoParquetSource } from "../geoparquet.js";
import { CLIENT_TRANSPORTS, type HttpTransport, createHttpTransport, createSingleAttemptTransport } from "../http.js";
import { createPMTilesSource } from "../pmtiles.js";
import type { HonuaClient, HonuaOptions, HonuaSource, OpenOptions, SourceMetadata } from "../types.js";
import { type ZarrStore, openZarrStoreOver } from "../zarr/store.js";
import { createFlatGeobufSource } from "./flatgeobuf.js";
import type {
  ClassifiedCloudNativeAsset,
  CloudNativeAssetKind,
  CloudNativeLayerBundle,
  FlatGeobufDriverLike,
  LayerBundleMode,
  OpenLayerBundleOptions,
  RawStacAsset,
  ResolvedLayerBundle,
  StacNodeSummary,
} from "./types.js";

function classifyByExtensionOrMime(cleanPath: string, mime: string, roleSet: Set<string>): CloudNativeAssetKind {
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
  return "unknown";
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
  const primary = classifyByExtensionOrMime(cleanPath, mime, roleSet);
  if (primary !== "unknown") return primary;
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
  return cleanPath.endsWith(".geojson") || mime.includes("geo+json") ? "geojson" : "unknown";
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

export function normalizeAssetList(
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

export function resolveCloudNativeTransport(
  client: HonuaClient | HonuaOptions | undefined,
  fetchImpl?: typeof globalThis.fetch,
): HttpTransport {
  if (!client) return createSingleAttemptTransport({ fetch: fetchImpl });
  return CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
}

export async function openClassifiedAsset(
  asset: ClassifiedCloudNativeAsset,
  client?: HonuaClient | HonuaOptions,
  options: OpenLayerBundleOptions = {},
): Promise<HonuaSource<Record<string, unknown>> | ZarrStore> {
  const transport = resolveCloudNativeTransport(client, options.fetch);
  const mergedOpts: OpenOptions = { id: options.id ?? asset.key, headers: options.headers, signal: options.signal };
  const driver = options.driver;
  switch (asset.kind) {
    case "pmtiles":
      return createPMTilesSource(asset.href, transport, { ...mergedOpts, driver: options.drivers?.pmtiles ?? driver });
    case "cog":
      return createCogSource(asset.href, transport, { ...mergedOpts, driver: options.drivers?.geotiff ?? driver });
    case "geoparquet":
    case "parquet":
      return createGeoParquetSource(asset.href, transport, {
        ...mergedOpts,
        driver: options.drivers?.hyparquet ?? driver,
      });
    case "flatgeobuf":
      return createFlatGeobufSource(asset.href, client && transport, {
        ...mergedOpts,
        fetch: options.fetch,
        driver: (options.drivers?.flatgeobuf ?? driver) as FlatGeobufDriverLike | undefined,
      });
    case "zarr":
      return openZarrStoreOver(transport, asset.href, options);
    case "geojson":
      return createRemoteFeatureSource(asset.href, transport, { ...mergedOpts, protocol: "geojson" });
    default:
      throw new HonuaCapabilityNotSupportedError(`openAsset(${asset.kind})`, asset.kind, asset.key);
  }
}

function buildFallbackMetadata(
  id: string,
  resolved: ResolvedLayerBundle,
  renderProtocol: "pmtiles" | "cog" | "zarr" | null,
): SourceMetadata {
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
}

function buildBundleOps<P extends Record<string, unknown>>(
  id: string,
  primaryHonua: HonuaSource<P> | null,
  inspectFn: (opts?: { readonly refresh?: boolean; readonly signal?: AbortSignal }) => Promise<SourceMetadata>,
) {
  const unsupported = (cap: string) => new HonuaCapabilityNotSupportedError(cap, "cloud-native", id);
  return {
    inspect: inspectFn,
    metadata: inspectFn,
    query: (q?: Parameters<HonuaSource<P>["query"]>[0], opts?: Parameters<HonuaSource<P>["query"]>[1]) =>
      primaryHonua ? primaryHonua.query(q, opts) : Promise.reject(unsupported("query")),
    count: (q?: Parameters<HonuaSource<P>["count"]>[0], opts?: Parameters<HonuaSource<P>["count"]>[1]) =>
      primaryHonua ? primaryHonua.count(q, opts) : Promise.reject(unsupported("count")),
    extent: (q?: Parameters<HonuaSource<P>["extent"]>[0], opts?: Parameters<HonuaSource<P>["extent"]>[1]) =>
      primaryHonua ? primaryHonua.extent(q, opts) : Promise.resolve(null),
    stream: (opts?: Parameters<HonuaSource<P>["stream"]>[0]) => {
      if (!primaryHonua) throw unsupported("stream");
      return primaryHonua.stream(opts);
    },
    applyEdits: (
      edits: Parameters<HonuaSource<P>["applyEdits"]>[0],
      opts?: Parameters<HonuaSource<P>["applyEdits"]>[1],
    ) => (primaryHonua ? primaryHonua.applyEdits(edits, opts) : Promise.reject(unsupported("edit"))),
  };
}

function buildBundleSource<P extends Record<string, unknown>>(
  resolved: ResolvedLayerBundle,
  opened: {
    readonly id: string;
    readonly visualSource: HonuaSource<Record<string, unknown>> | ZarrStore | null;
    readonly dataSource: HonuaSource<P> | null;
    readonly primaryHonua: HonuaSource<P> | null;
    readonly renderProtocol: "pmtiles" | "cog" | "zarr" | null;
  },
  options: OpenLayerBundleOptions,
): CloudNativeLayerBundle<P> {
  const { id, primaryHonua, renderProtocol } = opened;
  const inspectFn = (opts?: { readonly refresh?: boolean; readonly signal?: AbortSignal }) =>
    primaryHonua ? primaryHonua.inspect(opts) : Promise.resolve(buildFallbackMetadata(id, resolved, renderProtocol));
  return {
    id,
    protocol: opened.dataSource?.protocol ?? primaryHonua?.protocol ?? "stac",
    url: resolved.data?.href ?? resolved.visual?.href,
    mode: resolved.mode,
    visualAsset: resolved.visual,
    dataAsset: resolved.data,
    styleAsset: resolved.styleAsset,
    thumbnailAsset: resolved.thumbnailAsset,
    visualSource: opened.visualSource,
    dataSource: opened.dataSource,
    tileUrl: resolved.visual?.href ?? null,
    renderProtocol,
    ...(options.readme !== undefined ? { readme: options.readme } : {}),
    ...(options.agents !== undefined ? { agents: options.agents } : {}),
    ...(options.versions !== undefined ? { versions: options.versions } : {}),
    ...buildBundleOps(id, primaryHonua, inspectFn),
  };
}

type LayerBundleInput =
  | ResolvedLayerBundle
  | StacNodeSummary
  | {
      readonly id?: string;
      readonly assets: readonly ClassifiedCloudNativeAsset[] | Readonly<Record<string, RawStacAsset>>;
    }
  | readonly ClassifiedCloudNativeAsset[];

function resolveBundleInput(itemOrAssets: LayerBundleInput, baseUrl?: string): ResolvedLayerBundle {
  if ("mode" in itemOrAssets && "visual" in itemOrAssets && "data" in itemOrAssets) return itemOrAssets;
  return resolveLayerBundle("assets" in itemOrAssets ? itemOrAssets.assets : itemOrAssets, baseUrl);
}

export type SourceHeaders = OpenLayerBundleOptions["headers"];

export interface LayerBundleAccess {
  readonly client?: HonuaClient | HonuaOptions;
  /** Caller headers for one asset address. */
  headersFor(href: string): SourceHeaders;
}

/** Open a unified hybrid `CloudNativeLayerBundle` pairing fast tiled visualization with analytical queries. */
export async function openLayerBundle<P extends Record<string, unknown> = Record<string, unknown>>(
  itemOrAssets: LayerBundleInput,
  client?: HonuaClient | HonuaOptions,
  options: OpenLayerBundleOptions = {},
): Promise<CloudNativeLayerBundle<P>> {
  const resolved = resolveBundleInput(itemOrAssets, options.baseUrl);
  const documentUrl = options.baseUrl ?? ("url" in itemOrAssets ? itemOrAssets.url : undefined);
  const headersOwner = documentUrl ?? resolved.data?.href ?? resolved.visual?.href ?? "";
  return openLayerBundleWithAccess<P>(itemOrAssets, options, {
    client,
    headersFor: (href) => headersWithinOrigin(options.headers, headersOwner, href),
  });
}

export async function openLayerBundleWithAccess<P extends Record<string, unknown>>(
  itemOrAssets: LayerBundleInput,
  options: OpenLayerBundleOptions,
  { client, headersFor }: LayerBundleAccess,
): Promise<CloudNativeLayerBundle<P>> {
  const openAsset = (asset: ClassifiedCloudNativeAsset) =>
    openClassifiedAsset(asset, client, { ...options, id: asset.key, headers: headersFor(asset.href) });
  const resolved = resolveBundleInput(itemOrAssets, options.baseUrl);
  const visualSource = resolved.visual ? await openAsset(resolved.visual) : null;
  const dataSource = resolved.data ? ((await openAsset(resolved.data)) as HonuaSource<P>) : null;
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
  return buildBundleSource(resolved, { id, visualSource, dataSource, primaryHonua, renderProtocol }, options);
}
