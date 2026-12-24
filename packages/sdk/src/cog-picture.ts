import { type PicturePixels, type ValueDomain, alphaBytes, domainOf, opaqueValue } from "./cog-colors.js";
import {
  type GeoTiffImageLike,
  type GeoTiffReadOptions,
  type PixelWindow,
  type RasterLayout,
  type StoredBands,
  checkMask,
  leftOutBlocks,
  readLayout,
  readTag,
  withBlankValue,
} from "./cog-layout.js";
import { HonuaCapabilityNotSupportedError } from "./errors.js";

export interface GeoTiffHandleLike {
  getImage(index?: number): Promise<GeoTiffImageLike>;
  getImageCount?(): Promise<number>;
  readRasters?(options?: GeoTiffReadOptions): Promise<StoredBands>;
}

/** The whole image, or a smaller copy of it, with what says how to draw it. */
export interface PictureLevel {
  readonly image: GeoTiffImageLike;
  readonly layout: RasterLayout;
  /** Non-zero where the picture shows something. */
  readonly mask?: GeoTiffImageLike;
}

export interface CogPicture {
  readonly tiff: GeoTiffHandleLike;
  readonly base: PictureLevel;
  /** From the whole image to its smallest copy. A copy whose values mean something else is left out. */
  readonly levels: readonly PictureLevel[];
}

const REDUCED_COPY = 1;
const TRANSPARENCY_MASK = 4;

const widthOf = (image: GeoTiffImageLike) => image.getWidth?.() ?? 0;
const heightOf = (image: GeoTiffImageLike) => image.getHeight?.() ?? 0;
const hasSizeOf = (image: GeoTiffImageLike) => (other: GeoTiffImageLike) =>
  widthOf(other) === widthOf(image) && heightOf(other) === heightOf(image);

/**
 * The other images of a file are masks, smaller copies of the first one, or further pages, which are not drawn. The
 * format does not tell to which page a mask or a copy belongs. This takes the page before it, and of two copies with one
 * size it takes the later for one of a further page.
 */
async function sortImages(tiff: GeoTiffHandleLike) {
  const base = await tiff.getImage(0);
  const copies: GeoTiffImageLike[] = [];
  const masks: GeoTiffImageLike[] = [];
  const count = (await tiff.getImageCount?.()) ?? 1;
  for (let index = 1; index < count; index += 1) {
    const image = await tiff.getImage(index);
    const role = image.fileDirectory ? Number((await readTag(image, "NewSubfileType")) ?? 0) : REDUCED_COPY;
    if (!(role & (TRANSPARENCY_MASK | REDUCED_COPY))) break;
    if (role & TRANSPARENCY_MASK) masks.push(image);
    else if (widthOf(image) > 0 && !copies.some(hasSizeOf(image))) copies.push(image);
  }
  return { base, masks, copies: copies.sort((a, b) => widthOf(b) - widthOf(a)) };
}

export async function openPicture(tiff: GeoTiffHandleLike, url: string): Promise<CogPicture> {
  const { base: baseImage, copies, masks } = await sortImages(tiff);
  const baseMask = masks.find(hasSizeOf(baseImage));
  const describe = async (image: GeoTiffImageLike): Promise<PictureLevel> => {
    const mask = masks.find(hasSizeOf(image)) ?? baseMask;
    if (mask) await checkMask(mask, url);
    const layout = await readLayout(image, url);
    return { image: withBlankValue(image, layout), layout, mask };
  };
  const base = await describe(baseImage);
  const levels = [base];
  for (const copy of copies) {
    try {
      const level = await describe(copy);
      if (base.layout.isDrawnAsStored || level.layout.valueType === base.layout.valueType) levels.push(level);
    } catch (error) {
      if (!(error instanceof HonuaCapabilityNotSupportedError)) throw error;
    }
  }
  return { tiff, base, levels };
}

/** The smallest copy that still has about as many pixels as the map shows. */
export function levelFor({ base, levels }: CogPicture, imageWidth: number, resolution: number): PictureLevel {
  return levels.filter(({ image }) => imageWidth / widthOf(image) <= resolution * 1.25).pop() ?? base;
}

export interface PixelRequest extends Pick<GeoTiffReadOptions, "pool" | "signal"> {
  readonly window: PixelWindow;
  /** The size to draw the window at, when that is not its own. */
  readonly width?: number;
  readonly height?: number;
}

const asBands = (stored: StoredBands) => (Array.isArray(stored) ? stored : [stored]);

const UNKNOWN_COMPRESSION = /unknown compression method[^:]*:\s*(\S+)/i;

/** The peer reports a compression that it cannot read as a plain error. */
async function readBands(read: Promise<StoredBands>, url: string) {
  try {
    return asBands(await read);
  } catch (error) {
    const [, compression] = UNKNOWN_COMPRESSION.exec(String(error)) ?? [];
    if (!compression) throw error;
    throw new HonuaCapabilityNotSupportedError(`drawing an image of compression ${compression}`, "cog", url);
  }
}

/** Separate the colours from the transparency, and undo what the transparency did to the colours. */
function splitAlpha(stored: readonly ArrayLike<number>[], { alpha }: RasterLayout): PicturePixels {
  if (!alpha) return { bands: stored };
  const transparency = stored[stored.length - 1];
  const opacity = alphaBytes(transparency, alpha.bits);
  const bands = stored.slice(0, -1);
  if (!alpha.isPremultiplied) return { bands, alpha: opacity };
  const opaque = opaqueValue(transparency, alpha.bits);
  const restore = (value: number, pixel: number) => (value * opaque) / (transparency[pixel] || opaque);
  return { bands: bands.map((band) => Float64Array.from(band, restore)), alpha: opacity };
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** Tells whether a window touches a block that the peer cannot read, because the file leaves it out. */
function findLeftOut(image: GeoTiffImageLike): (window: PixelWindow) => boolean {
  const width = image.getTileWidth?.() || BLOCK_SIDE;
  const height = image.getTileHeight?.() || BLOCK_SIDE;
  const across = Math.ceil(widthOf(image) / width);
  const leftOut = leftOutBlocks(image, across * Math.ceil(heightOf(image) / height));
  return ([west, north, east, south]) =>
    leftOut.size > 0 &&
    range(Math.floor(north / height), Math.ceil(south / height)).some((row) =>
      range(Math.floor(west / width), Math.ceil(east / width)).some((column) => leftOut.has(row * across + column)),
    );
}

function maskWindow(mask: GeoTiffImageLike, picture: GeoTiffImageLike, window: PixelWindow): PixelWindow {
  const [west, north, east, south] = window;
  const across = widthOf(mask) / widthOf(picture);
  const down = heightOf(mask) / heightOf(picture);
  return [Math.floor(west * across), Math.floor(north * down), Math.ceil(east * across), Math.ceil(south * down)];
}

function findUnreadable({ image, mask }: PictureLevel): (window: PixelWindow) => boolean {
  const isLeftOut = findLeftOut(image);
  if (!mask) return isLeftOut;
  const isMaskLeftOut = findLeftOut(mask);
  return (window) => isLeftOut(window) || isMaskLeftOut(maskWindow(mask, image, window));
}

function readMask(mask: GeoTiffImageLike, picture: GeoTiffImageLike, request: PixelRequest) {
  const [west, north, east, south] = request.window;
  const window = maskWindow(mask, picture, request.window);
  return mask.readRasters({ width: east - west, height: south - north, ...request, window });
}

export async function readPixels(level: PictureLevel, request: PixelRequest, url: string): Promise<PicturePixels> {
  const { image, layout, mask } = level;
  if (findUnreadable(level)(request.window))
    throw new HonuaCapabilityNotSupportedError("drawing a part that the file leaves out, before geotiff 3", "cog", url);
  const samples = layout.samples ? { samples: layout.samples } : {};
  const [stored, shown] = await Promise.all([
    readBands(image.readRasters({ ...request, ...samples }), url),
    mask && readBands(readMask(mask, image, request), url),
  ]);
  const pixels = splitAlpha(stored, layout);
  if (!shown) return pixels;
  const alpha = Uint8Array.from(shown[0], (isShown, i) => (isShown ? (pixels.alpha?.[i] ?? 255) : 0));
  return { ...pixels, alpha };
}

/** Read an area of an image that does not say where its pixels are. */
export async function readArea({ tiff, base }: CogPicture, options: GeoTiffReadOptions, url: string) {
  const samples = base.layout.samples ? { samples: base.layout.samples } : {};
  const reader = typeof tiff.readRasters === "function" ? (tiff as GeoTiffImageLike) : base.image;
  return splitAlpha(await readBands(reader.readRasters({ ...options, ...samples }), url), base.layout);
}

const BLOCK_SIDE = 256;
const MIN_SAMPLED_PIXELS = 256 * 256;
const MAX_SAMPLED_PIXELS = 1024 * 1024;
const MAX_SAMPLED_BLOCKS = 16;

/** Up to `count` of the numbers below `length`, evenly apart. */
function spread(length: number, count: number): number[] {
  const taken = Math.min(length, count);
  return Array.from({ length: taken }, (_, i) => Math.floor(((i + 0.5) * length) / taken));
}

/** Blocks from every part of an image. A block is loaded as a whole, also for a part of it. */
function sampleBlocks(level: PictureLevel): PixelWindow[] {
  const { image } = level;
  const width = widthOf(image);
  const height = heightOf(image);
  const isUnreadable = findUnreadable(level);
  const blockWidth = image.getTileWidth?.() || BLOCK_SIDE;
  const blockHeight = image.getTileHeight?.() || BLOCK_SIDE;
  const columns = spread(Math.ceil(width / blockWidth), Math.sqrt(MAX_SAMPLED_BLOCKS));
  const rows = spread(Math.ceil(height / blockHeight), Math.floor(MAX_SAMPLED_BLOCKS / columns.length));
  const blocks = rows.flatMap((row) =>
    columns.map((column): PixelWindow => {
      const west = column * blockWidth;
      const north = row * blockHeight;
      return [west, north, Math.min(width, west + blockWidth), Math.min(height, north + blockHeight)];
    }),
  );
  return blocks.filter((block) => !isUnreadable(block));
}

interface SampleOptions {
  readonly pool?: unknown;
  readonly nodata: number | null;
  readonly url: string;
}

/** The range of all windows that can be read. It fails when none can. */
async function domainOfWindows(level: PictureLevel, windows: PixelWindow[], { pool, nodata, url }: SampleOptions) {
  const shared = pool === undefined ? {} : { pool };
  const sampled = await Promise.allSettled(
    windows.map(async (window) => domainOf(await readPixels(level, { window, ...shared }, url), level.layout, nodata)),
  );
  const domains = sampled.flatMap((sample) => (sample.status === "fulfilled" && sample.value ? [sample.value] : []));
  if (domains.length === 0) {
    const failure = sampled.find((sample) => sample.status === "rejected");
    if (failure) throw failure.reason;
    return undefined;
  }
  const domain: ValueDomain = [Math.min(...domains.map(([min]) => min)), Math.max(...domains.map(([, max]) => max))];
  return domain;
}

/** A small image is read at once. A part of it that cannot be read takes its own tiles away, and not all of them. */
async function domainOfLevel(level: PictureLevel, options: SampleOptions): Promise<ValueDomain | undefined> {
  const [width, height] = [widthOf(level.image), heightOf(level.image)];
  if (!width || !height) return undefined;
  if (width * height > MAX_SAMPLED_PIXELS) return domainOfWindows(level, sampleBlocks(level), options);
  const whole = domainOfWindows(level, [[0, 0, width, height]], options);
  return whole.catch(() => domainOfWindows(level, sampleBlocks(level), options));
}

/**
 * The range of the stored values, from the same pixels whichever tile asks for it. The pixels of a very small copy are
 * averages of so many others that the extremes are gone.
 */
export async function sampleDomain(picture: CogPicture, options: SampleOptions): Promise<ValueDomain | undefined> {
  const { base, levels } = picture;
  const smallest = levels.filter(({ image }) => widthOf(image) * heightOf(image) >= MIN_SAMPLED_PIXELS).pop() ?? base;
  if (smallest === base) return domainOfLevel(base, options);
  const domain = await domainOfLevel(smallest, options).catch(() => undefined);
  return domain ?? domainOfLevel(base, options);
}
