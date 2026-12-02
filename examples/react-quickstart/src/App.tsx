import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { mountSampleOnlineBasemap } from "../../shared/online-basemap.js";
import { bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import "../../shared/maplibre-vite-worker.js";

import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";

import { HonuaClient } from "@honua/sdk-js";
import { type SpatialFilter, envelope } from "@honua/sdk-js/honua";
import {
  HonuaMapProvider,
  HonuaProvider,
  HonuaSelectionProvider,
  HonuaSourceLayer,
  useCapabilities,
  useDataset,
  useHover,
  useQuery,
  useSelection,
} from "@honua/sdk-js/react";

import { resolveReactQuickstartConfig } from "./config.js";
import { BACKGROUND_STYLE, INITIAL_VIEW, QUICKSTART_RENDERER, QUICKSTART_SOURCE_ID, buildDescriptors } from "./data.js";

declare global {
  interface Window {
    __HONUA_REACT_QUICKSTART__?: {
      mapReady?: boolean;
      featureCount?: number;
      serverVersion?: string;
      selectedCount?: number;
      viewportQueryCount?: number;
      getCamera?: () => { lng: number; lat: number; zoom: number };
      error?: string | null;
    };
  }
}

function patchStatus(patch: NonNullable<Window["__HONUA_REACT_QUICKSTART__"]>): void {
  window.__HONUA_REACT_QUICKSTART__ = { ...(window.__HONUA_REACT_QUICKSTART__ ?? {}), ...patch };
}

const config = resolveReactQuickstartConfig({
  VITE_HONUA_REACT_BASE_URL: import.meta.env.VITE_HONUA_REACT_BASE_URL,
  VITE_HONUA_REACT_LAYER_ID: import.meta.env.VITE_HONUA_REACT_LAYER_ID,
  VITE_HONUA_REACT_SERVICE_ID: import.meta.env.VITE_HONUA_REACT_SERVICE_ID,
  VITE_HONUA_REACT_WHERE: import.meta.env.VITE_HONUA_REACT_WHERE,
});

/** Root: wire a `HonuaClient` and shared selection state once, then render. */
export function App() {
  const client = useMemo(() => new HonuaClient({ baseUrl: config.baseUrl }), []);
  return (
    <HonuaProvider client={client}>
      <HonuaSelectionProvider onSelectionChange={(selected) => patchStatus({ selectedCount: selected.length })}>
        <Quickstart />
      </HonuaSelectionProvider>
    </HonuaProvider>
  );
}

function attachQuickstartControls(created: maplibregl.Map, container: HTMLElement): () => void {
  const isOffline = new URLSearchParams(window.location.search).get("offline") === "1";
  if (!isOffline) document.documentElement.dataset.theme = "dark";
  const disposeBasemap = !isOffline
    ? mountSampleOnlineBasemap(created, {
        styleUrl: import.meta.env.VITE_HONUA_BASEMAP_STYLE?.trim() || undefined,
      })
    : () => {};
  const controls = mountHonuaMapControls(created, {
    container,
    attribution: "OpenStreetMap · Hawaii Statewide GIS · Honua React",
    initialCenter: INITIAL_VIEW.center,
    initialZoom: INITIAL_VIEW.zoom,
    theme: "dark",
    onMapError: (targetMap) =>
      attachMapErrorStatus(targetMap, { onError: (message) => patchStatus({ error: message }) }),
  });
  created.on("load", () => {
    patchStatus({
      mapReady: true,
      getCamera: () => readCamera(created),
    });
  });
  return () => {
    controls.dispose();
    disposeBasemap();
  };
}

/**
 * Create and own a plain `maplibre-gl` map — the external-map interop lane.
 * StrictMode-safe: each effect run owns one map.
 */
function useExternalMap() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const created = new maplibregl.Map({
      container,
      style: BACKGROUND_STYLE,
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      attributionControl: false,
    });
    const disposeControls = attachQuickstartControls(created, container);
    setMap(created);
    return () => {
      setMap(null);
      disposeControls();
      created.remove();
    };
  }, []);

  return { containerRef, map };
}

function useViewportFilter(map: maplibregl.Map | null): SpatialFilter | undefined {
  const [viewportFilter, setViewportFilter] = useState<SpatialFilter | undefined>(undefined);
  useEffect(() => {
    if (!map) return;
    const binding = bindViewportQuery(map, {
      debounceMs: 180,
      onViewport: ({ bbox }) => {
        setViewportFilter(envelope(bbox[0], bbox[1], bbox[2], bbox[3], { wkid: 4326 }));
        patchStatus({ viewportQueryCount: binding.queryCount() });
      },
    });
    return () => binding.dispose();
  }, [map]);
  return viewportFilter;
}

function useQuickstartData(map: maplibregl.Map | null) {
  const viewportFilter = useViewportFilter(map);
  const descriptors = useMemo(() => buildDescriptors(config), []);
  const dataset = useDataset({ id: "react-quickstart", sources: descriptors, skipCompatibilityCheck: true });
  const source = useMemo(() => dataset.source(config.serviceId), [dataset]);
  const query = useMemo(
    () => ({
      where: config.where,
      fields: ["*"],
      includeGeometry: true,
      crs: 4326,
      ...(viewportFilter ? { spatialFilter: viewportFilter } : {}),
    }),
    [viewportFilter],
  );
  const queryState = useQuery(source, query);
  const caps = useCapabilities();
  useEffect(() => {
    if (queryState.data) patchStatus({ featureCount: queryState.data.features.length });
    if (caps.data) patchStatus({ serverVersion: caps.data.serverVersion });
    if (queryState.error) {
      patchStatus({ error: queryState.error instanceof Error ? queryState.error.message : String(queryState.error) });
    }
  }, [queryState.data, caps.data, queryState.error]);
  return { source, query, ...queryState, caps };
}

interface SidebarProps {
  readonly serverVersion: string;
  readonly queryState: string;
  readonly featureCount: number;
  readonly errorMessage: string | null;
  readonly features: ReadonlyArray<{ attributes: Record<string, unknown> }>;
}

function QuickstartSidebar(props: SidebarProps) {
  return (
    <aside className="panel">
      <header>
        <h1>Oʻahu Parcel Explorer</h1>
        <p className="lede">
          Inspect active coastal parcels with shared map-and-list selection and automatic viewport queries.
        </p>
      </header>
      <dl className="status-grid">
        <div>
          <dt>Server</dt>
          <dd data-testid="server-version">{props.serverVersion}</dd>
        </div>
        <div>
          <dt>Query state</dt>
          <dd data-testid="query-state">{props.queryState}</dd>
        </div>
        <div>
          <dt>Feature count</dt>
          <dd data-testid="feature-count">{props.featureCount}</dd>
        </div>
      </dl>
      {props.errorMessage ? (
        <p className="error" data-testid="error-message">
          {props.errorMessage}
        </p>
      ) : null}
      <SelectionSummary />
      <FeatureList features={props.features} />
    </aside>
  );
}

function Quickstart() {
  const { containerRef, map } = useExternalMap();
  const { source, query, data, isLoading, error, caps } = useQuickstartData(map);
  const errorMessage = error ? (error instanceof Error ? error.message : String(error)) : null;

  return (
    <div className="app-shell">
      <QuickstartSidebar
        serverVersion={caps.isLoading ? "Checking…" : (caps.data?.serverVersion ?? "unknown")}
        queryState={error ? "error" : isLoading ? "loading" : "success"}
        featureCount={data?.features.length ?? 0}
        errorMessage={errorMessage}
        features={data?.features ?? []}
      />
      <section className="map-stage">
        <div ref={containerRef} className="map-canvas" data-honua-external-map="" />
        <HonuaMapProvider map={map}>
          <HonuaSourceLayer
            source={source}
            query={query}
            sourceId={QUICKSTART_SOURCE_ID}
            renderer={QUICKSTART_RENDERER}
            popup={{ factory: () => new maplibregl.Popup({ closeButton: false }), fields: ["NAME", "STATUS"] }}
            hover
            selection
            fitBounds={{ padding: 48 }}
            onError={(mountError) =>
              patchStatus({ error: mountError instanceof Error ? mountError.message : String(mountError) })
            }
          />
        </HonuaMapProvider>
      </section>
    </div>
  );
}

/** Non-map consumer of the shared selection state. */
function SelectionSummary() {
  const { selected, clear } = useSelection();
  return (
    <div className="selection-summary">
      <span data-testid="selection-count">
        {selected.length} selected{selected.length > 0 ? ` (#${selected.map((entry) => entry.id).join(", #")})` : ""}
      </span>
      {selected.length > 0 ? (
        <button type="button" data-testid="selection-clear" onClick={clear}>
          Clear
        </button>
      ) : null}
    </div>
  );
}

/**
 * Sidebar list sharing selection/hover with the map: clicking a row toggles
 * the same selection a map click would, and the row highlights while its
 * feature is hovered on the map.
 */
function FeatureList({ features }: { features: ReadonlyArray<{ attributes: Record<string, unknown> }> }) {
  const { isSelected, toggle } = useSelection();
  const { hovered } = useHover();

  return (
    <ul className="feature-list" data-testid="feature-list">
      {features.map((feature, index) => {
        const attributes = feature.attributes;
        const rawId = attributes.OBJECTID;
        const id = typeof rawId === "number" || typeof rawId === "string" ? rawId : index + 1;
        const target = { sourceId: QUICKSTART_SOURCE_ID, id };
        const label = String(attributes.NAME ?? attributes.name ?? attributes.STATUS ?? `Feature ${index + 1}`);
        const selected = isSelected(target);
        const isHovered = hovered !== null && hovered.sourceId === target.sourceId && hovered.id === target.id;
        return (
          <li key={String(id)} className={isHovered ? "hovered" : undefined}>
            <button
              type="button"
              aria-pressed={selected}
              className={selected ? "feature-row selected" : "feature-row"}
              onClick={() => toggle(target)}
            >
              {label}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
