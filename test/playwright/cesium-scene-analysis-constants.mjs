/**
 * Layout and expectations both sides of the scene analysis lanes agree on.
 * Free of Node built-ins: the spec and the browser lanes import this one file.
 *
 * Offsets are in degrees from the shared scene anchor and keep every target
 * inside the nadir view of a 1.5 km top-down camera, well apart on screen, so a
 * pick at one target can only resolve that target.
 *
 * @module
 */

import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";

function offset(longitudeOffset, latitudeOffset, height = 0) {
  return Object.freeze({
    longitude: SCENE_ANCHOR.longitude + longitudeOffset,
    latitude: SCENE_ANCHOR.latitude + latitudeOffset,
    height,
  });
}

/** Where each pickable target sits. The point cloud and glTF tileset keep the symbology routes' placement. */
export const PICK_TARGETS = Object.freeze({
  entity: offset(-0.003, 0, 0),
  model: offset(0.003, 0, 0),
  pointCloud: offset(0, 0, 0),
  tileset: offset(0, 0.0035, 0),
  empty: offset(0.0045, -0.0045, 0),
});

/** The entity follows the source mount's `honua-<source>:s:<feature id>` id scheme. */
export const PICK_ENTITY = Object.freeze({
  id: "honua-harbour:s:kiosk-1",
  sourceId: "harbour-assets",
  featureId: "kiosk-1",
});

export const PICK_MODEL_ID = "harbour-crane";

/** The two ends of the known-answer measurement: the entity and the model positions, 30 m apart in height. */
export const MEASURED_SEGMENT = Object.freeze([
  Object.freeze({ ...PICK_TARGETS.entity, height: 10 }),
  Object.freeze({ ...PICK_TARGETS.model, height: 40 }),
]);

/** Two saved views and two scene instants, for the bookmark round trip. */
export const BOOKMARK_VIEWS = Object.freeze({
  saved: Object.freeze({ ...offset(-0.001, -0.004, 1_200), heading: 30, pitch: -45, roll: 0 }),
  elsewhere: Object.freeze({ ...offset(0.002, 0.003, 3_000), heading: 200, pitch: -80, roll: 0 }),
  savedTime: "2026-06-21T05:30:00Z",
  elsewhereTime: "2026-06-21T20:00:00Z",
});

/** Bookmark metadata the round trip must keep. */
export const BOOKMARK_FRAME = Object.freeze({ projection: "EPSG:4978", verticalDatum: "ellipsoidal-wgs84" });

/** Where the browser lane loads the scene panels, bundled from source by the spec's route. */
export const SCENE_CONTROLS_MODULE = "/__fixture/scene-controls.js";
