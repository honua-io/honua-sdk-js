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
  readonly littleEndian?: boolean;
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
  /** The values are decimal numbers, which have no usual highest value. */
  readonly isDecimal: boolean;
  /** The stored value of a pixel without data. */
  readonly nodata?: number | null;
  /** The value to read in the parts that the file leaves out. */
  readonly blank?: number | null;
  /** The kind and the size of the numbers. Values of two types cannot share one range. */
  readonly valueType?: string;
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
const OLD_JPEG = 6;
const JPEG = 7;
const LERC = 34887;
const WEBP = 50001;
/** LZW, two numbers for Deflate, and Zstandard. A predictor means nothing with the others. */
const PREDICTED_COMPRESSIONS: readonly unknown[] = [5, 8, 32946, 50000];
const NO_PREDICTOR = 1;
const DIFFERENCES = 2;
const FLOAT_DIFFERENCES = 3;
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

const isWholeNumberSize = (bits: number, format: number) =>
  format === UNSIGNED ? bits <= 16 || bits === 32 : [8, 16, 32].includes(bits);

/** Version 2 of the peer gives the tags as properties, and version 3 through a method. */
const isVersion2 = ({ fileDirectory }: GeoTiffImageLike) => Boolean(fileDirectory && !fileDirectory.loadValue);

/** The peer undoes the predictor in the byte order of the computer, and passes over the ones it does not know. */
async function checkPredictor(image: GeoTiffImageLike, { bits, format }: StoredSamples, refuse: Refuse) {
  const predictor = (await readNumber(image, "Predictor")) ?? NO_PREDICTOR;
  if (predictor === NO_PREDICTOR) return;
  const compression = await readNumber(image, "Compression");
  if (!PREDICTED_COMPRESSIONS.includes(compression)) refuse(`predictor ${predictor} with compression ${compression}`);
  const isKnown = predictor === DIFFERENCES || (predictor === FLOAT_DIFFERENCES && format === FLOAT);
  if (!isKnown || bits % 8 !== 0 || (predictor === DIFFERENCES && bits > 32))
    refuse(`${bits}-bit values with predictor ${predictor}`);
  if (image.littleEndian === false && (bits > 8 || predictor === FLOAT_DIFFERENCES))
    refuse(`big-endian values with predictor ${predictor}`);
}

/** The peer unpacks values of odd sizes, and fills the blocks that a file leaves out, in the byte order of the computer. */
async function checkByteOrder(image: GeoTiffImageLike, { bits }: StoredSamples, refuse: Refuse): Promise<void> {
  if (image.littleEndian !== false || bits <= 8) return;
  if (bits % 8 !== 0) refuse(`big-endian ${bits}-bit values`);
  const sizes = [...(await readNumbers(image, "TileByteCounts")), ...(await readNumbers(image, "StripByteCounts"))];
  if (sizes.includes(0)) refuse("big-endian values with parts that the file leaves out");
}

/**
 * The peer reads these from the wrong place, in the wrong order, or without the pixels that the file leaves out. With
 * LERC it does so for some blocks of a file only.
 */
async function checkEncoding(image: GeoTiffImageLike, stored: StoredSamples, refuse: Refuse): Promise<void> {
  const { bits, count, areSeparate } = stored;
  const compression = await readNumber(image, "Compression");
  if (((await readNumber(image, "FillOrder")) ?? 1) !== 1) refuse("values in reversed bit order (FillOrder 2)");
  if (compression === LERC) refuse("LERC compression");
  if (compression === OLD_JPEG) refuse("the JPEG compression of TIFF 6.0 (compression 6)");
  if (compression === JPEG && bits !== 8) refuse(`${bits}-bit values with JPEG compression`);
  if (compression === WEBP && count === 3 && !areSeparate && isVersion2(image))
    refuse("three bands with WebP compression before geotiff 3");
  await checkPredictor(image, stored, refuse);
  await checkByteOrder(image, stored, refuse);
}

/** The peer reads samples of other sizes from the wrong place, or not at all. */
async function readStoredSamples(image: GeoTiffImageLike, refuse: Refuse): Promise<StoredSamples> {
  const count = image.getSamplesPerPixel?.() ?? 1;
  const sizes = await readNumbers(image, "BitsPerSample");
  const formats = await readNumbers(image, "SampleFormat");
  if (image.fileDirectory && sizes.length === 0) refuse("values without a stated size");
  const [bits = 8] = sizes;
  const [format = UNSIGNED] = formats;
  const areSeparate = (await readNumber(image, "PlanarConfiguration")) === SEPARATE_BANDS;
  if (sizes.some((size) => size !== bits) || formats.some((other) => other !== format))
    refuse("bands of different types");
  if (format < UNSIGNED || format > FLOAT) refuse(`values of sample format ${format}`);
  if (format !== FLOAT && !isWholeNumberSize(bits, format)) refuse(`${bits}-bit whole numbers`);
  if (format === FLOAT && bits !== 32 && bits !== 64) refuse(`${bits}-bit decimal numbers`);
  if (count > 1 && !areSeparate && bits % 8 !== 0) refuse(`several bands of ${bits}-bit values`);
  const stored = { count, bits, format, areSeparate };
  await checkEncoding(image, stored, refuse);
  return stored;
}

const refusalOf =
  (url: string): Refuse =>
  (feature) => {
    throw new HonuaCapabilityNotSupportedError(`drawing ${feature}`, "cog", url);
  };

/**
 * The value of the blocks that the file leaves out: its nodata value, or the nearest one that the bands can hold.
 * Infinity stands for one that is not a number, because the peer would write 0. Neither has a colour.
 */
function blankValue(nodata: number | null, { bits, format }: StoredSamples): number | null {
  if (nodata === null) return null;
  if (format === FLOAT) return Number.isNaN(nodata) ? Number.POSITIVE_INFINITY : nodata;
  if (!Number.isFinite(nodata)) return null;
  const lowest = format === UNSIGNED ? 0 : -(2 ** (bits - 1));
  return Math.round(Math.max(lowest, Math.min(lowest + 2 ** bits - 1, nodata)));
}

/** The image, as the peer has to see it to write this value into the blocks that the file leaves out. */
export function withBlankValue(image: GeoTiffImageLike, { blank }: RasterLayout): GeoTiffImageLike {
  if (blank === (image.getGDALNoData?.() ?? null)) return image;
  return Object.create(image, { getGDALNoData: { value: () => blank } }) as GeoTiffImageLike;
}

/** Refuse a transparency mask that would hide or show the wrong pixels. */
export const checkMask = (mask: GeoTiffImageLike, url: string) => readStoredSamples(mask, refusalOf(url));

/**
 * Whether the file leaves out blocks of the image. Version 2 of the peer cannot read those. Version 3 can, and would
 * have to load the sizes of every block for the answer.
 */
export function leftOutBlocks(image: GeoTiffImageLike, blocksPerBand: number): ReadonlySet<number> {
  if (!isVersion2(image)) return new Set();
  const { TileByteCounts, StripByteCounts } = image.fileDirectory ?? {};
  const sizes = Array.from((TileByteCounts ?? StripByteCounts ?? []) as ArrayLike<number>);
  return new Set(sizes.flatMap((size, block) => (size === 0 ? [block % blocksPerBand] : [])));
}

/** A palette stores its colours in 16 bits, and some writers fill only the lower 8. */
async function readPalette(image: GeoTiffImageLike, refuse: Refuse): Promise<Uint8Array> {
  const stored = await readNumbers(image, "ColorMap");
  if (stored.length === 0) refuse("a palette without colours");
  if (stored.length % 3 !== 0) refuse("a palette with an invalid colour map length");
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
  const refuse = refusalOf(url);
  const stored = await readStoredSamples(image, refuse);
  const nodata = image.getGDALNoData?.() ?? null;
  const blank = blankValue(nodata, stored);
  const extras = await readNumbers(image, "ExtraSamples");
  const alphaExtra = extras.findIndex((extra) => extra === PREMULTIPLIED_ALPHA || extra === PLAIN_ALPHA);
  const alphaSample = alphaExtra < 0 ? undefined : stored.count - extras.length + alphaExtra;
  const bands = Array.from({ length: stored.count }, (_, sample) => sample).filter((sample) => sample !== alphaSample);
  const model = await readModel(image, bands.length, refuse);
  if (model === "ycbcr") await checkYcbcr(image, stored, refuse);
  const colorCount = model === "rgb" || model === "ycbcr" ? 3 : 1;
  if (bands.length < colorCount) refuse(`RGB colours in ${bands.length} bands`);
  if (model === "rgb" && stored.bits < 8) refuse(`${stored.bits}-bit RGB colours`);
  const isDecimal = stored.format === FLOAT;
  if (alphaSample === undefined && stored.count === 4 && (await readNumber(image, "Compression")) === WEBP)
    refuse("a fourth band with WebP compression that is not transparency");
  if (isDecimal && alphaSample !== undefined) refuse("a transparency band of decimal numbers");
  const samples = bands.slice(0, colorCount).concat(alphaSample ?? []);
  return {
    model,
    isInverted: (await readNumber(image, "PhotometricInterpretation")) === WHITE_IS_ZERO,
    isDecimal,
    nodata: nodata === blank ? nodata : null,
    blank,
    valueType: `${stored.format}:${stored.bits}`,
    isDrawnAsStored: model === "rgb" ? stored.format === UNSIGNED && stored.bits === 8 : model !== "grey",
    palette: model === "palette" ? await readPalette(image, refuse) : undefined,
    samples: samples.length < stored.count ? samples : undefined,
    alpha:
      alphaSample === undefined
        ? undefined
        : { bits: stored.bits, isPremultiplied: extras[alphaExtra] === PREMULTIPLIED_ALPHA },
  };
}
