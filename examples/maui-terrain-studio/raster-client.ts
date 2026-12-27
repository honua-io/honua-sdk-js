import type { BBox } from "geojson";
import {
  HYPSOMETRIC_COLORMAP,
  LENSES,
  type LensId,
  RASTER_HEIGHT,
  RASTER_WIDTH,
  type SunSettings,
  bboxToMercatorParam,
} from "./terrain-config.js";

export interface RasterDoorReceipt {
  readonly ok: boolean;
  readonly protocol: "OGC API Maps" | "GeoServices ImageServer";
  readonly durationMs: number;
  readonly bytes: number;
  readonly detail: string;
}

export interface LoadedRasterLayer {
  readonly image: HTMLImageElement;
  readonly objectUrl: string;
  readonly bbox: BBox;
  readonly usedProtocol: "OGC API Maps" | "GeoServices ImageServer";
  readonly ogcReceipt: RasterDoorReceipt;
  readonly imageServerReceipt: RasterDoorReceipt;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "HonuaAbortError");
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err ?? "Unknown error");
}

function buildRenderingRule(lens: LensId, sun: SunSettings): string | null {
  if (lens === "hypsometric") {
    return JSON.stringify({
      rasterFunction: "Colormap",
      rasterFunctionArguments: { Colormap: HYPSOMETRIC_COLORMAP },
    });
  }
  if (lens === "sunshade") {
    return JSON.stringify({
      rasterFunction: "Hillshade",
      rasterFunctionArguments: { Azimuth: sun.azimuth, Altitude: sun.altitude, ZFactor: sun.zFactor },
    });
  }
  if (lens === "aspect") {
    return JSON.stringify({ rasterFunction: "Aspect" });
  }
  return null;
}

function decodeBlobImage(blob: Blob): Promise<{ readonly image: HTMLImageElement; readonly objectUrl: string }> {
  const objectUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ image: img, objectUrl });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode raster image"));
    };
    img.src = objectUrl;
  });
}

async function fetchImagePayload(
  url: string,
  signal: AbortSignal,
): Promise<{ readonly blob: Blob; readonly durationMs: number }> {
  const start = performance.now();
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("image")) throw new Error(`Unexpected content-type: ${ct || "unknown"}`);
  const blob = await res.blob();
  return { blob, durationMs: performance.now() - start };
}

async function probeOgcCollectionMeta(
  server: string,
  collectionId: string,
  signal: AbortSignal,
): Promise<RasterDoorReceipt> {
  const start = performance.now();
  try {
    const res = await fetch(`${server}/ogc/maps/collections/${collectionId}?f=json`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    return {
      ok: true,
      protocol: "OGC API Maps",
      durationMs: performance.now() - start,
      bytes: body.length,
      detail: `Collection ${collectionId} metadata`,
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    return {
      ok: false,
      protocol: "OGC API Maps",
      durationMs: performance.now() - start,
      bytes: 0,
      detail: errorMessage(err),
    };
  }
}

async function fetchRasterDoor(
  url: string,
  protocol: "OGC API Maps" | "GeoServices ImageServer",
  signal: AbortSignal,
): Promise<{ readonly blob: Blob | null; readonly receipt: RasterDoorReceipt }> {
  try {
    const res = await fetchImagePayload(url, signal);
    return {
      blob: res.blob,
      receipt: {
        ok: true,
        protocol,
        durationMs: res.durationMs,
        bytes: res.blob.size,
        detail: `${Math.round(res.blob.size / 1024)} KB PNG`,
      },
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    return {
      blob: null,
      receipt: { ok: false, protocol, durationMs: 0, bytes: 0, detail: errorMessage(err) },
    };
  }
}

function buildDualRasterUrls(options: {
  readonly server: string;
  readonly lens: LensId;
  readonly bbox: BBox;
  readonly sun: SunSettings;
}): { readonly imageServerUrl: string; readonly ogcUrl: string } {
  const spec = LENSES[options.lens];
  const bbox3857 = bboxToMercatorParam(options.bbox);
  const imgParams = new URLSearchParams({
    bbox: bbox3857,
    bboxSR: "3857",
    imageSR: "3857",
    size: `${RASTER_WIDTH},${RASTER_HEIGHT}`,
    format: "png",
    f: "image",
  });
  const rule = buildRenderingRule(options.lens, options.sun);
  if (rule) imgParams.set("renderingRule", rule);
  const ogcParams = new URLSearchParams({
    bbox: bbox3857,
    "bbox-crs": "http://www.opengis.net/def/crs/EPSG/0/3857",
    crs: "http://www.opengis.net/def/crs/EPSG/0/3857",
    width: String(RASTER_WIDTH),
    height: String(RASTER_HEIGHT),
  });
  return {
    imageServerUrl: `${options.server}/rest/services/${spec.service}/ImageServer/exportImage?${imgParams}`,
    ogcUrl: `${options.server}/ogc/maps/collections/${spec.ogcCollectionId}/map?${ogcParams}`,
  };
}

export async function fetchDualRaster(options: {
  readonly server: string;
  readonly lens: LensId;
  readonly bbox: BBox;
  readonly sun: SunSettings;
  readonly signal: AbortSignal;
}): Promise<LoadedRasterLayer> {
  const spec = LENSES[options.lens];
  const { imageServerUrl, ogcUrl } = buildDualRasterUrls(options);
  const ogcTask = spec.supportsOgcRender
    ? fetchRasterDoor(ogcUrl, "OGC API Maps", options.signal)
    : probeOgcCollectionMeta(options.server, spec.ogcCollectionId, options.signal).then((receipt) => ({
        blob: null as Blob | null,
        receipt,
      }));
  const imgTask = fetchRasterDoor(imageServerUrl, "GeoServices ImageServer", options.signal);

  const [ogcOut, imgOut] = await Promise.all([ogcTask, imgTask]);
  const chosenBlob = spec.supportsOgcRender ? (ogcOut.blob ?? imgOut.blob) : imgOut.blob;
  if (!chosenBlob) {
    throw new Error(`OGC Maps: ${ogcOut.receipt.detail}. ImageServer: ${imgOut.receipt.detail}`);
  }
  const usedProtocol = spec.supportsOgcRender && ogcOut.blob ? "OGC API Maps" : "GeoServices ImageServer";
  const decoded = await decodeBlobImage(chosenBlob);
  return {
    image: decoded.image,
    objectUrl: decoded.objectUrl,
    bbox: options.bbox,
    usedProtocol,
    ogcReceipt: ogcOut.receipt,
    imageServerReceipt: imgOut.receipt,
  };
}
