import { HonuaValidationError } from "./errors.js";
import { createEventBus } from "./events.js";
import { createRemoteFeatureSource } from "./feature-source.js";
import { CLIENT_TRANSPORTS, createHttpTransport } from "./http.js";
import { mountMap } from "./mount.js";
import { openSource } from "./open.js";
import type {
  HonuaClient,
  HonuaOptions,
  HonuaSource,
  HonuaStream,
  MountOptions,
  MountedMap,
  OpenOptions,
  SourceLocator,
  StreamOptions,
} from "./types.js";

function isHonuaSource(value: unknown): value is HonuaSource<any> {
  return typeof value === "object" && value !== null && typeof (value as HonuaSource<any>).query === "function";
}

/**
 * Create the unified Honua SDK client.
 *
 * Implements `AsyncDisposable` (`await using honua = createHonua(...)`) and
 * cleans up all mounted maps, streams, and event subscriptions on `dispose()`.
 */
export function createHonua(options: HonuaOptions = {}): HonuaClient {
  const transport = createHttpTransport(options);
  const bus = createEventBus();
  const activeMaps = new Set<MountedMap>();
  const activeStreams = new Set<HonuaStream<any>>();
  let disposed = false;

  function ensureActive(): void {
    if (disposed) {
      throw new HonuaValidationError("HonuaClient has already been disposed");
    }
  }

  async function resolveAnySource<P extends Record<string, unknown>>(
    locator: string | SourceLocator | HonuaSource<P>,
    openOpts?: OpenOptions,
  ): Promise<HonuaSource<P>> {
    if (isHonuaSource(locator)) return locator;
    return openSource<P>(locator, transport, openOpts);
  }

  const client: HonuaClient = {
    baseUrl: transport.baseUrl,

    async open<P extends Record<string, unknown> = Record<string, unknown>>(
      locator: string | SourceLocator,
      openOpts?: OpenOptions,
    ): Promise<HonuaSource<P>> {
      ensureActive();
      return openSource<P>(locator, transport, openOpts);
    },

    layer<P extends Record<string, unknown> = Record<string, unknown>>(
      service: string,
      layer: string | number,
      openOpts?: OpenOptions,
    ): HonuaSource<P> {
      ensureActive();
      if (!transport.baseUrl) {
        throw new HonuaValidationError(
          `Cannot access layer "${service}/${layer}" without configuring baseUrl/url on createHonua()`,
        );
      }
      const url = `${transport.baseUrl}/layers/${encodeURIComponent(service)}/${encodeURIComponent(String(layer))}`;
      const protocol = options.transport === "grpc-web" ? "grpc" : "honua";
      return createRemoteFeatureSource<P>(url, transport, {
        ...openOpts,
        protocol,
        id: openOpts?.id ?? `${service}:${layer}`,
      });
    },

    async pmtiles<P extends Record<string, unknown> = Record<string, unknown>>(
      url: string,
      openOpts?: OpenOptions,
    ): Promise<HonuaSource<P>> {
      ensureActive();
      const { createPMTilesSource } = await import("./pmtiles.js");
      return createPMTilesSource<P>(url, transport, openOpts);
    },

    async geoparquet<P extends Record<string, unknown> = Record<string, unknown>>(
      url: string,
      openOpts?: OpenOptions,
    ): Promise<HonuaSource<P>> {
      ensureActive();
      const { createGeoParquetSource } = await import("./geoparquet.js");
      return createGeoParquetSource<P>(url, transport, openOpts);
    },

    async cog(url: string, openOpts?: OpenOptions): Promise<HonuaSource<Record<string, unknown>>> {
      ensureActive();
      const { createCogSource } = await import("./cog-source.js");
      return createCogSource(url, transport, openOpts);
    },

    async mount(target: string | HTMLElement, mountOpts: MountOptions): Promise<MountedMap> {
      ensureActive();
      const mounted = await mountMap(target, mountOpts, (loc) => resolveAnySource(loc));
      activeMaps.add(mounted);
      const origDispose = mounted.dispose.bind(mounted);
      const tracked: MountedMap = {
        get map() {
          return mounted.map;
        },
        ready: mounted.ready,
        sourceId: mounted.sourceId,
        addLayer: mounted.addLayer.bind(mounted),
        setFeatures: mounted.setFeatures.bind(mounted),
        setFilter: mounted.setFilter.bind(mounted),
        setVisualization: mounted.setVisualization.bind(mounted),
        fitBounds: mounted.fitBounds.bind(mounted),
        on: mounted.on.bind(mounted),
        async dispose() {
          activeMaps.delete(tracked);
          await origDispose();
        },
        async [Symbol.asyncDispose]() {
          await this.dispose();
        },
      };
      activeMaps.delete(mounted);
      activeMaps.add(tracked);
      return tracked;
    },

    async stream<P extends Record<string, unknown> = Record<string, unknown>>(
      sourceInput: string | SourceLocator | HonuaSource<P>,
      streamOpts?: StreamOptions,
    ): Promise<HonuaStream<P>> {
      ensureActive();
      const source = await resolveAnySource<P>(sourceInput);
      const s = source.stream(streamOpts);
      activeStreams.add(s);
      return s;
    },

    on(topic, handler, subOpts) {
      ensureActive();
      return bus.on(topic, handler, subOpts);
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      bus.clear();
      const mapDisposals = Array.from(activeMaps).map((m) => m.dispose());
      const streamDisposals = Array.from(activeStreams).map((s) => s.close());
      activeMaps.clear();
      activeStreams.clear();
      await Promise.allSettled([...mapDisposals, ...streamDisposals]);
    },

    async [Symbol.asyncDispose]() {
      await this.dispose();
    },
  };

  CLIENT_TRANSPORTS.set(client, transport);
  return client;
}
