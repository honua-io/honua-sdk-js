/**
 * An editable GeoServices point layer with Z, for the scene edit round trip.
 *
 * It answers layer metadata, `/query`, and `/applyEdits` the way the SDK's REST
 * transport speaks them, keeps every feature's Z through an update, and bumps a
 * per-feature `revision` that stands in for the source version. A read-only
 * twin of the same layer advertises `Query` only. Control endpoints make the
 * concurrent remote changes a realtime subscription would report: another
 * writer moving a feature, or deleting one.
 *
 * @module
 */

import { EDIT_SEED_FEATURES, EDIT_SERVICE, EDIT_SERVICE_CONTROL } from "./cesium-scene-evidence-constants.mjs";

const FIELDS = [
  { name: "OBJECTID", type: "esriFieldTypeOID", alias: "OBJECTID", editable: false },
  { name: "placement_id", type: "esriFieldTypeString", alias: "Placement", length: 32, editable: false },
  { name: "label", type: "esriFieldTypeString", alias: "Label", length: 64, editable: true },
  { name: "revision", type: "esriFieldTypeInteger", alias: "Revision", editable: true },
];

function layerMetadata(capabilities) {
  return {
    currentVersion: 11.2,
    id: 0,
    name: "Placements",
    type: "Feature Layer",
    geometryType: "esriGeometryPoint",
    hasZ: true,
    capabilities,
    supportedQueryFormats: "JSON",
    objectIdField: "OBJECTID",
    advancedQueryCapabilities: { supportsPagination: true },
    extent: { xmin: -157.95, ymin: 21.25, xmax: -157.75, ymax: 21.35, spatialReference: { wkid: 4326 } },
    fields: FIELDS,
  };
}

function queryResponse(features) {
  return {
    objectIdFieldName: "OBJECTID",
    geometryType: "esriGeometryPoint",
    hasZ: true,
    spatialReference: { wkid: 4326 },
    fields: FIELDS,
    features,
    exceededTransferLimit: false,
  };
}

function applyUpdates(state, updates) {
  return updates.map((update) => {
    const feature = state.features.find((entry) => entry.attributes.OBJECTID === update.attributes?.OBJECTID);
    if (!feature) return { objectId: update.attributes?.OBJECTID, success: false, error: { code: 1018, description: "Not found" } };
    feature.geometry = { ...update.geometry };
    feature.attributes = { ...feature.attributes, ...update.attributes, revision: feature.attributes.revision + 1 };
    return { objectId: feature.attributes.OBJECTID, success: true };
  });
}

async function handleApplyEdits(exchange, state) {
  const form = new URLSearchParams(await exchange.readText());
  const updates = JSON.parse(form.get("updates") ?? "[]");
  state.appliedEdits.push({ updates, adds: form.get("adds"), deletes: form.get("deletes") });
  exchange.sendJson(200, { addResults: [], updateResults: applyUpdates(state, updates), deleteResults: [] });
}

function placement(state, placementId) {
  return state.features.find((feature) => feature.attributes.placement_id === placementId);
}

async function handleControl(exchange, state) {
  const { pathname } = exchange.url;
  if (!Object.values(EDIT_SERVICE_CONTROL).includes(pathname)) return false;
  const body = await exchange.readJson();
  if (pathname === EDIT_SERVICE_CONTROL.remoteUpdate) {
    const feature = placement(state, body.placementId);
    feature.attributes = { ...feature.attributes, label: body.label, revision: feature.attributes.revision + 1 };
  }
  if (pathname === EDIT_SERVICE_CONTROL.remoteDelete) {
    state.features = state.features.filter((feature) => feature.attributes.placement_id !== body.placementId);
  }
  exchange.sendJson(200, { features: state.features, appliedEdits: state.appliedEdits.length });
  return true;
}

async function handleLayer(exchange, state) {
  const { pathname } = exchange.url;
  for (const [layerPath, capabilities] of [
    [EDIT_SERVICE.layerPath, "Query,Editing,Update"],
    [EDIT_SERVICE.readOnlyLayerPath, "Query"],
  ]) {
    if (pathname === layerPath) exchange.sendJson(200, layerMetadata(capabilities));
    else if (pathname === `${layerPath}/query`) exchange.sendJson(200, queryResponse(state.features));
    else if (pathname === `${layerPath}/applyEdits` && layerPath === EDIT_SERVICE.layerPath) await handleApplyEdits(exchange, state);
    else continue;
    return true;
  }
  return false;
}

/** Routes plus the edits the server actually received, for the spec. */
export function createSceneEditRoutes() {
  const state = { features: structuredClone(EDIT_SEED_FEATURES), appliedEdits: [] };
  return {
    async handle(exchange) {
      return (await handleLayer(exchange, state)) || (await handleControl(exchange, state));
    },
    evidence: () => ({ features: structuredClone(state.features), appliedEdits: structuredClone(state.appliedEdits) }),
  };
}
