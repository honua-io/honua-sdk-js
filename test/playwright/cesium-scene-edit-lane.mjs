/**
 * One scene-aware placement edit, end to end, on the packed SDK.
 *
 * A feature picked on the live globe becomes a 3D placement proposal; a
 * concurrent remote change sends it back to review; the reviewer approves; it
 * is applied through `Source.applyEdits` against a real HTTP feature service;
 * and the receipt's reconciliation intents, dispatched into the application's
 * `SceneStore`, reach the live MapLibre map and the live Cesium viewer through
 * the state synchronizer. Unsupported proposals and a remote deletion must
 * produce diagnostics or clear linked state without mutating anything.
 *
 * @module
 */

import { EDIT_SERVICE, EDIT_SERVICE_CONTROL, EDIT_TARGET_PLACEMENT, SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import {
  createHost,
  createViewer,
  errorSummary,
  loadPackedSdk,
  lookDown,
  pickedEntityIds,
  postControl,
  registerLane,
  rejectionOf,
  renderFrames,
  renderUntil,
} from "./cesium-scene-evidence-page.mjs";
import {
  editCapabilities,
  moveProposalOptions,
  queryPlacements,
  sourceEditExecutor,
  unsupportedProposalVariants,
} from "./cesium-scene-edit-proposals.mjs";
import { createPlacementMap, linkViews, placementCollection, renderedOnMap } from "./cesium-scene-edit-sync.mjs";

const QUERY = { pagination: { limit: 50 }, returnGeometry: true, outSr: 4326 };

async function connectLayer(sdk, planner, layerPath) {
  const honua = sdk.createHonua();
  const connection = await honua.connect({ url: new URL(layerPath, location.origin).href, protocol: "geoservices-feature-service" });
  const source = connection.source();
  const plan = planner.explainQuery({ descriptor: source.descriptor, query: QUERY });
  return { source, plan, close: async () => (await connection.dispose(), await honua.dispose()) };
}

async function openEditScene() {
  const loaded = await loadPackedSdk();
  const { scene, sdk, planner, Cesium } = loaded;
  const viewer = createViewer(Cesium, createHost());
  lookDown(Cesium, viewer, { ...SCENE_ANCHOR, height: 1_200 });
  const editable = await connectLayer(sdk, planner, EDIT_SERVICE.layerPath);
  const readOnly = await connectLayer(sdk, planner, EDIT_SERVICE.readOnlyLayerPath);
  const mounted = await scene.mountSourceToCesium(viewer.entities, editable.source, editable.plan, {
    featureIdField: EDIT_SERVICE.idField,
    verticalDatum: EDIT_SERVICE.verticalDatum,
  });
  const sourceId = mounted.sourceId;
  const map = await createPlacementMap(sourceId, await queryPlacements(editable.source));
  const store = scene.createSceneStore();
  const identity = { sourceId, schemaVersion: "v1", sourceVersion: "r1", planId: "scene-edit", planFingerprint: `sha256:${"c".repeat(64)}` };
  const links = linkViews({ scene, viewer, map, store, identity });
  const close = async () => {
    links.dispose();
    mounted.dispose();
    map.remove();
    await editable.close();
    await readOnly.close();
  };
  return { ...loaded, viewer, editable, readOnly, mounted, map, store, links, sourceId, close };
}

async function refreshViews(context) {
  await context.mounted.refresh();
  const placements = await queryPlacements(context.editable.source);
  context.map.getSource(context.sourceId).setData(placementCollection(placements));
  await new Promise((resolve) => context.map.once("idle", resolve));
  await renderFrames(context.viewer, 4);
  return placements;
}

async function dispatchIntents(context, intents) {
  for (const intent of intents) context.store.dispatch(intent);
  await context.links.sync.flush();
}

function pickFeature(context, featureId) {
  const { Cesium, viewer, scene, sourceId } = context;
  const entity = viewer.entities.getById(context.links.entityId(featureId));
  const windowPosition = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, entity.position.getValue(viewer.clock.currentTime));
  return scene.pickNormalizedSceneFeature(viewer.scene, windowPosition, { defaultSourceId: sourceId });
}

function placementOnGlobe(context, featureId) {
  const { Cesium, viewer } = context;
  const entity = viewer.entities.getById(context.links.entityId(featureId));
  if (!entity) return undefined;
  const position = entity.position.getValue(viewer.clock.currentTime);
  const cartographic = Cesium.Cartographic.fromCartesian(position);
  return {
    longitude: Cesium.Math.toDegrees(cartographic.longitude),
    latitude: Cesium.Math.toDegrees(cartographic.latitude),
    height: cartographic.height,
    picked: pickedEntityIds(Cesium, viewer, position).includes(entity.id),
  };
}

function linkedState(context, featureId) {
  return {
    selectedEntityId: context.viewer.selectedEntity?.id ?? null,
    mapFeatureState: context.links.mapFeatureState(featureId),
    storeSelection: context.store.state.selection,
    storeDetail: context.store.state.detail,
    syncDiagnostics: context.links.sync.snapshot.diagnostics.map(({ code, portId, slice, message }) => `${code} ${portId} ${slice} ${message}`),
  };
}

async function reviewedMoveRoundTrip(context) {
  const { scene, editable, sourceId } = context;
  const pick = pickFeature(context, EDIT_SERVICE.editedFeature);
  const [seed] = (await queryPlacements(editable.source)).filter((feature) => feature.attributes.placement_id === pick.featureId);
  const proposal = scene.createSceneEditProposal(moveProposalOptions(sourceId, editCapabilities(editable.source, seed)));
  await postControl(EDIT_SERVICE_CONTROL.remoteUpdate, { placementId: pick.featureId, label: "Kiosk 1 (renamed remotely)" });
  const remote = scene.reconcileSceneEditWithRealtime(proposal, { kind: "updated", sourceId, featureId: pick.featureId, sourceVersion: "r2" });
  await dispatchIntents(context, remote.reconciliationIntents);
  const detailWhileInReview = context.store.state.detail.status;
  const unreviewedApply = await rejectionOf(() =>
    scene.applySceneEditProposal({ proposal: remote.proposal, execute: sourceEditExecutor(editable.source, seed.attributes.OBJECTID) }),
  );
  const approved = scene.approveSceneEditProposal(remote.proposal);
  const receipt = await scene.applySceneEditProposal({ proposal: approved, execute: sourceEditExecutor(editable.source, seed.attributes.OBJECTID) });
  const placements = await refreshViews(context);
  await dispatchIntents(context, receipt.reconciliationIntents);
  const { longitude, latitude } = EDIT_TARGET_PLACEMENT;
  return {
    pick: { resolved: pick.resolved, kind: pick.kind, featureId: pick.featureId, selectionTarget: pick.selectionTarget },
    statuses: { created: proposal.status, afterRemoteUpdate: remote.proposal.status, approved: approved.status },
    remoteDiagnostics: remote.proposal.diagnostics.map(({ code }) => code),
    remoteSelectionCleared: remote.clearSelection,
    detailWhileInReview,
    unreviewedApply,
    proposal: { verticalContext: proposal.verticalContext, sourceVersion: proposal.sourceVersion, authorizationScope: proposal.authorizationScope },
    receipt,
    globe: placementOnGlobe(context, pick.featureId),
    mapRendered: renderedOnMap(context.map, [longitude, latitude]),
    linked: linkedState(context, pick.featureId),
    serverRow: placements.find((feature) => feature.attributes.placement_id === pick.featureId),
  };
}

async function unsupportedProposals(context) {
  const { scene, editable, readOnly, sourceId } = context;
  const [seed] = (await queryPlacements(editable.source)).filter((feature) => feature.attributes.placement_id === EDIT_SERVICE.neighbourFeature);
  const base = { ...moveProposalOptions(sourceId, editCapabilities(editable.source, seed)), featureId: EDIT_SERVICE.neighbourFeature };
  const placementBefore = placementOnGlobe(context, EDIT_SERVICE.neighbourFeature);
  const rows = [];
  for (const variant of unsupportedProposalVariants(base, editCapabilities(readOnly.source, seed))) {
    const proposal = scene.createSceneEditProposal(variant.options);
    const apply = await rejectionOf(() => scene.applySceneEditProposal({ proposal, execute: sourceEditExecutor(editable.source, seed.attributes.OBJECTID) }));
    rows.push({ id: variant.id, expected: variant.code, status: proposal.status, codes: proposal.diagnostics.map(({ code }) => code), apply });
  }
  await refreshViews(context);
  return { rows, readOnlyCanEdit: readOnly.source.supports("applyEdits"), placementBefore, placementAfter: placementOnGlobe(context, EDIT_SERVICE.neighbourFeature) };
}

async function remoteDeletion(context) {
  const { scene, editable, viewer, sourceId } = context;
  const featureId = EDIT_SERVICE.neighbourFeature;
  const [seed] = (await queryPlacements(editable.source)).filter((feature) => feature.attributes.placement_id === featureId);
  const proposal = scene.createSceneEditProposal({ ...moveProposalOptions(sourceId, editCapabilities(editable.source, seed)), featureId });
  viewer.selectedEntity = viewer.entities.getById(context.links.entityId(featureId));
  await context.links.sync.flush();
  const selectedBefore = linkedState(context, featureId);
  await postControl(EDIT_SERVICE_CONTROL.remoteDelete, { placementId: featureId });
  const reconciled = scene.reconcileSceneEditWithRealtime(proposal, { kind: "deleted", sourceId, featureId });
  await dispatchIntents(context, reconciled.reconciliationIntents);
  await refreshViews(context);
  const apply = await rejectionOf(() => scene.applySceneEditProposal({ proposal: reconciled.proposal, execute: sourceEditExecutor(editable.source, seed.attributes.OBJECTID) }));
  return {
    selectedBefore,
    status: reconciled.proposal.status,
    clearSelection: reconciled.clearSelection,
    codes: reconciled.proposal.diagnostics.map(({ code }) => code),
    linkedAfter: linkedState(context, featureId),
    entityAfter: viewer.entities.getById(context.links.entityId(featureId)) !== undefined,
    apply,
  };
}

async function runSceneEdit() {
  const context = await openEditScene();
  try {
    const started = performance.now();
    const ready = await renderUntil(context.viewer, () => pickFeature(context, EDIT_SERVICE.editedFeature).resolved, 20_000);
    const roundTrip = await reviewedMoveRoundTrip(context);
    const unsupported = await unsupportedProposals(context);
    const deletion = await remoteDeletion(context);
    return { ready, roundTrip, unsupported, deletion, timings: { laneMs: performance.now() - started } };
  } catch (error) {
    return { failure: { ...errorSummary(error), stack: error?.stack } };
  } finally {
    await context.close();
    context.viewer.destroy();
  }
}

registerLane("sceneEdit", { run: runSceneEdit });
