import { HonuaCogError } from "./errors.js";
import type { CogBand, CogDataType, CogDecodedCrs, CogDecodedMetadata, CogSampleArray } from "./types.js";

const USER_DEFINED_GEOKEY = 32767;

const SAMPLE_TYPES: Readonly<Record<string, CogDataType>> = Object.freeze({
  "1:8": "uint8",
  "1:16": "uint16",
  "1:32": "uint32",
  "2:8": "int8",
  "2:16": "int16",
  "2:32": "int32",
  "3:32": "float32",
  "3:64": "float64",
});

export const COG_BYTES_PER_SAMPLE: Readonly<Record<CogDataType, number>> = Object.freeze({
  uint8: 1,
  int8: 1,
  uint16: 2,
  int16: 2,
  uint32: 4,
  int32: 4,
  float32: 4,
  float64: 8,
});

const GEOTIFF_UNITS: ReadonlyMap<number, string> = new Map([
  [9001, "metre"],
  [9002, "foot"],
  [9003, "us-survey-foot"],
  [9101, "radian"],
  [9102, "degree"],
  [9103, "arc-minute"],
  [9104, "arc-second"],
]);

/** Minimal structural subset of a `geotiff` image directory. */
export interface GeoTiffImageLike {
  readonly isTiled: boolean;
  getWidth(): number;
  getHeight(): number;
  getSamplesPerPixel(): number;
  getSampleFormat(sample?: number): number;
  getBitsPerSample(sample?: number): number;
  getBoundingBox(): readonly [number, number, number, number];
  getResolution(): readonly [number, number] | readonly [number, number, number];
  getGeoKeys(): Readonly<Record<string, unknown>> | undefined;
  getGDALNoData(): number | null;
  getFileDirectory(): Readonly<Record<string, unknown>> & { getValue?(key: string): unknown };
  readRasters(options: {
    readonly window: readonly [number, number, number, number];
    readonly samples: readonly number[];
    readonly width: number;
    readonly height: number;
    readonly resampleMethod: "nearest" | "bilinear";
    readonly interleave: false;
    readonly signal?: AbortSignal;
  }): Promise<ArrayLike<CogSampleArray>>;
}

export function buildGeoTiffCogMetadata(images: readonly GeoTiffImageLike[], assetUrl: string): CogDecodedMetadata {
  const base = images[0];
  if (!base) throw new HonuaCogError("invalid-metadata", `GeoTIFF ${assetUrl} contains no base image.`);
  assertNorthUpOrientation(base);
  const tiledPyramid = images.every((image, index) => image.isTiled && (index === 0 || isReducedImage(image)));
  const geoKeys = base.getGeoKeys() ?? {};
  const [minX, minY, maxX, maxY] = base.getBoundingBox();
  const [resolutionX, resolutionY] = base.getResolution();
  const unit = geoTiffResolutionUnit(geoKeys);
  const overviewDecimations = images
    .slice(1)
    .map((image) => overviewDecimation(base.getWidth(), image.getWidth()))
    .filter((value, index, values) => value > 1 && values.indexOf(value) === index)
    .sort((left, right) => left - right);
  return {
    format: tiledPyramid ? "cog" : "geotiff",
    width: base.getWidth(),
    height: base.getHeight(),
    crs: crsFromGeoKeys(geoKeys),
    bands: buildCogBands(base),
    resolution: { x: resolutionX, y: -resolutionY, ...(unit ? { unit } : {}) },
    footprint: {
      type: "Polygon",
      coordinates: [
        [
          [minX, minY],
          [maxX, minY],
          [maxX, maxY],
          [minX, maxY],
          [minX, minY],
        ],
      ],
    },
    overviewDecimations,
  };
}

export function overviewDecimation(baseWidth: number, imageWidth: number): number {
  return Math.max(1, Math.round(baseWidth / imageWidth));
}

function buildCogBands(base: GeoTiffImageLike): readonly CogBand[] {
  const sampleCount = base.getSamplesPerPixel();
  const photometric = directoryField(base, "PhotometricInterpretation");
  const nodata = base.getGDALNoData();
  return Array.from({ length: sampleCount }, (_, sample) => {
    const interpretation = colorInterpretation(photometric, sample, sampleCount);
    return {
      index: sample + 1,
      dataType: sampleDataType(base, sample),
      ...(interpretation ? { name: interpretation, colorInterpretation: interpretation } : {}),
      ...(nodata === null ? {} : { nodata }),
    };
  });
}

function assertNorthUpOrientation(base: GeoTiffImageLike): void {
  const [resolutionX, resolutionY] = base.getResolution();
  const transform = directoryField(base, "ModelTransformation");
  const hasRotation =
    Array.isArray(transform) && transform.length >= 6 && (Number(transform[1]) !== 0 || Number(transform[4]) !== 0);
  if (
    hasRotation ||
    !Number.isFinite(resolutionX) ||
    !Number.isFinite(resolutionY) ||
    resolutionX <= 0 ||
    resolutionY >= 0
  ) {
    throw new HonuaCogError(
      "unsupported-extent",
      "GeoTIFF must use a north-up, unrotated grid (positive X resolution and negative Y resolution).",
    );
  }
}

function sampleDataType(image: GeoTiffImageLike, sample: number): CogDataType {
  const format = image.getSampleFormat(sample);
  const bits = image.getBitsPerSample(sample);
  const resolved = SAMPLE_TYPES[`${format}:${bits}`];
  if (!resolved) {
    throw new HonuaCogError("unsupported-sample-type", `Unsupported GeoTIFF sample format ${format} (${bits}-bit).`);
  }
  return resolved;
}

function crsFromGeoKeys(keys: Readonly<Record<string, unknown>>): CogDecodedCrs {
  const code = keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey;
  if (!isAuthoritativeGeoKey(code)) {
    const label = keys.GTCitationGeoKey ?? keys.GeogCitationGeoKey ?? "No authoritative CRS code";
    return { kind: "unsupported", description: String(label) };
  }
  const name = keys.GTCitationGeoKey ?? keys.GeogCitationGeoKey ?? `EPSG:${code}`;
  return { kind: "known", authority: "EPSG", code: String(code), name: String(name) };
}

function geoTiffResolutionUnit(keys: Readonly<Record<string, unknown>>): string | undefined {
  const code = isAuthoritativeGeoKey(keys.ProjectedCSTypeGeoKey)
    ? keys.ProjLinearUnitsGeoKey
    : isAuthoritativeGeoKey(keys.GeographicTypeGeoKey)
      ? keys.GeogAngularUnitsGeoKey
      : undefined;
  return isAuthoritativeGeoKey(code) ? (GEOTIFF_UNITS.get(code) ?? `EPSG:${code}`) : undefined;
}

function isAuthoritativeGeoKey(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value !== USER_DEFINED_GEOKEY;
}

function isReducedImage(image: GeoTiffImageLike): boolean {
  const subfileType = directoryField(image, "SubfileType");
  const newSubfileType = directoryField(image, "NewSubfileType");
  return subfileType === 2 || (typeof newSubfileType === "number" && (newSubfileType & 1) === 1);
}

function directoryField(image: GeoTiffImageLike, key: string): unknown {
  const dir = image.getFileDirectory();
  return typeof dir.getValue === "function" ? dir.getValue(key) : dir[key];
}

function colorInterpretation(photometric: unknown, sample: number, sampleCount: number): string | undefined {
  if (photometric === 2 && sampleCount >= 3) return ["red", "green", "blue"][sample] ?? "alpha";
  return sample === 0 ? "gray" : undefined;
}
