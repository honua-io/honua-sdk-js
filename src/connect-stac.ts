import { HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION } from "./connect-constants.js";
import { validateConnectEndpoint } from "./connect-endpoint.js";
import { selectOgcCollections } from "./connect-ogc-features.js";
import { unavailableSourceSchemaState } from "./connect-schema.js";
import type { StacStaticTraversalPolicy } from "./connect-stac-static.js";
import type {
  ConnectDiscoveryExtent,
  ConnectDiscoverySnapshot,
  ConnectDiscoverySourceSnapshot,
  ConnectOptions,
  ConnectSourceSchemaProjection,
} from "./connect.js";
import type { DiscoveryCacheIdentity, DiscoveryCapabilityEvidence, DiscoveryProvenance } from "./contract/discovery.js";
import type { HonuaMetadataRequestOptions } from "./core/cache-state.js";
import type { HonuaClient } from "./core/client.js";
import { HonuaAbortError, HonuaDiscoveryError } from "./core/errors.js";
import { hasStacConformance } from "./core/stac-conformance.js";
import type { HonuaOgcCollectionSummary, HonuaOgcCollectionsResponse, HonuaStacLandingResponse } from "./core/types.js";

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new HonuaAbortError("Connection discovery was aborted.", { cause: signal.reason });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export interface DiscoverStacInput {
  readonly client: HonuaClient;
  readonly identity: DiscoveryCacheIdentity;
  readonly options: ConnectOptions;
  readonly stacPolicy: StacStaticTraversalPolicy;
  readonly sourceSchemaProjection?: ConnectSourceSchemaProjection;
}

export async function discoverStacSnapshot(input: DiscoverStacInput): Promise<ConnectDiscoverySnapshot> {
  const { client, identity, options, stacPolicy, sourceSchemaProjection } = input;
  const stacStaticMod = await import("./connect-stac-static.js");
  const rootOptions = buildStacStaticOptions(identity, options, stacPolicy);
  const rootResponse = await stacStaticMod.fetchStacRootDocument(client, identity.endpoint, rootOptions);
  const landing = rootResponse.value as HonuaStacLandingResponse;
  throwIfAborted(options.signal);

  if (stacStaticMod.isStaticStacDocument(landing)) {
    const discovered = await stacStaticMod.discoverStaticStac(client, identity.endpoint, rootResponse, {
      ...rootOptions,
      ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    });
    return buildStaticStacSnapshot(identity, discovered, sourceSchemaProjection);
  }
  return buildStacApiSnapshot({ client, identity, options, rootResponse, landing, sourceSchemaProjection });
}

function buildStacStaticOptions(
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  policy: StacStaticTraversalPolicy,
) {
  return {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.refresh !== undefined ? { refresh: options.refresh } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
    authorizationScopeDigest: identity.authorizationScopeDigest,
    policy,
  };
}

function buildStaticStacSnapshot(
  identity: DiscoveryCacheIdentity,
  discovered: {
    readonly source: ConnectDiscoverySourceSnapshot;
    readonly inspection: NonNullable<ConnectDiscoverySnapshot["stacStatic"]>;
  },
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): ConnectDiscoverySnapshot {
  const retrievedAt = discovered.inspection.root.provenance[0]?.retrievedAt ?? new Date().toISOString();
  const source = sourceSchemaProjection
    ? Object.freeze({
        ...discovered.source,
        schemaV2State: unavailableSourceSchemaState(
          { protocol: "stac", source: identity.endpoint, observedAt: retrievedAt },
          "STAC collection metadata does not advertise a feature-field schema.",
        ),
      })
    : discovered.source;
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "stac",
    retrievedAt,
    evidence: Object.freeze([]),
    sources: Object.freeze([source]),
    stacStatic: discovered.inspection,
  });
}

async function buildStacApiSnapshot(input: {
  readonly client: HonuaClient;
  readonly identity: DiscoveryCacheIdentity;
  readonly options: ConnectOptions;
  readonly rootResponse: { readonly url: string; readonly validator?: string };
  readonly landing: HonuaStacLandingResponse;
  readonly sourceSchemaProjection?: ConnectSourceSchemaProjection;
}): Promise<ConnectDiscoverySnapshot> {
  const { client, identity, options, rootResponse, landing, sourceSchemaProjection } = input;
  if (validateConnectEndpoint(rootResponse.url) !== identity.endpoint) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "A STAC API landing redirect must resolve to the explicitly connected service root.",
    );
  }
  const advertised = validateStacLanding(identity.endpoint, landing);
  const request: HonuaMetadataRequestOptions = {
    ...options.metadata,
    ...(options.signal ? { signal: options.signal } : {}),
    refresh: options.refresh === true,
  };
  const collections = await client.listStacCollections({ ...request, stacBasePath: "" });
  throwIfAborted(options.signal);
  const selected = selectOgcCollections(collections, options.collectionId, "STAC API");
  const retrievedAt = new Date().toISOString();
  const evidence = buildStacApiEvidence({ rootResponse, retrievedAt, collections, itemSearch: advertised.itemSearch });
  const sources = buildStacApiSources({ endpoint: identity.endpoint, selected, retrievedAt, sourceSchemaProjection });
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "stac",
    retrievedAt,
    evidence,
    sources,
  });
}

function buildStacApiEvidence(input: {
  readonly rootResponse: { readonly url: string; readonly validator?: string };
  readonly retrievedAt: string;
  readonly collections: HonuaOgcCollectionsResponse;
  readonly itemSearch: boolean;
}): readonly DiscoveryCapabilityEvidence[] {
  const provenance = stacMetadataProvenance({
    landingSource: input.rootResponse.url,
    landingValidator: input.rootResponse.validator,
    retrievedAt: input.retrievedAt,
    collections: input.collections,
  });
  const capabilities = input.itemSearch
    ? Object.freeze(["query", "queryObjectIds", "stream"] as const)
    : Object.freeze([]);
  return Object.freeze([
    Object.freeze({
      kind: "metadata" as const,
      capabilities,
      scope: Object.freeze(["query", "queryObjectIds", "stream"] as const),
      provenance,
    }),
  ]);
}

function buildStacApiSources(input: {
  readonly endpoint: string;
  readonly selected: readonly HonuaOgcCollectionSummary[];
  readonly retrievedAt: string;
  readonly sourceSchemaProjection: ConnectSourceSchemaProjection | undefined;
}): readonly ConnectDiscoverySourceSnapshot[] {
  const { endpoint, selected, retrievedAt, sourceSchemaProjection } = input;
  if (!sourceSchemaProjection) {
    return Object.freeze(selected.map((source) => discoveredStacSourceSnapshot(endpoint, source)));
  }
  return Object.freeze(
    selected.map((source) =>
      Object.freeze({
        ...discoveredStacSourceSnapshot(endpoint, source),
        schemaV2State: unavailableSourceSchemaState(
          { protocol: "stac", source: endpoint, observedAt: retrievedAt },
          "STAC collection metadata does not advertise a feature-field schema.",
        ),
      }),
    ),
  );
}

function assertStacLandingShape(landing: HonuaStacLandingResponse): void {
  if (
    !isPlainObject(landing) ||
    !Array.isArray(landing.conformsTo) ||
    landing.conformsTo.some((entry) => typeof entry !== "string")
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC API landing metadata must contain a conformsTo array.");
  }
  if (landing.links !== undefined && !Array.isArray(landing.links)) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC API landing links must be an array.");
  }
  if (
    landing.links?.some((link) => !isPlainObject(link) || typeof link.rel !== "string" || typeof link.href !== "string")
  ) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API landing links must contain string rel and href values.",
    );
  }
}

function validateStacLanding(endpoint: string, landing: HonuaStacLandingResponse): { readonly itemSearch: boolean } {
  assertStacLandingShape(landing);
  if (!hasStacConformance(landing.conformsTo, "core")) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API discovery requires exact STAC API Core 1.0.0 conformance.",
    );
  }
  const itemSearch = hasStacConformance(landing.conformsTo, "item-search");
  const dataLinks = (landing.links ?? []).filter((link) => link.rel?.toLowerCase() === "data");
  const searchLinks = (landing.links ?? []).filter((link) => link.rel?.toLowerCase() === "search");
  if (dataLinks.length === 0) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API Core discovery requires an advertised collections data link.",
    );
  }
  for (const link of dataLinks) validateStacOperationLink(endpoint, link.href, "collections");
  if (itemSearch && searchLinks.length === 0) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API item-search conformance requires an advertised search link.",
    );
  }
  for (const link of searchLinks) validateStacOperationLink(endpoint, link.href, "search");
  return Object.freeze({ itemSearch });
}

function validateStacOperationLink(endpoint: string, href: string, operation: "search" | "collections"): void {
  let resolved: URL;
  try {
    resolved = new URL(href, endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
  } catch {
    throw new HonuaDiscoveryError("invalid-endpoint", `STAC API contains an invalid ${operation} link.`);
  }
  const root = new URL(endpoint);
  const expectedPath = `${root.pathname.replace(/\/+$/, "")}/${operation}`;
  if (
    resolved.origin !== root.origin ||
    resolved.username ||
    resolved.password ||
    resolved.search ||
    resolved.hash ||
    resolved.pathname.replace(/\/+$/, "") !== expectedPath
  ) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      `STAC API ${operation} link must resolve to the credential-free operation under the connected service root.`,
    );
  }
}

function discoveredStacSourceSnapshot(
  endpoint: string,
  source: HonuaOgcCollectionSummary,
): ConnectDiscoverySourceSnapshot {
  return Object.freeze({
    id: source.id,
    locator: Object.freeze({ url: endpoint, collectionId: source.id, layout: "stac-api" as const }),
    ...(source.title ? { title: source.title } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(source.crs ? { crs: immutableStrings(source.crs, "STAC collection crs") } : {}),
    ...(source.extent ? { extent: normalizeStacCollectionExtent(source.extent) } : {}),
  });
}

function isValidTemporalInterval(interval: unknown): boolean {
  return (
    Array.isArray(interval) &&
    interval.length === 2 &&
    interval.every((value) => value === null || (typeof value === "string" && !Number.isNaN(Date.parse(value))))
  );
}

function normalizeStacCollectionExtent(source: {
  readonly spatial?: { readonly bbox?: readonly (readonly number[])[]; readonly crs?: string };
  readonly temporal?: {
    readonly interval?: readonly (readonly (string | null)[])[];
    readonly trs?: string;
  };
}): ConnectDiscoveryExtent {
  const spatial = source.spatial?.bbox;
  const temporal = source.temporal?.interval;
  if (spatial !== undefined && (!Array.isArray(spatial) || spatial.some((bbox) => !validBbox(bbox)))) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC collection spatial extent contains an invalid bbox.");
  }
  if (
    temporal !== undefined &&
    (!Array.isArray(temporal) || temporal.some((entry) => !isValidTemporalInterval(entry)))
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC collection temporal extent contains an invalid interval.");
  }
  const spatialOut = spatial
    ? Object.freeze({
        bbox: Object.freeze(spatial.map((bbox) => Object.freeze([...bbox]))),
        ...(source.spatial?.crs
          ? { crs: immutableString(source.spatial.crs, "STAC collection spatial extent crs") }
          : {}),
      })
    : undefined;
  const temporalOut = temporal
    ? Object.freeze({
        interval: Object.freeze(temporal.map((interval) => Object.freeze([...interval]))),
        ...(source.temporal?.trs
          ? { trs: immutableString(source.temporal.trs, "STAC collection temporal extent trs") }
          : {}),
      })
    : undefined;
  return Object.freeze({
    ...(spatialOut ? { spatial: spatialOut } : {}),
    ...(temporalOut ? { temporal: temporalOut } : {}),
  });
}

function validBbox(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    (value.length === 4 || value.length === 6) &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry)) &&
    value[0]! <= value[value.length / 2]! &&
    value[1]! <= value[value.length / 2 + 1]! &&
    (value.length === 4 || value[2]! <= value[5]!)
  );
}

function immutableStrings(values: unknown, label: string): readonly string[] {
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string" || !value.trim())) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${label} must contain non-empty strings.`);
  }
  return Object.freeze([...values] as string[]);
}

function immutableString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${label} must be a non-empty string.`);
  }
  return value;
}

function stacMetadataProvenance(input: {
  readonly landingSource: string;
  readonly landingValidator: string | undefined;
  readonly retrievedAt: string;
  readonly collections: HonuaOgcCollectionsResponse;
}): readonly DiscoveryProvenance[] {
  const { landingSource, landingValidator, retrievedAt, collections } = input;
  const collectionsValidator = collections.cache?.validator?.etag ?? collections.cache?.validator?.lastModified;
  return Object.freeze([
    Object.freeze({ source: landingSource, retrievedAt, ...(landingValidator ? { validator: landingValidator } : {}) }),
    Object.freeze({
      source: `${landingSource}/collections`,
      retrievedAt,
      ...(collectionsValidator ? { validator: collectionsValidator } : {}),
    }),
  ]);
}
