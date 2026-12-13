import type { BBox } from "geojson";
import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import type { HonuaClient, HonuaOptions } from "../types.js";
import {
  normalizeAssetList,
  openClassifiedAsset,
  openLayerBundle,
  resolveCloudNativeTransport,
  resolveLayerBundle,
} from "./bundle.js";
import type {
  ClassifiedCloudNativeAsset,
  CloudNativeLayerBundle,
  OpenHonuaExportOptions,
  RawStacAsset,
  StacNodeSummary,
  StaticCatalogHandle,
  StaticCatalogOptions,
} from "./types.js";

function normalizeBBox2D(raw: readonly unknown[]): readonly [number, number, number, number] | undefined {
  if (raw.length >= 6) {
    return [Number(raw[0]), Number(raw[1]), Number(raw[3]), Number(raw[4])];
  }
  if (raw.length >= 4) {
    return [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])];
  }
  return undefined;
}

function bboxesOverlap(a: BBox, b: BBox): boolean {
  const a2 = normalizeBBox2D(a);
  const b2 = normalizeBBox2D(b);
  if (!a2 || !b2) return true;
  return !(a2[2] < b2[0] || a2[0] > b2[2] || a2[3] < b2[1] || a2[1] > b2[3]);
}

function extractNodeBBox(doc: Record<string, unknown>): BBox | undefined {
  if (Array.isArray(doc.bbox)) {
    const normalized = normalizeBBox2D(doc.bbox);
    if (normalized) return [...normalized];
  }
  const spatial = (doc.extent as { spatial?: { bbox?: unknown[] } } | undefined)?.spatial?.bbox;
  if (Array.isArray(spatial) && Array.isArray(spatial[0])) {
    const normalized = normalizeBBox2D(spatial[0]);
    if (normalized) return [...normalized];
  }
  return undefined;
}

async function fetchOptionalText(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  options?: { readonly headers?: Readonly<Record<string, string>>; readonly signal?: AbortSignal },
): Promise<string | undefined> {
  try {
    const res = await fetchImpl(url, { headers: options?.headers, signal: options?.signal });
    if (!res.ok) return undefined;
    return await res.text();
  } catch {
    return undefined;
  }
}

interface CatalogWalkState {
  readonly fetchImpl: typeof globalThis.fetch;
  readonly options: StaticCatalogOptions;
  readonly maxDepth: number;
  readonly maxItems: number;
  readonly visited: Set<string>;
  readonly collections: StacNodeSummary[];
  readonly items: StacNodeSummary[];
  readonly allAssets: ClassifiedCloudNativeAsset[];
}

async function fetchStacNode(
  state: CatalogWalkState,
  url: string,
): Promise<{ doc: Record<string, unknown>; finalUrl: string }> {
  const res = await state.fetchImpl(url, {
    headers: { Accept: "application/json", ...state.options.headers },
    signal: state.options.signal,
  });
  if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
  return { doc: (await res.json()) as Record<string, unknown>, finalUrl: res.url || url };
}

function buildNodeSummary(
  doc: Record<string, unknown>,
  finalUrl: string,
  parentCollectionId?: string,
): { readonly summary: StacNodeSummary; readonly collectionId?: string } {
  const nodeType = (doc.type === "Feature" ? "Feature" : doc.type === "Collection" ? "Collection" : "Catalog") as
    | "Catalog"
    | "Collection"
    | "Feature";
  const id = String(doc.id ?? finalUrl.split("/").pop() ?? "stac");
  const collectionId = nodeType === "Collection" ? id : parentCollectionId;
  const rawAssets = (doc.assets && typeof doc.assets === "object" ? doc.assets : {}) as Record<string, RawStacAsset>;
  const nodeAssets = normalizeAssetList(rawAssets, finalUrl, {
    itemId: nodeType === "Feature" ? id : undefined,
    collectionId,
  });
  return {
    collectionId,
    summary: {
      id,
      url: finalUrl,
      type: nodeType,
      title: typeof doc.title === "string" ? doc.title : undefined,
      description: typeof doc.description === "string" ? doc.description : undefined,
      bbox: extractNodeBBox(doc),
      assets: nodeAssets,
      raw: doc,
    },
  };
}

async function walkStacCatalog(
  state: CatalogWalkState,
  url: string,
  ctx: { readonly depth: number; readonly parentCollectionId?: string },
): Promise<StacNodeSummary | null> {
  if (state.visited.has(url) || ctx.depth > state.maxDepth || state.items.length >= state.maxItems) return null;
  state.visited.add(url);
  const { doc, finalUrl } = await fetchStacNode(state, url);
  const { summary, collectionId } = buildNodeSummary(doc, finalUrl, ctx.parentCollectionId);
  if (state.options.bbox && summary.bbox && !bboxesOverlap(state.options.bbox, summary.bbox)) return null;

  state.allAssets.push(...summary.assets);
  if (summary.type === "Collection") state.collections.push(summary);
  else if (summary.type === "Feature") state.items.push(summary);

  const links = Array.isArray(doc.links) ? (doc.links as Array<{ rel?: string; href?: string }>) : [];
  for (const link of links) {
    if (!link?.href || (link.rel !== "child" && link.rel !== "item")) continue;
    if (state.items.length >= state.maxItems) break;
    await walkStacCatalog(state, new URL(link.href, finalUrl).href, {
      depth: ctx.depth + 1,
      parentCollectionId: collectionId,
    });
  }
  return summary;
}

async function loadCompanionDocs(
  fetchImpl: typeof globalThis.fetch,
  rootUrl: string,
  options: StaticCatalogOptions,
): Promise<{ readonly readme?: string; readonly agents?: string; readonly versions?: unknown }> {
  if (options.includeDocs === false) return {};
  const reqOpts = { headers: options.headers, signal: options.signal };
  const [readme, agents, vTxt] = await Promise.all([
    fetchOptionalText(fetchImpl, new URL("README.md", rootUrl).href, reqOpts),
    fetchOptionalText(fetchImpl, new URL("AGENTS.md", rootUrl).href, reqOpts),
    fetchOptionalText(fetchImpl, new URL("versions.json", rootUrl).href, reqOpts),
  ]);
  let versions: unknown;
  if (vTxt) {
    try {
      versions = JSON.parse(vTxt);
    } catch {
      versions = vTxt;
    }
  }
  return { readme, agents, versions };
}

function buildStaticCatalogHandle(
  root: StacNodeSummary | null,
  state: CatalogWalkState,
  meta: {
    readonly rootUrl: string;
    readonly docs: { readonly readme?: string; readonly agents?: string; readonly versions?: unknown };
  },
): StaticCatalogHandle {
  const { rootUrl, docs } = meta;
  return {
    url: rootUrl,
    id: root?.id ?? "catalog",
    title: root?.title,
    description: root?.description,
    ...(docs.readme !== undefined ? { readme: docs.readme } : {}),
    ...(docs.agents !== undefined ? { agents: docs.agents } : {}),
    ...(docs.versions !== undefined ? { versions: docs.versions } : {}),
    collections: state.collections,
    items: state.items,
    assets: state.allAssets,
    openAsset: (asset, client, openOpts) =>
      openClassifiedAsset(asset, client, {
        ...openOpts,
        fetch: state.options.fetch,
        headers: { ...state.options.headers, ...openOpts?.headers },
      }),
    openBundle: (itemOrCollection, client, bundleOpts) =>
      openLayerBundle(itemOrCollection, client, {
        ...bundleOpts,
        baseUrl: "url" in itemOrCollection ? itemOrCollection.url : rootUrl,
        fetch: state.options.fetch,
        headers: { ...state.options.headers, ...bundleOpts?.headers },
        readme: docs.readme,
        agents: docs.agents,
        versions: docs.versions,
      }),
  };
}

/** Traverse a static STAC `catalog.json` / `collection.json` directly over HTTP with bbox pruning and companion docs. */
export async function openStaticCatalog(
  catalogUrl: string,
  options: StaticCatalogOptions = {},
): Promise<StaticCatalogHandle> {
  const cleanUrl = catalogUrl.trim();
  if (!cleanUrl) throw new HonuaValidationError("catalogUrl must not be empty");
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const state: CatalogWalkState = {
    fetchImpl,
    options,
    maxDepth: options.maxDepth ?? 3,
    maxItems: options.maxItems ?? 200,
    visited: new Set(),
    collections: [],
    items: [],
    allAssets: [],
  };
  const root = await walkStacCatalog(state, cleanUrl, { depth: 0 });
  const rootUrl = root?.url ?? cleanUrl;
  const docs = await loadCompanionDocs(fetchImpl, rootUrl, options);
  return buildStaticCatalogHandle(root, state, { rootUrl, docs });
}

async function fetchExportDocs(
  transport: ReturnType<typeof resolveCloudNativeTransport>,
  finalUrl: string,
  options: OpenHonuaExportOptions,
): Promise<{ readonly readme?: string; readonly agents?: string }> {
  if (options.includeDocs === false) return {};
  const headers = await transport.buildHeaders(options.headers);
  const req = { headers, signal: options.signal };
  const [readme, agents] = await Promise.all([
    fetchOptionalText(transport.fetchImpl, new URL("README.md", finalUrl).href, req),
    fetchOptionalText(transport.fetchImpl, new URL("AGENTS.md", finalUrl).href, req),
  ]);
  return { readme, agents };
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
  const transport = resolveCloudNativeTransport(client);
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
  const { readme, agents } = await fetchExportDocs(transport, finalUrl, options);
  return openLayerBundle<P>(resolveLayerBundle(rawAssets, finalUrl), client, {
    id: typeof doc.id === "string" ? doc.id : cleanId,
    baseUrl: finalUrl,
    headers: options.headers,
    signal: options.signal,
    readme,
    agents,
    drivers: options.drivers,
  });
}
