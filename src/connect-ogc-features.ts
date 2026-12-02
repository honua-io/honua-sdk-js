import { HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION } from "./connect-constants.js";
import { unavailableSourceSchemaState } from "./connect-schema.js";
import type {
  ConnectDiscoverySnapshot,
  ConnectDiscoverySourceSnapshot,
  ConnectOptions,
  ConnectSourceSchemaProjection,
} from "./connect.js";
import type { DiscoveryCacheIdentity, DiscoveryCapabilityEvidence, DiscoveryProvenance } from "./contract/discovery.js";
import type { HonuaMetadataRequestOptions } from "./core/cache-state.js";
import type { HonuaClient } from "./core/client.js";
import { HonuaAbortError, HonuaDiscoveryError } from "./core/errors.js";
import { negotiateOgcCapabilities } from "./core/ogc-conformance.js";
import { findOgcLink, ogcApiFeaturesLayout } from "./core/ogc-endpoint-layout.js";
import type {
  HonuaOgcCollectionSummary,
  HonuaOgcCollectionsResponse,
  HonuaOgcLandingResponse,
  OgcEndpointLayout,
} from "./core/types.js";

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new HonuaAbortError("Connection discovery was aborted.", { cause: signal.reason });
}

export function selectOgcCollections(
  response: HonuaOgcCollectionsResponse,
  collectionId: string | undefined,
  family = "OGC API Features",
): readonly HonuaOgcCollectionSummary[] {
  if (!Array.isArray(response.collections) || response.collections.length === 0) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${family} discovery returned no collections.`);
  }
  const seen = new Set<string>();
  for (const collection of response.collections) {
    if (typeof collection.id !== "string" || collection.id.length === 0 || seen.has(collection.id)) {
      throw new HonuaDiscoveryError(
        "invalid-endpoint",
        "OGC collection identifiers must be unique non-empty strings.",
        { collectionId: collection.id },
      );
    }
    seen.add(collection.id);
  }
  if (!collectionId) return response.collections;
  const selected = response.collections.find((collection) => collection.id === collectionId);
  if (!selected) {
    throw new HonuaDiscoveryError("ambiguous-source", `Collection "${collectionId}" was not advertised.`, {
      collectionId,
      sourceIds: response.collections.map((collection) => collection.id),
    });
  }
  return [selected];
}

export interface DiscoverOgcFeaturesInput {
  readonly client: HonuaClient;
  readonly identity: DiscoveryCacheIdentity;
  readonly options: ConnectOptions;
  readonly sourceSchemaProjection?: ConnectSourceSchemaProjection;
}

export async function discoverOgcFeaturesSnapshot(input: DiscoverOgcFeaturesInput): Promise<ConnectDiscoverySnapshot> {
  const { client, identity, options, sourceSchemaProjection } = input;
  const request: HonuaMetadataRequestOptions = {
    ...options.metadata,
    ...(options.signal ? { signal: options.signal } : {}),
    refresh: options.refresh === true,
  };
  const landing = await client.getOgcFeaturesLanding({ ...request, layout: layoutFromEndpoint(identity.endpoint) });
  const layout = layoutFromLanding(identity.endpoint, landing);
  const [conformance, collections] = await Promise.all([
    client.getOgcFeaturesConformance({ ...request, layout }),
    client.listOgcCollections({ ...request, layout }),
  ]);
  throwIfAborted(options.signal);

  const selected = selectOgcCollections(collections, options.collectionId);
  const retrievedAt = new Date().toISOString();
  const provenance = metadataProvenance(layout, retrievedAt, [landing, conformance, collections]);
  const advertised = [...negotiateOgcCapabilities("ogc-features", conformance)];
  const evidence: readonly DiscoveryCapabilityEvidence[] = Object.freeze([
    Object.freeze({ kind: "metadata" as const, capabilities: Object.freeze(advertised), provenance }),
  ]);
  const sources = buildOgcFeatureSources({
    endpoint: identity.endpoint,
    selected,
    retrievedAt,
    sourceSchemaProjection,
  });
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "ogc-features",
    retrievedAt,
    evidence,
    sources,
  });
}

function buildOgcFeatureSources(input: {
  readonly endpoint: string;
  readonly selected: readonly HonuaOgcCollectionSummary[];
  readonly retrievedAt: string;
  readonly sourceSchemaProjection: ConnectSourceSchemaProjection | undefined;
}): readonly ConnectDiscoverySourceSnapshot[] {
  const { endpoint, selected, retrievedAt, sourceSchemaProjection } = input;
  if (!sourceSchemaProjection) {
    return Object.freeze(selected.map((source) => discoveredOgcSourceSnapshot(endpoint, source)));
  }
  return Object.freeze(
    selected.map((source) =>
      Object.freeze({
        ...discoveredOgcSourceSnapshot(endpoint, source),
        schemaV2State: unavailableSourceSchemaState(
          { protocol: "ogc-features", source: endpoint, observedAt: retrievedAt },
          "OGC API Features collection metadata does not advertise a feature-field schema.",
        ),
      }),
    ),
  );
}

function layoutFromEndpoint(endpoint: string): OgcEndpointLayout {
  const root = endpoint.replace(/\/+$/, "");
  return ogcApiFeaturesLayout({
    landingUrl: root,
    collectionsUrl: `${root}/collections`,
    conformanceUrl: `${root}/conformance`,
  });
}

function layoutFromLanding(endpoint: string, landing: HonuaOgcLandingResponse): OgcEndpointLayout {
  const root = endpoint.replace(/\/+$/, "");
  return ogcApiFeaturesLayout({
    landingUrl: root,
    collectionsUrl: resolveAdvertisedUrl(findOgcLink(landing.links, "data"), root, "collections"),
    conformanceUrl: resolveAdvertisedUrl(findOgcLink(landing.links, "conformance"), root, "conformance"),
  });
}

function resolveAdvertisedUrl(href: string | undefined, endpoint: string, fallback: string): string {
  if (!href) return `${endpoint}/${fallback}`;
  try {
    const resolved = new URL(href, endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
    if (resolved.username || resolved.password) {
      throw new HonuaDiscoveryError("invalid-endpoint", `OGC ${fallback} links must not contain credentials.`);
    }
    const queryNames = [...resolved.searchParams.keys()].map((name) => name.toLowerCase());
    if (queryNames.some((name) => name !== "f" && name !== "format")) {
      throw new HonuaDiscoveryError(
        "invalid-endpoint",
        `OGC ${fallback} links may only carry a removable format query parameter.`,
        { href },
      );
    }
    resolved.search = "";
    resolved.hash = "";
    return resolved.toString();
  } catch (cause) {
    if (cause instanceof HonuaDiscoveryError) throw cause;
    throw new HonuaDiscoveryError("invalid-endpoint", `OGC landing page contains an invalid ${fallback} link.`, {
      href,
      cause: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

function discoveredOgcSourceSnapshot(
  endpoint: string,
  source: HonuaOgcCollectionSummary,
): ConnectDiscoverySourceSnapshot {
  return Object.freeze({
    id: source.id,
    locator: Object.freeze({ url: endpoint, collectionId: source.id, layout: "ogc-api" as const }),
    ...(source.title ? { title: source.title } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(source.crs ? { crs: Object.freeze([...source.crs]) } : {}),
  });
}

function metadataProvenance(
  layout: OgcEndpointLayout,
  retrievedAt: string,
  values: readonly {
    readonly cache?: { readonly validator?: { readonly etag?: string; readonly lastModified?: string } };
  }[],
): readonly DiscoveryProvenance[] {
  const names = [layout.landing(), layout.conformance(), layout.collections()];
  return Object.freeze(
    values.map((value, index) => {
      const validator = value.cache?.validator?.etag ?? value.cache?.validator?.lastModified;
      return Object.freeze({
        source: names[index] ?? layout.landing(),
        retrievedAt,
        ...(validator ? { validator } : {}),
      });
    }),
  );
}
