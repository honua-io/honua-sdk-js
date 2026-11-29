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

const LAYERS = [
  [EDIT_SERVICE.layerPath, "Query,Editing,Update"],
  [EDIT_SERVICE.readOnlyLayerPath, "Query"],
];

function updatedFeature(feature, update) {
  return {
    geometry: { ...update.geometry },
    attributes: { ...feature.attributes, ...update.attributes, revision: feature.attributes.revision + 1 },
  };
}

/** The layer's rows and every edit the server received. */
class SceneEditRoutes {
  #features = structuredClone(EDIT_SEED_FEATURES);
  #appliedEdits = [];
  #queries = [];

  async handle(exchange) {
    return (await this.#handleLayer(exchange)) || (await this.#handleControl(exchange));
  }

  evidence() {
    return {
      features: structuredClone(this.#features),
      appliedEdits: structuredClone(this.#appliedEdits),
      queries: structuredClone(this.#queries),
    };
  }

  /** Like a GeoServices layer, Z is returned only when the query asks for it with `returnZ=true`. */
  #query(params) {
    const returnZ = params.get("returnZ") === "true";
    this.#queries.push({ returnZ });
    const features = this.#features.map((feature) => {
      const { z: _omitted, ...planar } = feature.geometry;
      return returnZ ? feature : { ...feature, geometry: planar };
    });
    return queryResponse(features);
  }

  #applyUpdate(update) {
    const objectId = update.attributes?.OBJECTID;
    const index = this.#features.findIndex((entry) => entry.attributes.OBJECTID === objectId);
    if (index < 0) return { objectId, success: false, error: { code: 1018, description: "Not found" } };
    this.#features[index] = updatedFeature(this.#features[index], update);
    return { objectId, success: true };
  }

  async #handleApplyEdits(exchange) {
    const form = new URLSearchParams(await exchange.readText());
    const updates = JSON.parse(form.get("updates") ?? "[]");
    this.#appliedEdits.push({ updates, adds: form.get("adds"), deletes: form.get("deletes") });
    const updateResults = updates.map((update) => this.#applyUpdate(update));
    exchange.sendJson(200, { addResults: [], updateResults, deleteResults: [] });
  }

  #remoteUpdate({ placementId, label }) {
    this.#features = this.#features.map((feature) =>
      feature.attributes.placement_id === placementId
        ? { ...feature, attributes: { ...feature.attributes, label, revision: feature.attributes.revision + 1 } }
        : feature,
    );
  }

  async #handleControl(exchange) {
    const { pathname } = exchange.url;
    if (!Object.values(EDIT_SERVICE_CONTROL).includes(pathname)) return false;
    const body = await exchange.readJson();
    if (pathname === EDIT_SERVICE_CONTROL.remoteUpdate) this.#remoteUpdate(body);
    if (pathname === EDIT_SERVICE_CONTROL.remoteDelete) {
      this.#features = this.#features.filter((feature) => feature.attributes.placement_id !== body.placementId);
    }
    exchange.sendJson(200, { features: this.#features, appliedEdits: this.#appliedEdits.length });
    return true;
  }

  async #handleLayer(exchange) {
    const { pathname } = exchange.url;
    for (const [layerPath, capabilities] of LAYERS) {
      if (pathname === layerPath) exchange.sendJson(200, layerMetadata(capabilities));
      else if (pathname === `${layerPath}/query`) exchange.sendJson(200, this.#query(exchange.url.searchParams));
      else if (pathname === `${layerPath}/applyEdits` && capabilities.includes("Update")) await this.#handleApplyEdits(exchange);
      else continue;
      return true;
    }
    return false;
  }
}

/** Routes plus the edits the server actually received, for the spec. */
export function createSceneEditRoutes() {
  return new SceneEditRoutes();
}
