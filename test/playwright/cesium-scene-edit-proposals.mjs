/**
 * Scene edit proposals for the edit lane: the capability declaration an app
 * builds from its source, the vertical context every proposal carries, the
 * server executor that applies a reviewed proposal through the SDK's
 * `Source.applyEdits`, and the unsupported proposals that must fail closed.
 *
 * @module
 */

import { EDIT_SEED_FEATURES, EDIT_SERVICE, EDIT_TARGET_PLACEMENT } from "./cesium-scene-evidence-constants.mjs";

export const VERTICAL_CONTEXT = Object.freeze({
  crs: "EPSG:4979",
  verticalDatum: EDIT_SERVICE.verticalDatum,
  altitudeReference: "ellipsoidal",
  precisionMeters: 0.01,
});

export const AUTHORIZATION_SCOPE = Object.freeze(["placements:edit"]);

export function sourceVersionOf(feature) {
  return `r${feature.attributes.revision}`;
}

export function editCapabilities(source, feature) {
  return {
    canEdit: source.supports("applyEdits"),
    supportsZ: true,
    supportedGeometryKinds: ["point", "model-placement"],
    supportedVerticalDatums: [EDIT_SERVICE.verticalDatum],
    supportedAltitudeReferences: ["ellipsoidal", "relative-to-ground"],
    sourceVersion: sourceVersionOf(feature),
    authorizationScope: [...AUTHORIZATION_SCOPE],
  };
}

export async function queryPlacements(source) {
  const result = await source.query({ returnGeometry: true, outSr: 4326 });
  return result.features;
}

function seedPlacement(featureId) {
  const seed = EDIT_SEED_FEATURES.find((feature) => feature.attributes.placement_id === featureId);
  return { coordinates: [seed.geometry.x, seed.geometry.y, seed.geometry.z], attributes: { label: seed.attributes.label } };
}

/** The reviewed move: `kiosk-1` to the target placement, Z kept explicit. */
export function moveProposalOptions(sourceId, capabilities) {
  const { longitude, latitude, height } = EDIT_TARGET_PLACEMENT;
  return {
    proposalId: "move-kiosk-1",
    sourceId,
    featureId: EDIT_SERVICE.editedFeature,
    operation: "update",
    geometryKind: "point",
    before: seedPlacement(EDIT_SERVICE.editedFeature),
    after: { coordinates: [longitude, latitude, height], attributes: { label: "Kiosk 1 (moved)" } },
    verticalContext: VERTICAL_CONTEXT,
    capabilities,
  };
}

/** Each variant breaks exactly one thing the scene edit contract requires. */
export function unsupportedProposalVariants(base, readOnlyCapabilities) {
  const flattened = { ...base.after, coordinates: base.after.coordinates.slice(0, 2) };
  return [
    { id: "geometry", code: "scene-edit-geometry-unsupported", options: { ...base, geometryKind: "polygon" } },
    {
      id: "vertical-datum",
      code: "scene-edit-vertical-reference-unsupported",
      options: { ...base, verticalContext: { ...VERTICAL_CONTEXT, verticalDatum: "NAVD88" } },
    },
    {
      id: "altitude-reference",
      code: "scene-edit-vertical-reference-unsupported",
      options: { ...base, verticalContext: { ...VERTICAL_CONTEXT, altitudeReference: "absolute-orthometric" } },
    },
    { id: "z-flattening", code: "scene-edit-z-flattening-forbidden", options: { ...base, after: flattened } },
    {
      id: "read-only-source",
      code: "scene-edit-capability-denied",
      options: { ...base, capabilities: readOnlyCapabilities },
    },
  ];
}

/**
 * Apply a reviewed proposal through `Source.applyEdits`, then read the row back
 * so the receipt carries the source version the server now holds. The update
 * geometry is the feature service's own point shape, Z included.
 */
export function sourceEditExecutor(source, objectId) {
  return async (proposal) => {
    const [longitude, latitude, height] = proposal.after.coordinates;
    const result = await source.applyEdits({
      updates: [
        {
          id: objectId,
          geometry: { x: longitude, y: latitude, z: height, spatialReference: { wkid: 4326 } },
          attributes: { OBJECTID: objectId, ...proposal.after.attributes },
        },
      ],
    });
    if (!result.updated[0]?.success) throw new Error(`applyEdits refused feature ${objectId}.`);
    const placements = await queryPlacements(source);
    const applied = placements.find((feature) => feature.attributes.placement_id === proposal.featureId);
    return { receiptId: `applyEdits:${objectId}:${sourceVersionOf(applied)}`, sourceVersion: sourceVersionOf(applied) };
  };
}
