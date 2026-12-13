import type { BBox, Feature } from "geojson";
import type { HonuaClient, HonuaOptions, HonuaSource, OpenOptions, SourceMetadata } from "../types.js";
import type { ZarrStore } from "../zarr/index.js";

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
    input: string | ReadableStream<Uint8Array> | Uint8Array,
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
