/**
 * Pluggable protocol discovery loader contract and instance-owned registry for
 * `connect()`.
 *
 * Built-in and caller-supplied protocol discovery loaders share the same
 * {@link ConnectProtocolLoader} lifecycle, deterministic registration order,
 * and fail-closed ambiguity checks without mutating process-global state.
 *
 * @module
 */

import { CONNECT_BUILTIN_PROTOCOLS, createBuiltinConnectProtocolLoaders } from "./connect-builtin-loaders.js";
import type { ConnectTarget } from "./connect-geoservices.js";
import type { PmtilesDiscoveryLimits } from "./connect-pmtiles.js";
import type { StacStaticTraversalPolicy } from "./connect-stac-static.js";
import type {
  ConnectDiscoverySnapshot,
  ConnectOptions,
  ConnectResolvedProtocol,
  ConnectSourceSchemaProjection,
} from "./connect.js";
import type { DiscoveryCacheIdentity } from "./contract/discovery.js";
import type { HonuaClient } from "./core/client.js";
import { HonuaDiscoveryError } from "./core/errors.js";

export { CONNECT_BUILTIN_PROTOCOLS };

/** Context handed to a pluggable protocol discovery loader registered on `connect()`. */
export interface ConnectProtocolLoaderContext {
  readonly client: HonuaClient;
  readonly identity: DiscoveryCacheIdentity;
  readonly endpoint: string;
  readonly protocol: ConnectResolvedProtocol;
  readonly options: ConnectOptions;
  readonly sourceSchemaProjection?: ConnectSourceSchemaProjection;
  /** @internal Resolved target metadata shared with built-in protocol loaders. */
  readonly target?: ConnectTarget;
  /** @internal Validated STAC traversal policy shared with the built-in STAC loader. */
  readonly stacPolicy?: StacStaticTraversalPolicy;
  /** @internal Validated PMTiles limits shared with the built-in PMTiles loader. */
  readonly pmtilesLimits?: PmtilesDiscoveryLimits;
}

/** Custom or built-in protocol discovery loader returning a serializable discovery snapshot. */
export type ConnectProtocolLoader = (context: ConnectProtocolLoaderContext) => Promise<ConnectDiscoverySnapshot>;

/** Map of protocol identifiers to pluggable discovery loaders accepted by `connect()`. */
export type ConnectProtocolLoaderRegistry = Readonly<Partial<Record<ConnectResolvedProtocol, ConnectProtocolLoader>>>;

/** Options for {@link createConnectProtocolRegistry}. */
export interface CreateConnectProtocolRegistryOptions {
  /** Include the lazy built-in protocol loaders (`"builtins"`, default) or start empty (`"empty"`). */
  readonly mode?: "builtins" | "empty";
  /** Optional protocol loaders overlaid onto the initial registry. */
  readonly loaders?: ConnectProtocolLoaderRegistry;
}

/** Registration options for {@link ConnectProtocolRegistryHandle.register}. */
export interface RegisterConnectProtocolLoaderOptions {
  /** Conflict policy when a protocol already has a loader (`"reject"` default, `"replace"` to override). */
  readonly onConflict?: "reject" | "replace";
}

/** Instance-owned protocol loader registry with deterministic ordering and conflict detection. */
export interface ConnectProtocolRegistryHandle {
  /** Register a loader for `protocol`; throws on duplicate registration unless `onConflict: "replace"`. */
  register(
    protocol: ConnectResolvedProtocol,
    loader: ConnectProtocolLoader,
    options?: RegisterConnectProtocolLoaderOptions,
  ): this;
  /** Resolve the loader for `protocol`, failing closed with `HonuaDiscoveryError` when missing. */
  resolve(protocol: ConnectResolvedProtocol): ConnectProtocolLoader;
  /** Return whether `protocol` has a registered loader. */
  has(protocol: ConnectResolvedProtocol): boolean;
  /** Return the registered protocols in deterministic registration order. */
  protocols(): readonly ConnectResolvedProtocol[];
  /** Export a frozen {@link ConnectProtocolLoaderRegistry} map suitable for `connect({ protocolLoaders })`. */
  toRegistry(): ConnectProtocolLoaderRegistry;
}

/** Create an instance-owned protocol loader registry with lazy built-in loaders and optional overrides. */
export function createConnectProtocolRegistry(
  options: CreateConnectProtocolRegistryOptions = {},
): ConnectProtocolRegistryHandle {
  const entries = new Map<ConnectResolvedProtocol, ConnectProtocolLoader>();
  if (options.mode !== "empty") {
    const builtins = createBuiltinConnectProtocolLoaders();
    for (const protocol of CONNECT_BUILTIN_PROTOCOLS) {
      entries.set(protocol, builtins[protocol]);
    }
  }
  const merged = options.loaders ? mergeLoaderOverrides(entries, options.loaders) : entries;
  return new ConnectProtocolRegistry(merged);
}

function mergeLoaderOverrides(
  base: ReadonlyMap<ConnectResolvedProtocol, ConnectProtocolLoader>,
  loaders: ConnectProtocolLoaderRegistry,
): Map<ConnectResolvedProtocol, ConnectProtocolLoader> {
  const merged = new Map(base);
  for (const [protocol, loader] of Object.entries(loaders) as Array<
    [ConnectResolvedProtocol, ConnectProtocolLoader | undefined]
  >) {
    if (loader !== undefined) merged.set(protocol, loader);
  }
  return merged;
}

class ConnectProtocolRegistry implements ConnectProtocolRegistryHandle {
  private readonly entries: Map<ConnectResolvedProtocol, ConnectProtocolLoader>;

  public constructor(entries: Map<ConnectResolvedProtocol, ConnectProtocolLoader>) {
    this.entries = entries;
  }

  public register(
    protocol: ConnectResolvedProtocol,
    loader: ConnectProtocolLoader,
    options: RegisterConnectProtocolLoaderOptions = {},
  ): this {
    if (typeof loader !== "function") {
      throw new HonuaDiscoveryError("invalid-endpoint", `Protocol loader for "${protocol}" must be a function.`);
    }
    if (this.entries.has(protocol) && options.onConflict !== "replace") {
      throw new HonuaDiscoveryError(
        "ambiguous-protocol",
        `Protocol loader for "${protocol}" is already registered; pass onConflict: "replace" to override it.`,
        { protocol },
      );
    }
    this.entries.set(protocol, loader);
    return this;
  }

  public resolve(protocol: ConnectResolvedProtocol): ConnectProtocolLoader {
    const loader = this.entries.get(protocol);
    if (!loader) {
      throw new HonuaDiscoveryError(
        "unsupported-protocol",
        `No discovery loader is registered for protocol "${protocol}".`,
        { protocol },
      );
    }
    return loader;
  }

  public has(protocol: ConnectResolvedProtocol): boolean {
    return this.entries.has(protocol);
  }

  public protocols(): readonly ConnectResolvedProtocol[] {
    return Object.freeze([...this.entries.keys()]);
  }

  public toRegistry(): ConnectProtocolLoaderRegistry {
    const out: Partial<Record<ConnectResolvedProtocol, ConnectProtocolLoader>> = {};
    for (const [protocol, loader] of this.entries) out[protocol] = loader;
    return Object.freeze(out);
  }
}

/** Resolve the effective discovery loader for `protocol`, honoring caller overrides before built-ins. */
export function resolveConnectProtocolLoader(
  protocol: ConnectResolvedProtocol,
  overrides?: ConnectProtocolLoaderRegistry,
): ConnectProtocolLoader {
  const registry = createConnectProtocolRegistry({ loaders: overrides });
  return registry.resolve(protocol);
}
