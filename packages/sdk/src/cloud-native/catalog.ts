import type { BBox } from "geojson";
import { HonuaValidationError, assertNotAborted } from "../errors.js";
import { type HttpTransport, clientTransport } from "../http.js";
import { parseBody, readReply, readReplyText, rejectFailure } from "../server-reply.js";
import type { HonuaClient } from "../types.js";
import { normalizeAssetList, openClassifiedAsset, openLayerBundleOver, resolveLayerBundle } from "./bundle.js";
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

/** A box whose west side is east of its east side crosses the 180th meridian and covers two ranges. */
const longitudes = (west: number, east: number): readonly (readonly [number, number])[] =>
  west <= east
    ? [[west, east]]
    : [
        [west, 180],
        [-180, east],
      ];

function bboxesOverlap(a: BBox, b: BBox): boolean {
  const a2 = normalizeBBox2D(a);
  const b2 = normalizeBBox2D(b);
  if (!a2 || !b2) return true;
  if (a2[3] < b2[1] || a2[1] > b2[3]) return false;
  const others = longitudes(b2[0], b2[2]);
  return longitudes(a2[0], a2[2]).some(([west, east]) => others.some((other) => west <= other[1] && east >= other[0]));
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
  transport: HttpTransport,
  url: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    return await transport.request(url, { signal }, async (response, request) => {
      const text = await readReplyText(response, request);
      await rejectFailure(parseBody(text), request);
      return text;
    });
  } catch {
    assertNotAborted(signal);
    return undefined;
  }
}

interface CatalogWalkState {
  readonly transport: HttpTransport;
  readonly options: StaticCatalogOptions;
  readonly maxDepth: number;
  readonly maxItems: number;
  readonly maxDocuments: number;
  readonly visited: Set<string>;
  readonly collections: StacNodeSummary[];
  readonly items: StacNodeSummary[];
  readonly allAssets: ClassifiedCloudNativeAsset[];
  /** Links that a limit kept from being followed. */
  readonly leftOut: string[];
}

async function fetchStacNode(
  { transport, options }: Pick<CatalogWalkState, "transport"> & { readonly options: { readonly signal?: AbortSignal } },
  url: string,
): Promise<{ doc: Record<string, unknown>; finalUrl: string }> {
  const request = { headers: { Accept: "application/json" }, signal: options.signal };
  return transport.request(url, request, async (response, context) => ({
    doc: await readReply<Record<string, unknown>>(response, context),
    finalUrl: response.url || url,
  }));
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
    const linked = new URL(link.href, finalUrl).href;
    if (state.visited.has(linked)) continue;
    if (
      ctx.depth >= state.maxDepth ||
      state.items.length >= state.maxItems ||
      state.visited.size >= state.maxDocuments
    ) {
      state.leftOut.push(linked);
      break;
    }
    await walkStacCatalog(state, linked, {
      depth: ctx.depth + 1,
      parentCollectionId: collectionId,
    });
  }
  return summary;
}

async function loadCompanionDocs(
  { transport, options }: CatalogWalkState,
  rootUrl: string,
): Promise<{ readonly readme?: string; readonly agents?: string; readonly versions?: unknown }> {
  if (options.includeDocs === false) return {};
  const [readme, agents, vTxt] = await Promise.all([
    fetchOptionalText(transport, new URL("README.md", rootUrl).href, options.signal),
    fetchOptionalText(transport, new URL("AGENTS.md", rootUrl).href, options.signal),
    fetchOptionalText(transport, new URL("versions.json", rootUrl).href, options.signal),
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

interface CatalogDocuments {
  readonly rootUrl: string;
  readonly docs: { readonly readme?: string; readonly agents?: string; readonly versions?: unknown };
}

function buildStaticCatalogHandle(
  root: StacNodeSummary | null,
  state: CatalogWalkState,
  meta: CatalogDocuments,
): StaticCatalogHandle {
  const { rootUrl, docs } = meta;
  const { transport } = state;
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
    truncated: state.leftOut.length > 0,
    openAsset: (asset, openOpts) => openClassifiedAsset(asset, transport, openOpts),
    openBundle: (itemOrCollection, bundleOpts) => {
      const baseUrl = "url" in itemOrCollection ? itemOrCollection.url : rootUrl;
      return openLayerBundleOver(transport, itemOrCollection, { ...bundleOpts, baseUrl, ...docs });
    },
  };
}

/** A catalog can link to new documents without end. */
const DEFAULT_MAX_DOCUMENTS = 1_000;

/**
 * Read a static STAC `catalog.json` or `collection.json` and the documents it links to, one after another. It stops
 * after 1,000 documents, or `maxDocuments`, and `truncated` says whether a limit left something out. For a large catalog
 * set `bbox`, `maxItems` or `maxDepth` too.
 */
export async function openStaticCatalog(
  client: HonuaClient,
  catalogUrl: string,
  options: StaticCatalogOptions = {},
): Promise<StaticCatalogHandle> {
  const cleanUrl = catalogUrl.trim();
  if (!cleanUrl) throw new HonuaValidationError("catalogUrl must not be empty");
  const state: CatalogWalkState = {
    transport: clientTransport(client),
    options,
    maxDepth: options.maxDepth ?? Number.POSITIVE_INFINITY,
    maxItems: options.maxItems ?? Number.POSITIVE_INFINITY,
    maxDocuments: options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS,
    visited: new Set(),
    collections: [],
    items: [],
    allAssets: [],
    leftOut: [],
  };
  const root = await walkStacCatalog(state, cleanUrl, { depth: 0 });
  const rootUrl = root?.url ?? cleanUrl;
  const docs = await loadCompanionDocs(state, rootUrl);
  return buildStaticCatalogHandle(root, state, { rootUrl, docs });
}

async function fetchExportDocs(
  transport: HttpTransport,
  finalUrl: string,
  { includeDocs, signal }: OpenHonuaExportOptions,
): Promise<{ readonly readme?: string; readonly agents?: string }> {
  if (includeDocs === false) return {};
  const [readme, agents] = await Promise.all([
    fetchOptionalText(transport, new URL("README.md", finalUrl).href, signal),
    fetchOptionalText(transport, new URL("AGENTS.md", finalUrl).href, signal),
  ]);
  return { readme, agents };
}

/**
 * Open a Honua Server cloud-native export bundle via `/api/v1/exports/{exportId}/current.json`
 * (or pinned `/{version}/collection.json`), following redirects through the client.
 */
export async function openHonuaExport<P extends Record<string, unknown> = Record<string, unknown>>(
  client: HonuaClient,
  exportId: string,
  options: OpenHonuaExportOptions = {},
): Promise<CloudNativeLayerBundle<P>> {
  const cleanId = exportId.trim();
  if (!cleanId) throw new HonuaValidationError("exportId must be a non-empty string");
  const transport = clientTransport(client);
  const path = options.version
    ? `/api/v1/exports/${encodeURIComponent(cleanId)}/${encodeURIComponent(options.version)}/collection.json`
    : `/api/v1/exports/${encodeURIComponent(cleanId)}/current.json`;
  const { signal, drivers } = options;
  const { doc, finalUrl } = await fetchStacNode({ transport, options }, transport.resolveUrl(path));
  const rawAssets = (doc.assets && typeof doc.assets === "object" ? doc.assets : {}) as Record<string, RawStacAsset>;
  const { readme, agents } = await fetchExportDocs(transport, finalUrl, options);
  const id = typeof doc.id === "string" ? doc.id : cleanId;
  return openLayerBundleOver<P>(transport, resolveLayerBundle(rawAssets, finalUrl), {
    id,
    baseUrl: finalUrl,
    signal,
    readme,
    agents,
    drivers,
  });
}
