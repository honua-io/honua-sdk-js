import type { HonuaClient } from "../core/client.js";
import { trimTrailingSlashes } from "../core/path-utils.js";
import {
  type PortalCompatOptions,
  PortalError,
  PortalHttpClient,
  type PortalItem,
  type PortalOpenOptions,
  isPortalFeatureService,
  isPortalImageService,
} from "../portal/portal-http-client.js";
import { FeatureLayerCompat } from "./feature-layer.js";
import { parseImageServiceUrl, parseMapServiceUrl } from "./url.js";

export {
  PortalError,
  PortalHttpClient,
  type PortalCompatOptions,
  type PortalGenerateTokenOptions,
  type PortalGetItemOptions,
  type PortalHttpClientOptions,
  type PortalInfo,
  type PortalItem,
  type PortalOpenOptions,
  type PortalRequestOptions,
  type PortalSearchOptions,
  type PortalSearchResult,
  type PortalSelf,
  type PortalTokenCredential,
} from "../portal/portal-http-client.js";

interface PortalOpenResultBase {
  /** Resolved portal item. */
  item: PortalItem;
  /** Service base (`.../rest/services`-prefixed origin/prefix) without the service segment. */
  baseUrl: string;
  /** Service (folder/name) id parsed from the item URL. */
  serviceId: string;
  /**
   * Client bound to `baseUrl`. It carries the portal credential only when
   * `baseUrl` is on the portal origin or in `clientConfig.request.trustedServers`
   * (or when `allowArcGisCrossHostTokens` is explicitly enabled for `*.arcgis.com`).
   */
  client: HonuaClient;
}

/** Feature Service open result: includes a ready-to-use {@link FeatureLayerCompat}. */
export interface PortalFeatureServiceOpenResult extends PortalOpenResultBase {
  type: "feature-service";
  layerId: number;
  layer: FeatureLayerCompat;
}

/** Map/Image Service open result: the resolved, authenticated service handle. */
export interface PortalServiceOpenResult extends PortalOpenResultBase {
  type: "map-service" | "image-service";
}

export type PortalOpenResult = PortalFeatureServiceOpenResult | PortalServiceOpenResult;

/**
 * Client for a Honua `/sharing/rest` Portal facade. Lets a repointed ArcGIS app
 * authenticate, search for items, and open an item that resolves to a
 * `/rest/services` URL — carrying the portal token through to the opened layer
 * so the whole flow authenticates end to end.
 */
export class PortalCompat extends PortalHttpClient {
  public constructor(options: PortalCompatOptions = {}) {
    super(options);
  }

  /**
   * Resolve an item (fetching it when given an id), parse its service `url`, and
   * return a service handle. Feature Service items yield a
   * {@link FeatureLayerCompat}; Map/Image Service items yield the resolved
   * `{ baseUrl, serviceId, client }`.
   */
  public async openFeatureLayer(
    itemOrId: string | PortalItem,
    options: PortalOpenOptions = {},
  ): Promise<PortalOpenResult> {
    const item = typeof itemOrId === "string" ? await this.getItem(itemOrId, { signal: options.signal }) : itemOrId;
    if (!item.url) {
      throw new PortalError(`Portal item ${item.id} has no service URL to open.`);
    }
    const serviceUrl = trimTrailingSlashes(item.url);

    if (isPortalFeatureService(item.type, serviceUrl)) {
      const resolved = await this.resolveFeatureService(item, serviceUrl, options);
      const layer = new FeatureLayerCompat({
        url: resolved.layerUrl,
        client: resolved.client,
        title: item.title,
        id: item.id,
      });
      return {
        type: "feature-service",
        item: resolved.item,
        baseUrl: resolved.baseUrl,
        serviceId: resolved.serviceId,
        layerId: resolved.layerId,
        client: resolved.client,
        layer,
      };
    }

    if (isPortalImageService(item.type, serviceUrl)) {
      const parsed = parseImageServiceUrl(serviceUrl);
      const client = this.buildServiceClient(parsed.baseUrl);
      return { type: "image-service", item, baseUrl: parsed.baseUrl, serviceId: parsed.serviceId, client };
    }

    const parsed = parseMapServiceUrl(serviceUrl);
    const client = this.buildServiceClient(parsed.baseUrl);
    return { type: "map-service", item, baseUrl: parsed.baseUrl, serviceId: parsed.serviceId, client };
  }
}
