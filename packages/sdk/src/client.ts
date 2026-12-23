import { HonuaValidationError } from "./errors.js";
import { createEventBus } from "./events.js";
import { createRemoteFeatureSource } from "./feature-source.js";
import { bindClientTransport, createHttpTransport } from "./http.js";
import { resolveLayer } from "./layer.js";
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
      const { url, id, protocol } = resolveLayer({ service, layer }, transport, openOpts?.protocol);
      return createRemoteFeatureSource<P>(url, transport, { ...openOpts, protocol, id: openOpts?.id ?? id });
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
      const { mountMap } = await import("./mount.js");
      ensureActive();
      const mounted = await mountMap(target, mountOpts, { resolveSource: resolveAnySource, events: bus, transport });
      if (disposed) {
        await mounted.dispose();
        ensureActive();
      }
      const dispose = mounted.dispose.bind(mounted);
      mounted.dispose = async () => {
        activeMaps.delete(mounted);
        await dispose();
      };
      activeMaps.add(mounted);
      return mounted;
    },

    async stream<P extends Record<string, unknown> = Record<string, unknown>>(
      sourceInput: string | SourceLocator | HonuaSource<P>,
      streamOpts?: StreamOptions,
    ): Promise<HonuaStream<P>> {
      ensureActive();
      const source = await resolveAnySource<P>(sourceInput);
      ensureActive();
      const s = source.stream(streamOpts);
      if (s.state === "closed") return s;
      activeStreams.add(s);
      s.on("state", ({ data }) => data.state === "closed" && activeStreams.delete(s));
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

  bindClientTransport(client, transport);
  return client;
}
