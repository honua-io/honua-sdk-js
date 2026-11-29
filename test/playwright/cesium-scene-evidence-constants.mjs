/**
 * Values both sides of the packed-SDK scene evidence lanes agree on.
 *
 * Free of Node built-ins on purpose: the spec imports this module in Node to
 * answer requests, and the browser lanes import the same file over loopback, so
 * an expectation is never hand-copied between the two.
 *
 * @module
 */

/** Fixture anchor offshore of Honolulu, shared with the other Cesium lanes. */
export const SCENE_ANCHOR = Object.freeze({ longitude: -157.858, latitude: 21.307 });

/** The protected scene the envelope fixture publishes. */
export const PROTECTED_SCENE = Object.freeze({
  sceneId: "protected-harbor",
  /** The signed-in user's credential, sent only by the SDK client pipeline. */
  userCredential: "fixture-user-credential-7f3a",
  headerName: "X-Honua-Token",
  pathPrefix: "/scenes/protected-harbor/",
  envelopePath: "/scenes/protected-harbor/access-envelope",
  rootTileset: "tileset.json",
  nestedTileset: "district/tileset.json",
  rootContent: "root.glb",
  nestedContent: "district/textured.glb",
  nestedTexture: "district/facade.png",
  styleSidecar: "style.json",
});

/** Fixture control endpoints; never carry a credential. */
export const PROTECTED_SCENE_CONTROL = Object.freeze({
  revokeIssued: "/__fixture/protected/revoke-issued",
  envelopeTiming: "/__fixture/protected/envelope-timing",
  failEnvelopes: "/__fixture/protected/fail-envelopes",
  holdRefusals: "/__fixture/protected/hold-refusals",
  forbidAssets: "/__fixture/protected/forbid-assets",
});

/** The colour the protected scene's style sidecar paints its tiles. */
export const PROTECTED_STYLE_COLOR = "#33cc99";

/** An editable GeoServices point layer with Z values, for the scene edit lane. */
export const EDIT_SERVICE = Object.freeze({
  layerPath: "/fixtures/scene-edit/rest/services/Placements/FeatureServer/0",
  /** The same layer advertising `Query` only. */
  readOnlyLayerPath: "/fixtures/scene-edit-readonly/rest/services/Placements/FeatureServer/0",
  idField: "placement_id",
  editedFeature: "kiosk-1",
  neighbourFeature: "kiosk-2",
  verticalDatum: "ellipsoidal-wgs84",
});

/** Fixture control endpoints for the edit lane: concurrent remote changes. */
export const EDIT_SERVICE_CONTROL = Object.freeze({
  remoteUpdate: "/__fixture/scene-edit/remote-update",
  remoteDelete: "/__fixture/scene-edit/remote-delete",
});

/** Seed placements: two kiosks with an explicit height above the ellipsoid. */
export const EDIT_SEED_FEATURES = Object.freeze([
  Object.freeze({
    attributes: Object.freeze({ OBJECTID: 1, placement_id: "kiosk-1", label: "Kiosk 1", revision: 1 }),
    geometry: Object.freeze({ x: SCENE_ANCHOR.longitude - 0.002, y: SCENE_ANCHOR.latitude, z: 25 }),
  }),
  Object.freeze({
    attributes: Object.freeze({ OBJECTID: 2, placement_id: "kiosk-2", label: "Kiosk 2", revision: 1 }),
    geometry: Object.freeze({ x: SCENE_ANCHOR.longitude + 0.002, y: SCENE_ANCHOR.latitude, z: 30 }),
  }),
]);

/** Where the reviewed edit moves `kiosk-1`, keeping an explicit Z. */
export const EDIT_TARGET_PLACEMENT = Object.freeze({
  longitude: SCENE_ANCHOR.longitude - 0.001,
  latitude: SCENE_ANCHOR.latitude + 0.001,
  height: 42,
});
