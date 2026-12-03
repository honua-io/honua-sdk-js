import { HonuaSceneClient, type HonuaSceneClientOptions, type SceneClientInput } from "../scenes/client.js";
import {
  HONUA_MINIMUM_SUPPORTED_SERVER_VERSION,
  describeCompatibilityError,
  evaluateCompatibility,
} from "./compatibility.js";
import { mergePathWithQueryParams, normalizePath } from "./http-transport-helpers.js";
import { PrintingClient, type PrintingClientOptions } from "./printing.js";
import type { HonuaProtocolTransport } from "./protocol-transport.js";
import { HonuaSpecClient, type HonuaSpecClientOptions } from "./spec.js";
import { StaticMapClient, type StaticMapClientOptions } from "./static-map.js";
import { HonuaTemporalClient, type TemporalClientOptions } from "./temporal.js";
import { TerrainClient, type TerrainClientOptions } from "./terrain.js";
import type { HonuaRawRequest, HonuaServerCompatibility, HonuaServerCompatibilityStatus } from "./types.js";
import { VectorTileServerClient, type VectorTileServerClientOptions } from "./vector-tiles.js";
import { VersionManagementClient, type VersionManagementClientOptions } from "./version-management.js";
import { HonuaWfs } from "./wfs.js";

/** Internal lazy cache for protocol and domain facade clients attached to a {@link HonuaClient}. */
export class HonuaClientFacadeCache {
  readonly #client: HonuaProtocolTransport & SceneClientInput;
  readonly #wfsRoots = new Map<string, HonuaWfs>();
  #terrain: TerrainClient | undefined;
  #printing: PrintingClient | undefined;
  #staticMap: StaticMapClient | undefined;
  #temporal: HonuaTemporalClient | undefined;
  #scenes: HonuaSceneClient | undefined;
  #spec: HonuaSpecClient | undefined;

  public constructor(client: HonuaProtocolTransport & SceneClientInput) {
    this.#client = client;
  }

  public wfs(endpointUrl = "/wfs", options: { version?: string } = {}): HonuaWfs {
    const version = options.version ?? "2.0.0";
    const key = `${endpointUrl}\u0000${version}`;
    const cached = this.#wfsRoots.get(key);
    if (cached) return cached;
    const root = new HonuaWfs({ client: this.#client, endpointUrl, version });
    this.#wfsRoots.set(key, root);
    return root;
  }

  public terrain(options?: TerrainClientOptions): TerrainClient {
    if (!options) {
      this.#terrain ??= new TerrainClient(this.#client);
      return this.#terrain;
    }
    return new TerrainClient(this.#client, options);
  }

  public vectorTiles(
    serviceId: string,
    options?: Omit<VectorTileServerClientOptions, "serviceId">,
  ): VectorTileServerClient {
    return new VectorTileServerClient(this.#client, { ...options, serviceId });
  }

  public printing(options?: PrintingClientOptions): PrintingClient {
    if (!options) {
      this.#printing ??= new PrintingClient(this.#client);
      return this.#printing;
    }
    return new PrintingClient(this.#client, options);
  }

  public staticMap(options?: Omit<StaticMapClientOptions, "baseUrl" | "client">): StaticMapClient {
    if (!options) {
      this.#staticMap ??= new StaticMapClient({ baseUrl: this.#client.baseUrl, client: this.#client });
      return this.#staticMap;
    }
    return new StaticMapClient({ baseUrl: this.#client.baseUrl, client: this.#client, ...options });
  }

  public temporal(options?: TemporalClientOptions): HonuaTemporalClient {
    if (!options) {
      this.#temporal ??= new HonuaTemporalClient(this.#client);
      return this.#temporal;
    }
    return new HonuaTemporalClient(this.#client, options);
  }

  public versionManagement(
    serviceId: string,
    options?: Omit<VersionManagementClientOptions, "serviceId">,
  ): VersionManagementClient {
    return new VersionManagementClient(this.#client, { ...options, serviceId });
  }

  public scenes(options?: HonuaSceneClientOptions): HonuaSceneClient {
    if (!options) {
      this.#scenes ??= new HonuaSceneClient(this.#client);
      return this.#scenes;
    }
    return new HonuaSceneClient(this.#client, options);
  }

  public spec(options?: HonuaSpecClientOptions): HonuaSpecClient {
    if (!options) {
      this.#spec ??= new HonuaSpecClient(this.#client);
      return this.#spec;
    }
    return new HonuaSpecClient(this.#client, options);
  }
}

export function buildRawRequestPath(request: HonuaRawRequest): string {
  const params = new URLSearchParams();
  params.set("f", request.responseFormat ?? "json");
  if (request.query) {
    for (const [key, value] of Object.entries(request.query)) {
      params.set(key, String(value));
    }
  }
  return mergePathWithQueryParams(normalizePath(request.path), params);
}

export async function evaluateClientCompatibility(
  loadCompatibility: () => Promise<HonuaServerCompatibility>,
): Promise<HonuaServerCompatibilityStatus> {
  try {
    const compatibility = await loadCompatibility();
    const reasons = evaluateCompatibility(compatibility);
    return {
      supported: reasons.length === 0,
      minimumSupportedServerVersion: HONUA_MINIMUM_SUPPORTED_SERVER_VERSION,
      compatibility,
      reasons,
    };
  } catch (error) {
    return {
      supported: false,
      minimumSupportedServerVersion: HONUA_MINIMUM_SUPPORTED_SERVER_VERSION,
      reasons: [describeCompatibilityError(error)],
    };
  }
}
