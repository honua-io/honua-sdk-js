import { createHonua } from "@honua/sdk-js";
import type {
  ConnectProtocolHint,
  HonuaKernel,
  HonuaKernelConnection,
  MountedMap,
  RendererDiagnostic,
} from "@honua/sdk-js";
import { HonuaProvider, useHonuaConnection, useHonuaKernel } from "@honua/sdk-js/react";
import { maplibreRenderer } from "@honua/sdk-js/runtime";
import * as maplibregl from "maplibre-gl";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { fitMapToData } from "./fit-to-data.js";
import { FIXTURE_LAYER_PATH } from "./fixture-endpoint.js";
import { mountSampleOnlineBasemap } from "./online-basemap.js";
import { STARTER_SOURCE_ID, observeRenderedFeatures } from "./rendered-features.js";

/** Offline basemap: the starter never fetches third-party tiles on its default lane. */
const BASEMAP_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [{ id: "background", type: "background" as const, paint: { "background-color": "#0e1a17" } }],
};

const INITIAL_VIEW = { center: [-157.873, 21.2985] as [number, number], zoom: 11.4 };

/** Bounded row budget. The bridge reports truncation instead of hiding it. */
const MAX_FEATURES = 250;

const configuredEndpoint = import.meta.env.VITE_HONUA_ENDPOINT?.trim();
const configuredProtocol = import.meta.env.VITE_HONUA_PROTOCOL?.trim();

const ENDPOINT =
  configuredEndpoint && configuredEndpoint.length > 0
    ? configuredEndpoint
    : new URL(FIXTURE_LAYER_PATH, window.location.origin).toString();
const PROTOCOL = (
  configuredProtocol && configuredProtocol.length > 0 ? configuredProtocol : "geoservices-feature-service"
) as ConnectProtocolHint;
const DATA_LANE = configuredEndpoint && configuredEndpoint.length > 0 ? "Live endpoint" : "Committed fixture";
const STARTER_LOCATOR = { url: ENDPOINT, protocol: PROTOCOL } as const;
const STARTER_CONNECT_OPTIONS = { authorizationScopeFingerprint: "anonymous-public" } as const;

interface MountState {
  readonly diagnostics?: readonly RendererDiagnostic[];
  readonly mounted: boolean;
  readonly error?: string;
}

/** The app owns its MapLibre map, exactly like a `@vis.gl/react-maplibre` `<Map>` would. */
function useExternalMap(): { containerRef: RefObject<HTMLDivElement | null>; map: maplibregl.Map | null } {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const created = new maplibregl.Map({
      container,
      style: BASEMAP_STYLE,
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      attributionControl: { compact: true },
    });
    const disposeBasemap = configuredEndpoint
      ? mountSampleOnlineBasemap(created, {
          styleUrl: import.meta.env.VITE_HONUA_BASEMAP_STYLE?.trim() || undefined,
        })
      : () => {};
    setMap(created);
    return () => {
      setMap(null);
      disposeBasemap();
      created.remove();
    };
  }, []);

  return { containerRef, map };
}

async function mountStarterLayer(input: {
  readonly honua: HonuaKernel;
  readonly map: maplibregl.Map;
  readonly connection: HonuaKernelConnection;
  readonly signal: AbortSignal;
}): Promise<MountedMap<"maplibre", unknown>> {
  const { honua, map, connection, signal } = input;
  if (configuredEndpoint) {
    const preview = await connection.query(
      { returnGeometry: true, outSr: 4326, pagination: { limit: MAX_FEATURES } },
      { signal },
    );
    fitMapToData(map, preview.features);
  }
  return honua.mount(map, {
    source: connection,
    renderer: maplibreRenderer(maplibregl),
    rendererOptions: { sourceId: STARTER_SOURCE_ID },
    limit: MAX_FEATURES,
    signal,
  });
}

function useMountedStarter(map: maplibregl.Map | null, connection: HonuaKernelConnection | null): MountState {
  const honua = useHonuaKernel();
  const [state, setState] = useState<MountState>({ mounted: false });

  useEffect(() => {
    if (!map || !connection) return;
    const cancellation = new AbortController();
    let activeMount: MountedMap<"maplibre", unknown> | undefined;
    let stopObserving = () => {};
    void mountStarterLayer({ honua, map, connection, signal: cancellation.signal })
      .then((mounted) => {
        if (cancellation.signal.aborted) {
          void mounted.dispose();
          return;
        }
        activeMount = mounted;
        stopObserving = observeRenderedFeatures(map);
        setState({ diagnostics: mounted.diagnostics, mounted: true });
      })
      .catch((error: unknown) => {
        if (!cancellation.signal.aborted) {
          setState({ mounted: false, error: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => {
      stopObserving();
      cancellation.abort();
      void activeMount?.dispose();
    };
  }, [honua, map, connection]);

  return state;
}

function StarterFacts(props: {
  readonly protocol?: string;
  readonly sourceId?: string;
  readonly strategy?: string;
}) {
  return (
    <dl className="facts">
      <div>
        <dt>Data lane</dt>
        <dd>{DATA_LANE}</dd>
      </div>
      <div>
        <dt>Endpoint</dt>
        <dd>{ENDPOINT}</dd>
      </div>
      <div>
        <dt>Protocol</dt>
        <dd>{props.protocol ?? "—"}</dd>
      </div>
      <div>
        <dt>Source</dt>
        <dd>{props.sourceId ?? "—"}</dd>
      </div>
      <div>
        <dt>Strategy</dt>
        <dd>{props.strategy ?? "—"}</dd>
      </div>
    </dl>
  );
}

function StarterWorkspace() {
  const { containerRef, map } = useExternalMap();
  const conn = useHonuaConnection(STARTER_LOCATOR, STARTER_CONNECT_OPTIONS);
  const mount = useMountedStarter(map, conn.connection);
  const error = conn.error ? (conn.error instanceof Error ? conn.error.message : String(conn.error)) : mount.error;
  const sourceId = conn.inspection?.defaultSourceId ?? conn.inspection?.sources[0]?.descriptor.id;
  const strategy = mount.diagnostics?.find((item) => item.strategy)?.strategy;
  const status = error
    ? `The workflow stopped: ${error}`
    : mount.mounted
      ? "The accepted plan is mounted through the kernel lifecycle."
      : "Connecting, discovering, and mounting…";

  return (
    <main className="app">
      <section className="panel" aria-label="Workflow">
        <p className="eyebrow">Honua JavaScript SDK · React</p>
        <h1 className="title">connect → inspect → explain → query → mount</h1>
        <output className="status" aria-live="polite">
          {status}
        </output>
        <StarterFacts protocol={conn.inspection?.protocol} sourceId={sourceId} strategy={strategy} />
        <p className="hint">
          Edit <code>src/App.tsx</code> to change the query, or set <code>VITE_HONUA_ENDPOINT</code> to run the same
          components against a live public service.
        </p>
      </section>
      <div className="map" ref={containerRef} role="application" aria-label="Mounted map" />
    </main>
  );
}

export function App() {
  const [honua, setHonua] = useState<HonuaKernel | null>(null);

  useEffect(() => {
    const created = createHonua();
    setHonua(created);
    return () => {
      setHonua(null);
      void created.dispose();
    };
  }, []);

  if (!honua) return null;
  return (
    <HonuaProvider honua={honua}>
      <StarterWorkspace />
    </HonuaProvider>
  );
}
