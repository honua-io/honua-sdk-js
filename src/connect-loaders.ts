/**
 * Pluggable protocol discovery loader contract for `connect()`.
 *
 * Allows callers and tree-shaken builds to inject or override per-protocol
 * discovery loaders without pulling unrelated protocol discovery modules into
 * the initial graph.
 *
 * @module
 */

import type {
  ConnectDiscoverySnapshot,
  ConnectOptions,
  ConnectResolvedProtocol,
  ConnectSourceSchemaProjection,
} from "./connect.js";
import type { DiscoveryCacheIdentity } from "./contract/discovery.js";
import type { HonuaClient } from "./core/client.js";

/** Context handed to a pluggable protocol discovery loader registered on `connect()`. */
export interface ConnectProtocolLoaderContext {
  readonly client: HonuaClient;
  readonly identity: DiscoveryCacheIdentity;
  readonly endpoint: string;
  readonly protocol: ConnectResolvedProtocol;
  readonly options: ConnectOptions;
  readonly sourceSchemaProjection?: ConnectSourceSchemaProjection;
}

/** Custom protocol discovery loader returning a serializable discovery snapshot. */
export type ConnectProtocolLoader = (context: ConnectProtocolLoaderContext) => Promise<ConnectDiscoverySnapshot>;

/** Map of protocol identifiers to pluggable discovery loaders accepted by `connect()`. */
export type ConnectProtocolLoaderRegistry = Readonly<Partial<Record<ConnectResolvedProtocol, ConnectProtocolLoader>>>;
