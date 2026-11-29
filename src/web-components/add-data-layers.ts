/**
 * Drawing a read session layer on a map and listing it in a controller, and
 * removing it again from exactly the map and controller it was added to.
 */

import { type PmtilesModuleLike, describePmtilesArchive } from "../contract/pmtiles.js";
import { ensurePmtilesProtocol } from "../runtime/pmtiles-protocol.js";
import { removeGeoJsonOverlay } from "./map-overlay.js";
import {
  type GeoJsonOverlay,
  type HonuaPanelOverlayMap,
  hideOverlay,
  raiseOverlay,
  setOverlayOpacity,
  showGeoJsonOverlay,
  showOverlay,
  showTileOverlay,
} from "./panel-overlay.js";
import {
  type HonuaSessionData,
  HonuaSessionDataError,
  type HonuaSessionDataFormat,
  invalidContent,
} from "./session-data-types.js";
import type { HonuaLayerModel, HonuaWebComponentController } from "./types.js";

/** A layer `<honua-add-data>` added. */
export interface HonuaSessionLayer {
  readonly id: string;
  readonly name: string;
  readonly format: HonuaSessionDataFormat;
  /** Feature count; absent for tile archives. */
  readonly featureCount?: number;
  /** CSV rows left out for missing or out-of-range coordinates. */
  readonly skippedRows?: number;
}

/** Where a layer is drawn, so it is removed from that map and controller even after they are replaced. */
export interface SessionLayerTarget {
  readonly map: HonuaPanelOverlayMap;
  readonly controller: HonuaWebComponentController | undefined;
}

export interface AttachedSessionLayer extends HonuaSessionLayer {
  readonly target: SessionLayerTarget;
  readonly overlay: GeoJsonOverlay;
  readonly release?: () => void;
  readonly visible: boolean;
  readonly opacity: number;
}

export interface AttachSessionLayerOptions {
  /** The `PMTiles` class bundled apps supply to read an archive's layers. */
  readonly pmtiles?: PmtilesModuleLike;
  /** Called after every asynchronous step; throws when the panel that asked for the layer is gone. */
  readonly assertLive: () => void;
}

const SESSION_PAINT = { color: "#7c3aed", fillOpacity: 0.35 } as const;
const PMTILES_SCHEME = "pmtiles://";
let nextSessionLayer = 0;

function sessionLayerId(name: string): string {
  nextSessionLayer += 1;
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "data";
  return `session:${slug}-${nextSessionLayer}`;
}

/** Draw `data` on the target map and add it to the target controller's layer list. */
export async function attachSessionLayer(
  data: HonuaSessionData,
  target: SessionLayerTarget,
  options: AttachSessionLayerOptions,
): Promise<AttachedSessionLayer> {
  const id = sessionLayerId(data.name);
  const base = { id, name: data.name, format: data.format, target, visible: true, opacity: 1 };
  if (data.kind === "tiles") return { ...base, ...(await attachArchive(data, { id, target, options })) };
  options.assertLive();
  const overlay = drawn(showGeoJsonOverlay(target.map, { id, data: data.data, paint: SESSION_PAINT }));
  listSessionLayer(target, {
    id,
    overlay,
    model: layerModel({ id, title: data.name, type: "geojson", format: data.format }),
  });
  return {
    ...base,
    overlay,
    featureCount: data.data.features.length,
    ...(data.skippedRows ? { skippedRows: data.skippedRows } : {}),
  };
}

async function attachArchive(
  data: Extract<HonuaSessionData, { kind: "tiles" }>,
  {
    id,
    target,
    options,
  }: { readonly id: string; readonly target: SessionLayerTarget; readonly options: AttachSessionLayerOptions },
): Promise<Pick<AttachedSessionLayer, "overlay" | "release">> {
  try {
    await ensurePmtilesProtocol();
    const archiveUrl = data.url.slice(PMTILES_SCHEME.length);
    const description = await describePmtilesArchive(archiveUrl, options.pmtiles ? { PMTiles: options.pmtiles } : {});
    if (description.tileKind === "unknown") throw new RangeError("Unknown PMTiles tile type.");
    options.assertLive();
    const overlay = drawn(
      showTileOverlay(target.map, {
        id,
        url: data.url,
        tileType: description.tileKind === "mvt" ? "vector" : "raster",
        vectorLayers: description.vectorLayers.map((layer) => layer.id),
        paint: SESSION_PAINT,
      }),
    );
    const type = overlay.layers[0]?.type ?? "raster";
    listSessionLayer(target, { id, overlay, model: layerModel({ id, title: data.name, type, format: data.format }) });
    return { overlay, ...(data.release ? { release: data.release } : {}) };
  } catch (cause) {
    data.release?.();
    if (cause instanceof HonuaSessionDataError) throw cause;
    throw invalidContent(`"${data.name}" could not be opened as a PMTiles archive.`, { cause });
  }
}

/** The panel checks the map can draw before reading data, so an undrawn overlay means the map changed underneath it. */
function drawn(overlay: GeoJsonOverlay | undefined): GeoJsonOverlay {
  if (!overlay) throw new HonuaSessionDataError("map-unavailable", "The map can no longer draw overlays.");
  return overlay;
}

/** Add the drawn layer to the layer list; when the controller rejects it, nothing is left drawn or listed. */
function listSessionLayer(
  target: SessionLayerTarget,
  layer: { readonly id: string; readonly overlay: GeoJsonOverlay; readonly model: HonuaLayerModel },
): void {
  try {
    target.controller?.addLayer?.(layer.model);
  } catch (error) {
    removeGeoJsonOverlay(target.map, layer.overlay);
    target.controller?.removeLayer?.(layer.id);
    throw error;
  }
}

/** Keep session layers above the map package after a package layer moved to the top of the map. */
export function raiseSessionLayers(layers: readonly AttachedSessionLayer[]): void {
  for (const layer of layers) raiseOverlay(layer.target.map, layer.overlay);
}

/** Remove a layer from the map and controller it was attached to and release its archive URL. */
export function detachSessionLayer(layer: AttachedSessionLayer): void {
  removeGeoJsonOverlay(layer.target.map, layer.overlay);
  layer.target.controller?.removeLayer?.(layer.id);
  layer.release?.();
}

/** Apply the layer list's visibility and opacity for this layer to every style layer it drew. */
export function syncSessionLayer(layer: AttachedSessionLayer, model: HonuaLayerModel): AttachedSessionLayer {
  const opacity = model.opacity ?? 1;
  if (model.visible !== layer.visible) (model.visible ? showOverlay : hideOverlay)(layer.target.map, layer.overlay);
  if (opacity !== layer.opacity) setOverlayOpacity(layer.target.map, layer.overlay, opacity);
  return { ...layer, visible: model.visible, opacity };
}

/** The public description of a session layer. */
export function sessionLayerSummary(layer: AttachedSessionLayer): HonuaSessionLayer {
  return {
    id: layer.id,
    name: layer.name,
    format: layer.format,
    ...(layer.featureCount === undefined ? {} : { featureCount: layer.featureCount }),
    ...(layer.skippedRows === undefined ? {} : { skippedRows: layer.skippedRows }),
  };
}

function layerModel(layer: {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly format: HonuaSessionDataFormat;
}): HonuaLayerModel {
  return {
    id: layer.id,
    title: layer.title,
    type: layer.type,
    visible: true,
    opacity: 1,
    metadata: { session: true, format: layer.format },
  };
}
