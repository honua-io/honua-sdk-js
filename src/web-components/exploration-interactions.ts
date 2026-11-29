/**
 * The interaction components a `<honua-exploration>` element offers to its
 * interactions block: `map` and its `exploration-layers` from the bound map,
 * and every bound control with an `id` as both `widget:{id}` and
 * `control:{id}`, carrying the selection or change source its adapter defines.
 *
 * @module
 */

import type {
  HonuaInteractionComponents,
  HonuaInteractionControlComponent,
  HonuaInteractionLayerComponent,
  HonuaInteractionMapComponent,
  HonuaInteractionWidgetComponent,
} from "../interactions/declarative.js";
import type { InteractiveMap } from "../interactions/feature-state.js";
import { HONUA_EXPLORATION_CONTROL_ADAPTERS } from "./exploration-adapters.js";
import { explorationLayerIds } from "./exploration-controller-link.js";
import type { HonuaViewportState, HonuaWebComponentController } from "./types.js";

type MapHost = HTMLElement & { controller?: HonuaWebComponentController; map?: unknown };

function mapComponent(map: MapHost): HonuaInteractionMapComponent {
  return { setViewport: (viewport) => map.controller?.setViewport(viewport as HonuaViewportState) };
}

function layerComponents(map: MapHost): Record<string, HonuaInteractionLayerComponent> {
  const layers: Record<string, HonuaInteractionLayerComponent> = {};
  const interactive = map.map as InteractiveMap | undefined;
  for (const id of explorationLayerIds(map)) {
    layers[id] = interactive ? { map: interactive, layerId: id } : { layerId: id };
  }
  return layers;
}

/** Build the components an interactions block can reference from the bound controls. */
export function explorationInteractionComponents(controls: readonly HTMLElement[]): HonuaInteractionComponents {
  const widgets: Record<string, HonuaInteractionWidgetComponent> = {};
  const members: Record<string, HonuaInteractionControlComponent> = {};
  const map = controls.find((element) => element.localName === "honua-map") as MapHost | undefined;
  for (const element of controls) {
    if (!element.id) continue;
    const adapter = HONUA_EXPLORATION_CONTROL_ADAPTERS.get(element.localName);
    widgets[element.id] = adapter?.selectionSource ? { subscribeSelection: adapter.selectionSource(element) } : {};
    members[element.id] = adapter?.changeSource ? { subscribeChange: adapter.changeSource(element) } : {};
  }
  return {
    ...(map ? { map: mapComponent(map), layers: layerComponents(map) } : {}),
    widgets,
    controls: members,
  };
}
