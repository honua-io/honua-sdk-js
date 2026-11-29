/**
 * The linked views of the scene edit lane: a live MapLibre map, the live
 * Cesium viewer, and the application's `SceneStore` (the details/table view),
 * joined by the SDK's state synchronizer.
 *
 * The map and globe bind through the shipped `createMapLibreStateSyncPort` and
 * `createCesiumStateSyncPort`. The store has no shipped port, so the lane binds
 * it through the public `SceneStateSyncPort` interface: store selection and
 * detail changes are published, and deliveries from the renderers are
 * dispatched back into the store. Receipt reconciliation intents enter at the
 * store, exactly where an application would dispatch them.
 *
 * @module
 */

import * as maplibregl from "/node_modules/maplibre-gl/dist/maplibre-gl.mjs";

import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import { createHost } from "./cesium-scene-evidence-page.mjs";

const PLACEMENT_LAYER = "placements";

/** The feature service's point rows as the GeoJSON the 2D map draws. */
export function placementCollection(features) {
  return {
    type: "FeatureCollection",
    features: features.map(({ geometry: { x, y, z }, attributes }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: z === undefined ? [x, y] : [x, y, z] },
      properties: attributes,
    })),
  };
}

export async function createPlacementMap(sourceId, features) {
  const map = new maplibregl.Map({
    container: createHost("map-host"),
    style: {
      version: 8,
      sources: { [sourceId]: { type: "geojson", promoteId: "placement_id", data: placementCollection(features) } },
      layers: [{ id: PLACEMENT_LAYER, type: "circle", source: sourceId, paint: { "circle-radius": 8 } }],
    },
    center: [SCENE_ANCHOR.longitude, SCENE_ANCHOR.latitude],
    zoom: 14,
    attributionControl: false,
  });
  await new Promise((resolve, reject) => {
    map.once("load", resolve);
    map.once("error", (event) => reject(event.error));
  });
  return map;
}

/** Placement ids the 2D map actually draws at a geographic position. */
export function renderedOnMap(map, [longitude, latitude]) {
  const point = map.project([longitude, latitude]);
  return map
    .queryRenderedFeatures([
      [point.x - 4, point.y - 4],
      [point.x + 4, point.y + 4],
    ])
    .map((feature) => feature.properties.placement_id);
}

/** The store holds selection and detail exactly; every other slice stays declared unsupported. */
function workspaceMappings(scene) {
  const exact = (slice) => ({ inbound: "exact", outbound: "exact", code: `workspace-${slice}`, message: `The store holds ${slice} as-is.` });
  return { ...scene.defaultSceneStateSyncMappings("custom"), selection: exact("selection"), detail: exact("detail") };
}

function createWorkspacePort(scene, store, identity) {
  let sequence = 0;
  let applying = false;
  const input = (slice, value) => ({
    kind: "honua.scene-state-sync",
    version: "1.0",
    sequence: ++sequence,
    emittedAt: new Date().toISOString(),
    slice,
    value,
    identity,
  });
  return {
    id: "workspace",
    renderer: "custom",
    mappings: workspaceMappings(scene),
    subscribe(listener) {
      const publish = (slice) => () => applying || listener(input(slice, store.state[slice]));
      const releases = [store.subscribe("selection", publish("selection")), store.subscribe("detail", publish("detail"))];
      return () => releases.forEach((release) => release());
    },
    apply({ envelope }) {
      if (envelope.slice !== "selection") return;
      applying = true;
      store.dispatch({ kind: "set-selection", selection: envelope.value, source: "scene" });
      applying = false;
    },
  };
}

/** Join map, globe, and store; entity ids follow the entity mount's `<source>:s:<feature id>` scheme. */
export function linkViews({ scene, viewer, map, store, identity }) {
  const entityPrefix = `${identity.sourceId}:s:`;
  const mapPort = scene.createMapLibreStateSyncPort(map, { id: "map-2d", identity, filterLayers: [PLACEMENT_LAYER] });
  const globePort = scene.createCesiumStateSyncPort(viewer, {
    id: "globe-3d",
    identity,
    entityIdForTarget: (target) => `${entityPrefix}${target.id}`,
    targetForEntityId: (entityId) => ({ sourceId: identity.sourceId, id: entityId.slice(entityPrefix.length) }),
  });
  const sync = scene.createSceneStateSynchronizer({
    applicationId: "scene-edit-round-trip",
    ports: [mapPort, globePort, createWorkspacePort(scene, store, identity)],
    coalesceMs: 0,
  });
  return {
    sync,
    mapPort,
    entityId: (featureId) => `${entityPrefix}${featureId}`,
    mapFeatureState: (featureId) => map.getFeatureState({ source: identity.sourceId, id: featureId }),
    dispose() {
      sync.dispose();
      mapPort.dispose();
      globePort.dispose();
    },
  };
}
