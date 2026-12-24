import type { GeoKeyImage } from "./cog-source.js";
import { HonuaCapabilityNotSupportedError } from "./errors.js";

export type RasterValueArray =
  | ArrayLike<number>
  | Float32Array
  | Float64Array
  | Uint8Array
  | Uint8ClampedArray
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array;

export type PixelWindow = readonly [number, number, number, number];

export interface GeoTiffReadOptions {
  readonly window?: PixelWindow;
  readonly bbox?: readonly [number, number, number, number];
  readonly samples?: readonly number[];
  readonly width?: number;
  readonly height?: number;
  readonly pool?: unknown;
  readonly signal?: AbortSignal;
}

export type StoredBands = RasterValueArray | readonly RasterValueArray[];

export interface GeoTiffImageLike extends GeoKeyImage {
  /** Version 2 of the peer gives the tags as properties, version 3 through `loadValue`. */
  readonly fileDirectory?: Readonly<Record<string, unknown>> & { loadValue?(tag: string): Promise<unknown> };
  getWidth?(): number;
  getHeight?(): number;
  getTileWidth?(): number;
  getTileHeight?(): number;
  getSamplesPerPixel?(): number;
  getBoundingBox?(): readonly number[];
  getGDALNoData?(): number | null;
  readRasters(options?: GeoTiffReadOptions): Promise<StoredBands>;
}

export type ColorModel = "grey" | "rgb" | "ycbcr" | "palette";

/** How the stored samples of an image become colours. */
export interface RasterLayout {
  readonly model: ColorModel;
  /** The highest stored value is black. */
  readonly isInverted: boolean;
  /** The stored values are the colours, without a stretch. */
  readonly isDrawnAsStored: boolean;
  /** Red, green and blue of each class of a palette. */
  readonly palette?: Uint8Array;
  /** The samples to read, with the transparency last. Undefined when that is all of them. */
  readonly samples?: readonly number[];
  readonly alpha?: { readonly bits: number; readonly isPremultiplied: boolean };
}

const UNSIGNED = 1;
const FLOAT = 3;
const JPEG = 7;
const SEPARATE_BANDS = 2;
const PREMULTIPLIED_ALPHA = 1;
const PLAIN_ALPHA = 2;
const WHITE_IS_ZERO = 0;
const MODELS = new Map<number, ColorModel>([
  [WHITE_IS_ZERO, "grey"],
  [2, "rgb"],
  [3, "palette"],
  [6, "ycbcr"],
]);
const BLACK_IS_ZERO = 1;
const REFUSED_MODELS = new Map([
  [4, "a transparency mask as the picture"],
  [5, "CMYK colours"],
  [8, "CIELab colours"],
]);

export async function readTag(image: GeoTiffImageLike, tag: string): Promise<unknown> {
  const { fileDirectory } = image;
  return fileDirectory?.loadValue ? fileDirectory.loadValue(tag) : fileDirectory?.[tag];
}

const readNumber = async (image: GeoTiffImageLike, tag: string) => (await readTag(image, tag)) as number | undefined;

async function readNumbers(image: GeoTiffImageLike, tag: string): Promise<number[]> {
  const value = await readTag(image, tag);
  return typeof value === "number" ? [value] : Array.from((value as ArrayLike<number> | undefined) ?? []);
}

interface StoredSamples {
  readonly count: number;
  readonly bits: number;
  readonly format: number;
  readonly areSeparate: boolean;
}

type Refuse = (feature: string) => never;

/** The peer reads samples of other sizes from the wrong place, or not at all. */
async function readStoredSamples(image: GeoTiffImageLike, refuse: Refuse): Promise<StoredSamples> {
  const count = image.getSamplesPerPixel?.() ?? 1;
  const sizes = await readNumbers(image, "BitsPerSample");
  const formats = await readNumbers(image, "SampleFormat");
  const [bits = 8] = sizes;
  const [format = UNSIGNED] = formats;
  const areSeparate = (await readNumber(image, "PlanarConfiguration")) === SEPARATE_BANDS;
  if (sizes.some((size) => size !== bits) || formats.some((other) => other !== format))
    refuse("bands of different types");
  if (format < UNSIGNED || format > FLOAT) refuse(`values of sample format ${format}`);
  if (format !== FLOAT && bits > 32) refuse(`${bits}-bit whole numbers`);
  if (count > 1 && !areSeparate && bits % 8 !== 0) refuse(`several bands of ${bits}-bit values`);
  return { count, bits, format, areSeparate };
}

/** A palette stores its colours in 16 bits, and some writers fill only the lower 8. */
async function readPalette(image: GeoTiffImageLike, refuse: Refuse): Promise<Uint8Array> {
  const stored = await readNumbers(image, "ColorMap");
  if (stored.length === 0) refuse("a palette without colours");
  const shift = stored.some((value) => value > 255) ? 8 : 0;
  const classes = stored.length / 3;
  return Uint8Array.from(stored, (_, i) => stored[(i % 3) * classes + Math.floor(i / 3)] >> shift);
}

async function checkYcbcr(image: GeoTiffImageLike, { count, areSeparate }: StoredSamples, refuse: Refuse) {
  if ((await readNumber(image, "Compression")) !== JPEG) refuse("YCbCr colours without JPEG compression");
  if (count !== 3 || areSeparate) refuse("YCbCr colours in other than three joined bands");
}

async function readModel(image: GeoTiffImageLike, bandCount: number, refuse: Refuse): Promise<ColorModel> {
  const code = await readNumber(image, "PhotometricInterpretation");
  if (code === undefined || code === BLACK_IS_ZERO) return bandCount >= 3 ? "rgb" : "grey";
  return MODELS.get(code) ?? refuse(REFUSED_MODELS.get(code) ?? `photometric interpretation ${code}`);
}

/** Read how an image stores its colours. An image that would be drawn in wrong colours is refused by name. */
export async function readLayout(image: GeoTiffImageLike, url: string): Promise<RasterLayout> {
  const refuse: Refuse = (feature) => {
    throw new HonuaCapabilityNotSupportedError(`drawing ${feature}`, "cog", url);
  };
  const stored = await readStoredSamples(image, refuse);
  const extras = await readNumbers(image, "ExtraSamples");
  const alphaExtra = extras.findIndex((extra) => extra === PREMULTIPLIED_ALPHA || extra === PLAIN_ALPHA);
  const alphaSample = alphaExtra < 0 ? undefined : stored.count - extras.length + alphaExtra;
  const bands = Array.from({ length: stored.count }, (_, sample) => sample).filter((sample) => sample !== alphaSample);
  const model = await readModel(image, bands.length, refuse);
  if (model === "ycbcr") await checkYcbcr(image, stored, refuse);
  const colorCount = model === "rgb" || model === "ycbcr" ? 3 : 1;
  if (bands.length < colorCount) refuse(`RGB colours in ${bands.length} bands`);
  if (model === "rgb" && stored.bits < 8) refuse(`${stored.bits}-bit RGB colours`);
  const samples = bands.slice(0, colorCount).concat(alphaSample ?? []);
  return {
    model,
    isInverted: (await readNumber(image, "PhotometricInterpretation")) === WHITE_IS_ZERO,
    isDrawnAsStored: model === "rgb" ? stored.format === UNSIGNED && stored.bits === 8 : model !== "grey",
    palette: model === "palette" ? await readPalette(image, refuse) : undefined,
    samples: samples.length < stored.count ? samples : undefined,
    alpha:
      alphaSample === undefined
        ? undefined
        : { bits: stored.bits, isPremultiplied: extras[alphaExtra] === PREMULTIPLIED_ALPHA },
  };
}
