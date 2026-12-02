import "@honua/app-platform/web-components";
import type {
  HonuaMeasurementElement,
  HonuaSketchControlElement,
  HonuaWebComponentController,
} from "@honua/app-platform/web-components";
import type * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

export interface SketchWidgetsHandle {
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

const MODE_BUTTON_MAP: Readonly<Record<string, string>> = {
  off: "#tool-cancel",
  point: "#tool-point",
  line: "#tool-line",
  polygon: "#tool-polygon",
};

function createSketchBridgeController(): HonuaWebComponentController<Record<string, unknown>> {
  return {
    getState: () => ({ status: "ready", layers: [], selection: [], filters: [], bookmarks: [] }),
    subscribe: () => () => undefined,
    canSketch: () => true,
    setSketchMode: (mode: string) => {
      const selector = MODE_BUTTON_MAP[mode];
      if (selector) document.querySelector<HTMLButtonElement>(selector)?.click();
    },
    setSketchSnapping: () => undefined,
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function createWorkbenchControls(map: maplibregl.Map): HTMLElement {
  const section = document.createElement("section");
  section.className = "honua-sketch-widgets";
  section.setAttribute("aria-label", "Honua sketch and measurement controls");
  section.style.cssText = "display:grid;gap:10px;margin-bottom:16px;";

  const sketchControl = document.createElement("honua-sketch-control") as HonuaSketchControlElement;
  sketchControl.setAttribute("label", "Sketch tools");
  sketchControl.controller = createSketchBridgeController();
  sketchControl.addEventListener("honua-sketch-change", (event) => {
    const mode = (event as CustomEvent<{ mode?: string }>).detail?.mode;
    const selector = mode ? MODE_BUTTON_MAP[mode] : undefined;
    if (selector) document.querySelector<HTMLButtonElement>(selector)?.click();
  });

  const measurement = document.createElement("honua-measurement") as HonuaMeasurementElement;
  measurement.setAttribute("label", "Measure geometry");
  measurement.map = map;

  section.append(sketchControl, measurement);
  const host = document.querySelector<HTMLElement>(".status-panel") ?? document.querySelector<HTMLElement>("aside");
  host?.prepend(section);
  return section;
}

/** Mount Honua map chrome, `<honua-sketch-control>`, `<honua-measurement>`, and viewport tracking. */
export function mountSketchHonuaWidgets(
  map: maplibregl.Map,
  initialCenter: readonly [number, number],
  initialZoom: number,
): SketchWidgetsHandle {
  const controls = mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "Honua Sketch Editing",
    initialCenter,
    initialZoom,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const widgets = createWorkbenchControls(map);
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: () => undefined,
  });

  return {
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => readCamera(map),
    dispose: () => {
      viewport.dispose();
      controls.dispose();
      widgets.remove();
    },
  };
}
