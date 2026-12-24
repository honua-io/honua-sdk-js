import type { ExplorationContext, HonuaExplorationElement } from "@honua/ui";
import { ExplorationProvider, useFilters, useMetric, useSelection } from "@honua/ui/react";
import { useCallback, useState } from "react";

function AreaSummary() {
  const count = useMetric("count");
  const { feature } = useSelection();
  const { clearFilters } = useFilters();
  const areas = count.status === "ready" ? `${count.value} areas` : count.status === "failed" ? "No answer" : "Loading…";
  return (
    <section className="honua-panel" aria-live="polite">
      <p>{areas}</p>
      <p>{feature ? `Selected: ${feature.properties?.name}` : "Select an area on the map."}</p>
      <button type="button" onClick={() => clearFilters()}>
        Show all areas
      </button>
    </section>
  );
}

export function App() {
  const [context, setContext] = useState<ExplorationContext | null>(null);
  const connect = useCallback((element: HonuaExplorationElement | null) => setContext(element?.context ?? null), []);

  return (
    <honua-exploration ref={connect} source="/operations-areas.geojson" layout="canvas" surface="glass">
      <honua-map
        basemap="none"
        preset="categorical"
        field="status"
        popup-title="{name}"
        popup-fields="status,category"
      />
      <div slot="left">
        <honua-filter-builder fields="status,category" />
      </div>
      <div slot="right">
        {context && (
          <ExplorationProvider context={context}>
            <AreaSummary />
          </ExplorationProvider>
        )}
        <honua-legend title="Status" interactive />
      </div>
    </honua-exploration>
  );
}
