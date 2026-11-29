/**
 * The interaction components a `<honua-exploration>` element offers to its
 * interactions block: `map` and its `exploration-layers` from the bound map,
 * and every bound control with an `id` as both `widget:{id}` and
 * `control:{id}`, carrying the selection or change source its adapter defines.
 *
 * @module
 */

import type { ExplorationViewController, FilterClause } from "../exploration/types.js";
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

type StyleLayerLike = { source?: unknown; sourceLayer?: unknown; "source-layer"?: unknown };
type InteractionMap = InteractiveMap & { getLayer?(id: string): StyleLayerLike | undefined };

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** A `layer:{id}` component: the style layer's source and source layer, and a filter scoped to that source. */
function layerComponent(map: InteractionMap | undefined, layerId: string, view: ExplorationViewController) {
  const layer = map?.getLayer?.(layerId);
  const sourceId = text(layer?.source);
  const sourceLayer = text(layer?.sourceLayer) ?? text(layer?.["source-layer"]);
  const setFilter = (clause: FilterClause | undefined): void => {
    const scope = text(map?.getLayer?.(layerId)?.source) ?? sourceId;
    if (!clause) view.clearFilter(layerId);
    else view.setFilter(layerId, { ...clause, appliesTo: clause.appliesTo ?? (scope ? [scope] : undefined) });
  };
  return {
    layerId,
    setFilter,
    ...(map ? { map } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(sourceLayer ? { sourceLayer } : {}),
  } satisfies HonuaInteractionLayerComponent;
}

function layerComponents(
  map: MapHost,
  view: ExplorationViewController,
): Record<string, HonuaInteractionLayerComponent> {
  const interactive = map.map as InteractionMap | undefined;
  return Object.fromEntries(explorationLayerIds(map).map((id) => [id, layerComponent(interactive, id, view)]));
}

/**
 * Build the components an interactions block can reference from the bound
 * controls. A control is a `widget:` only when it is a source of `selection`,
 * and a `control:` only when it is a source of `change`, so a block naming
 * another event source fails to resolve rather than listening to someone else.
 */
export function explorationInteractionComponents(
  controls: readonly HTMLElement[],
  view: ExplorationViewController,
): HonuaInteractionComponents {
  const widgets: Record<string, HonuaInteractionWidgetComponent> = {};
  const members: Record<string, HonuaInteractionControlComponent> = {};
  const map = controls.find((element) => element.localName === "honua-map") as MapHost | undefined;
  for (const element of controls) {
    const adapter = HONUA_EXPLORATION_CONTROL_ADAPTERS.get(element.localName);
    if (!element.id || !adapter) continue;
    if (adapter.selectionSource) widgets[element.id] = { subscribeSelection: adapter.selectionSource(element) };
    else if (element.localName === "honua-feature-table") widgets[element.id] = {};
    if (adapter.changeSource) members[element.id] = { subscribeChange: adapter.changeSource(element) };
  }
  return {
    ...(map ? { map: mapComponent(map), layers: layerComponents(map, view) } : {}),
    widgets,
    controls: members,
  };
}
