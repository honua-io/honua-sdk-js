import { describe, expect, it, vi } from "vitest";
import {
  CONNECT_BUILTIN_PROTOCOLS,
  HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
  connect,
  createConnectProtocolRegistry,
} from "../src/connect.js";
import { HonuaDiscoveryError } from "../src/core/errors.js";

describe("ConnectProtocolLoaderRegistry built-ins (#1410)", () => {
  it("registers every built-in protocol in deterministic order", () => {
    const registry = createConnectProtocolRegistry();
    expect(registry.protocols()).toEqual(CONNECT_BUILTIN_PROTOCOLS);
    expect(registry.protocols()).toHaveLength(15);
    for (const protocol of CONNECT_BUILTIN_PROTOCOLS) {
      expect(registry.has(protocol)).toBe(true);
      expect(typeof registry.resolve(protocol)).toBe("function");
    }
  });

  it("isolates registry instances without leaking mutations across callers", () => {
    const first = createConnectProtocolRegistry({ mode: "empty" });
    const second = createConnectProtocolRegistry({ mode: "empty" });
    const loader = vi.fn();

    first.register("ogc-features", loader);
    expect(first.has("ogc-features")).toBe(true);
    expect(second.has("ogc-features")).toBe(false);
  });

  it("fails closed on duplicate registration unless onConflict is replace", () => {
    const registry = createConnectProtocolRegistry();
    const override = vi.fn();

    expect(() => registry.register("ogc-features", override)).toThrow(HonuaDiscoveryError);
    try {
      registry.register("ogc-features", override);
    } catch (error) {
      expect((error as HonuaDiscoveryError).reason).toBe("ambiguous-protocol");
    }

    registry.register("ogc-features", override, { onConflict: "replace" });
    expect(registry.resolve("ogc-features")).toBe(override);
  });

  it("fails closed when resolving an unregistered protocol from an empty registry", () => {
    const empty = createConnectProtocolRegistry({ mode: "empty" });
    expect(empty.protocols()).toEqual([]);
    expect(() => empty.resolve("stac")).toThrow(HonuaDiscoveryError);
    try {
      empty.resolve("stac");
    } catch (error) {
      expect((error as HonuaDiscoveryError).reason).toBe("unsupported-protocol");
    }
  });

  it("dispatches custom loaders registered via createConnectProtocolRegistry through connect()", async () => {
    const customLoader = vi.fn(async (context) => ({
      version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
      identityKey: context.identity.key,
      endpoint: context.identity.endpoint,
      protocol: "ogc-features" as const,
      retrievedAt: "2026-12-01T00:00:00.000Z",
      evidence: [
        {
          kind: "metadata" as const,
          capabilities: ["query"] as const,
          provenance: [{ source: context.identity.endpoint, retrievedAt: "2026-12-01T00:00:00.000Z" }],
        },
      ],
      sources: [
        {
          id: "parcels",
          locator: { url: context.identity.endpoint, collectionId: "parcels", layout: "ogc-api" as const },
        },
      ],
    }));

    const registry = createConnectProtocolRegistry().register("ogc-features", customLoader, {
      onConflict: "replace",
    });
    const connection = await connect({
      endpoint: "https://api.example/ogc",
      protocol: "ogc-features",
      authorizationScopeFingerprint: "public",
      protocolLoaders: registry.toRegistry(),
    });

    expect(customLoader).toHaveBeenCalledTimes(1);
    expect(connection.source().descriptor.id).toBe("parcels");
  });
});
