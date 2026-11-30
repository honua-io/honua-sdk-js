import type { DiscoveryCapabilityPolicy } from "../contract/discovery.js";
import type { SourceDescriptor, SourceId } from "../contract/types.js";
import { HonuaDiscoveryError } from "../core/errors.js";
import type { KernelLifecycleOptions } from "./lifecycle.js";

const INVALID_ENDPOINT = "invalid-endpoint" as const;

/** Normalize an optional kernel base URL into a trimmed HTTP(S) string. */
export function normalizeKernelBaseUrl(baseUrl: string | URL | undefined): string | undefined {
  if (baseUrl === undefined) return undefined;
  const raw = typeof baseUrl === "string" ? baseUrl.trim() : baseUrl.toString().trim();
  if (!raw) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, "createHonua({ baseUrl }) requires a non-empty base URL.");
  }
  return raw.replace(/\/+$/u, "");
}

/** Extract lifecycle options and optional baseUrl from a snapshotted `createHonua()` options object. */
export function extractKernelInit(snapshot: Record<string, unknown>): {
  readonly lifecycleOptions: KernelLifecycleOptions;
  readonly baseUrl: string | undefined;
} {
  return {
    baseUrl: normalizeKernelBaseUrl(snapshot.baseUrl as string | URL | undefined),
    lifecycleOptions: {
      ...(snapshot.capabilityPolicy !== undefined
        ? { capabilityPolicy: snapshot.capabilityPolicy as DiscoveryCapabilityPolicy }
        : {}),
      ...(snapshot.discoveryCacheMaxEntries !== undefined
        ? { discoveryCacheMaxEntries: snapshot.discoveryCacheMaxEntries as number }
        : {}),
    },
  };
}

/** Resolve a GeoServices layer URL from a service id (or full FeatureServer URL) and layer id. */
export function resolveKernelLayerUrl(baseUrl: string | undefined, serviceId: string, layerId: number): string {
  const trimmed = typeof serviceId === "string" ? serviceId.trim() : "";
  if (!trimmed) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, "layer() requires a non-empty serviceId or FeatureServer URL.");
  }
  if (!Number.isInteger(layerId) || layerId < 0) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, "layer() requires a non-negative integer layerId.");
  }
  if (/^https?:\/\//iu.test(trimmed)) {
    const clean = trimmed.replace(/\/+$/u, "");
    return clean.endsWith(`/${layerId}`) ? clean : `${clean}/${layerId}`;
  }
  if (!baseUrl) {
    throw new HonuaDiscoveryError(
      INVALID_ENDPOINT,
      "layer(serviceId, layerId) requires createHonua({ baseUrl }) or a full FeatureServer URL.",
    );
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new HonuaDiscoveryError(
      INVALID_ENDPOINT,
      "layer() serviceId must not contain empty, '.', or '..' path segments.",
    );
  }
  const encodedService = segments.map((segment) => encodeURIComponent(segment)).join("/");
  return `${baseUrl}/rest/services/${encodedService}/FeatureServer/${layerId}`;
}

/** Resolve an OGC API Features locator from a kernel base URL and collection identifier. */
export function resolveKernelCollectionLocator(
  baseUrl: string | undefined,
  collectionId: string,
): { readonly url: string; readonly protocol: "ogc-features"; readonly collectionId: string } {
  const trimmed = typeof collectionId === "string" ? collectionId.trim() : "";
  if (!trimmed) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, "collection() requires a non-empty collectionId.");
  }
  if (!baseUrl) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, "collection(collectionId) requires createHonua({ baseUrl }).");
  }
  const url = /\/ogc\/features$/iu.test(baseUrl) ? baseUrl : `${baseUrl}/ogc/features`;
  return { url, protocol: "ogc-features", collectionId: trimmed };
}

/** Resolve a discovered source id for a GeoServices layer id on an active connection. */
export function findLayerSourceId(descriptors: readonly SourceDescriptor[], layerId: number | string): SourceId {
  const numeric = typeof layerId === "number" ? layerId : Number(layerId);
  const text = String(layerId);
  const match = descriptors.find(
    (descriptor) =>
      descriptor.id === text ||
      (Number.isInteger(numeric) && descriptor.locator.layerId === numeric) ||
      descriptor.id.endsWith(`/${text}`),
  );
  if (!match) {
    throw new HonuaDiscoveryError("ambiguous-source", `Layer "${text}" was not found in this connection.`);
  }
  return match.id;
}

/** Resolve a discovered source id for an OGC/STAC collection id on an active connection. */
export function findCollectionSourceId(descriptors: readonly SourceDescriptor[], collectionId: string): SourceId {
  const match = descriptors.find(
    (descriptor) => descriptor.id === collectionId || descriptor.locator.collectionId === collectionId,
  );
  if (!match) {
    throw new HonuaDiscoveryError("ambiguous-source", `Collection "${collectionId}" was not found in this connection.`);
  }
  return match.id;
}
