/**
 * `@honua/sdk-js/portal` — lightweight Portal `/sharing/rest` client and
 * canonical `Source` handoff without pulling the full `/client-compat` barrel.
 *
 * @experimental
 * @packageDocumentation
 */

import { PortalCompat, type PortalCompatOptions, PortalError, type PortalItem } from "../client-compat/portal.js";
import { geoServicesFeatureSource } from "../contract/source.js";
import {
  type CapabilityPolicy,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Source,
  type SourceDescriptor,
} from "../contract/types.js";
import type { HonuaClient } from "../core/client.js";

export {
  PortalCompat,
  PortalError,
  type PortalCompatOptions,
  type PortalFeatureServiceOpenResult,
  type PortalGenerateTokenOptions,
  type PortalGetItemOptions,
  type PortalInfo,
  type PortalItem,
  type PortalOpenOptions,
  type PortalOpenResult,
  type PortalSearchOptions,
  type PortalSearchResult,
  type PortalSelf,
  type PortalServiceOpenResult,
  type PortalTokenCredential,
} from "../client-compat/portal.js";

export type HonuaPortalClientOptions = PortalCompatOptions;

export interface PortalOpenFeatureServiceOptions {
  /** Default layer id when opening a service-level Feature Service item. */
  readonly layerId?: number;
  /** Optional one-off portal token override for item resolution and service authentication. */
  readonly token?: string;
}

export interface PortalFeatureLayerSourceOptions {
  /** Override the generated `SourceDescriptor.id` (`${serviceId}/${layerId}` by default). */
  readonly sourceId?: string;
  /** Capability policy applied to the returned `Source` (defaults to `"strict"`). */
  readonly capabilityPolicy?: CapabilityPolicy;
}

export interface PortalFeatureServiceInit {
  readonly item: PortalItem;
  readonly baseUrl: string;
  readonly serviceId: string;
  readonly serviceUrl: string;
  readonly layerId: number | undefined;
  readonly client: HonuaClient;
}

const TRAILING_LAYER_ID_PATTERN = /\/FeatureServer\/(\d+)$/i;

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeFeatureServiceUrl(rawUrl: string): { readonly serviceUrl: string; readonly hasLayerId: boolean } {
  const trimmed = trimTrailingSlashes(rawUrl);
  const match = TRAILING_LAYER_ID_PATTERN.exec(trimmed);
  if (!match) return { serviceUrl: trimmed, hasLayerId: false };
  return { serviceUrl: trimmed.slice(0, trimmed.length - match[1]!.length - 1), hasLayerId: true };
}

function assertValidLayerId(layerId: number): number {
  if (!Number.isSafeInteger(layerId) || layerId < 0) {
    throw new PortalError(`Feature Service layerId must be a non-negative safe integer; got ${String(layerId)}.`);
  }
  return layerId;
}

/**
 * Authenticated GeoServices Feature Service handle resolved from a Portal item.
 * Call {@link layer} to obtain a protocol-neutral Honua {@link Source} carrying
 * the Portal token (when the service origin is trusted).
 */
export class PortalFeatureService {
  public readonly item: PortalItem;
  public readonly baseUrl: string;
  public readonly serviceId: string;
  public readonly serviceUrl: string;
  public readonly layerId: number | undefined;
  public readonly client: HonuaClient;

  public constructor(init: PortalFeatureServiceInit) {
    this.item = init.item;
    this.baseUrl = init.baseUrl;
    this.serviceId = init.serviceId;
    this.serviceUrl = init.serviceUrl;
    this.layerId = init.layerId;
    this.client = init.client;
  }

  /**
   * Return a protocol-neutral {@link Source} for the requested layer, carrying
   * this service handle's authenticated {@link HonuaClient}.
   */
  public layer<T = Record<string, unknown>>(
    layerId?: number,
    options: PortalFeatureLayerSourceOptions = {},
  ): Source<T> {
    const resolvedLayerId = assertValidLayerId(layerId ?? this.layerId ?? 0);
    const descriptor: SourceDescriptor = {
      id: options.sourceId ?? `${this.serviceId}/${resolvedLayerId}`,
      protocol: "geoservices-feature-service",
      locator: {
        url: this.baseUrl,
        serviceId: this.serviceId,
        layerId: resolvedLayerId,
      },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["geoservices-feature-service"],
    };
    return geoServicesFeatureSource<T>(descriptor, this.client, options.capabilityPolicy ?? "strict");
  }
}

/**
 * Lightweight client for Honua `/sharing/rest` Portal workflows.
 *
 * Extends {@link PortalCompat} without importing the full `/client-compat`
 * widget barrel, and adds {@link openFeatureService} for opening items directly
 * as protocol-neutral Honua {@link Source} handles.
 */
export class HonuaPortalClient extends PortalCompat {
  private readonly initOptions: HonuaPortalClientOptions;

  public constructor(options: HonuaPortalClientOptions = {}) {
    super(options);
    this.initOptions = { ...options };
  }

  /**
   * Resolve a Feature Service Portal item (or item id) into an authenticated
   * {@link PortalFeatureService} handle whose `.layer(layerId)` returns a
   * protocol-neutral {@link Source}.
   */
  public async openFeatureService(
    itemOrId: string | PortalItem,
    options: PortalOpenFeatureServiceOptions = {},
  ): Promise<PortalFeatureService> {
    const portal =
      options.token !== undefined && options.token !== this.getToken()
        ? new PortalCompat({ ...this.initOptions, portalUrl: this.sharingRestBase, token: options.token })
        : this;
    const item = typeof itemOrId === "string" ? await portal.getItem(itemOrId, { token: options.token }) : itemOrId;
    if (!item.url) {
      throw new PortalError(`Portal item ${item.id} has no service URL to open.`);
    }
    const { serviceUrl, hasLayerId } = normalizeFeatureServiceUrl(item.url);
    const requestedLayerId = options.layerId !== undefined ? assertValidLayerId(options.layerId) : undefined;
    const opened = await portal.openFeatureLayer(item, { layerId: requestedLayerId ?? 0 });
    if (opened.type !== "feature-service") {
      throw new PortalError(`Portal item ${item.id} is not a Feature Service (resolved ${opened.type}).`);
    }
    return new PortalFeatureService({
      item: opened.item,
      baseUrl: opened.baseUrl,
      serviceId: opened.serviceId,
      serviceUrl,
      layerId: requestedLayerId ?? (hasLayerId ? opened.layerId : undefined),
      client: opened.client,
    });
  }
}

export function createHonuaPortalClient(options: HonuaPortalClientOptions = {}): HonuaPortalClient {
  return new HonuaPortalClient(options);
}
