import type { RasterLayout, RasterValueArray } from "./cog-layout.js";

export type CogColorMapName = "grayscale" | "viridis" | "terrain";
export type ValueDomain = readonly [number, number];

export interface RenderRasterOptions {
  readonly width: number;
  readonly height: number;
  readonly colormap?: CogColorMapName;
  /** The stored values to draw as the darkest and the brightest colour. RGB of 8 bits is drawn as it is. */
  readonly domain?: readonly [number, number];
  readonly nodata?: number | null;
}

/** The colours of some pixels, and how opaque each of them is from 0 to 255. */
export interface PicturePixels {
  readonly bands: readonly RasterValueArray[];
  readonly alpha?: ArrayLike<number>;
}

const COLORMAP_STOPS: Record<CogColorMapName, readonly (readonly [number, number, number])[]> = {
  grayscale: [
    [0, 0, 0],
    [255, 255, 255],
  ],
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  terrain: [
    [51, 51, 153],
    [0, 153, 102],
    [204, 204, 102],
    [153, 102, 51],
    [255, 255, 255],
  ],
};

const lutCache = new Map<CogColorMapName, Uint8Array>();

function getColorMapLut(name: CogColorMapName): Uint8Array {
  const existing = lutCache.get(name);
  if (existing) return existing;
  const stops = COLORMAP_STOPS[name] ?? COLORMAP_STOPS.grayscale;
  const lut = new Uint8Array(256 * 3);
  const segs = stops.length - 1;
  for (let i = 0; i < 256; i += 1) {
    const pos = (i / 255) * segs;
    const lo = Math.min(segs, Math.floor(pos));
    const hi = Math.min(segs, Math.ceil(pos));
    const t = pos - lo;
    const a = stops[lo];
    const b = stops[hi];
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * t);
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * t);
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * t);
  }
  lutCache.set(name, lut);
  return lut;
}

/** The nodata text of a file can be rounded, while its 32-bit values hold the nearest number they can. */
export const nodataIn = (band: RasterValueArray | undefined, nodata: number | null | undefined) =>
  nodata != null && band instanceof Float32Array ? Math.fround(nodata) : nodata;

const isNodataValue = (value: number, nodata: number | null | undefined) => !Number.isFinite(value) || value === nodata;

/** A pixel of several bands has no data when every band says so. */
const isNodataColor = (color: readonly number[], nodata: number | null | undefined) =>
  !color.every(Number.isFinite) || color.every((value) => value === nodata);

/** The stored transparency of a pixel that hides everything below it. Only 16-bit bands use more than a byte. */
export const opaqueValue = (band: RasterValueArray, bits: number) =>
  band instanceof Uint16Array ? 2 ** bits - 1 : 255;

/** Transparency as a byte. A pixel that is not fully transparent stays visible. */
export function alphaBytes(band: RasterValueArray, bits: number): Uint8Array {
  const scale = 255 / opaqueValue(band, bits);
  return Uint8Array.from(band, (value) => (value > 0 ? Math.max(1, Math.min(255, Math.round(value * scale))) : 0));
}

const isByteBand = (band: RasterValueArray) => band instanceof Uint8Array || band instanceof Uint8ClampedArray;

/**
 * The stored values that become the darkest and the brightest colour. A single band uses all of its range. RGB keeps
 * its black, so that its colours keep their balance, and whole numbers up to 255 are drawn as they are.
 */
export function domainOf(
  { bands, alpha }: PicturePixels,
  { model, isDecimal }: Pick<RasterLayout, "model" | "isDecimal">,
  nodata: number | null | undefined,
): ValueDomain | undefined {
  const missing = nodataIn(bands[0], nodata);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const band of bands) {
    for (let i = 0; i < band.length; i += 1) {
      const value = band[i];
      if (alpha?.[i] === 0 || isNodataValue(value, missing)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (max < min) return undefined;
  if (model !== "rgb") return [min, max];
  return [0, isDecimal ? max : Math.max(255, max)];
}

type Color = [red: number, green: number, blue: number];
/** The colour of a pixel from 0 to 255, or undefined when it has no data. */
type Painter = (pixel: number) => Color | undefined;

interface Painting {
  readonly domain?: ValueDomain;
  readonly colormap?: CogColorMapName;
  readonly nodata?: number | null;
}

function greyPainter([band]: readonly RasterValueArray[], layout: RasterLayout, options: Painting): Painter {
  const {
    domain: [min, max] = [0, 0],
    colormap = "grayscale",
    nodata,
  } = options;
  const lut = getColorMapLut(colormap);
  const isReversed = layout.isInverted && colormap === "grayscale";
  return (pixel) => {
    const value = band[pixel];
    if (isNodataValue(value, nodata)) return;
    const position =
      max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0.5 + Math.sign(value - min) / 2;
    const index = Math.round((isReversed ? 1 - position : position) * 255) * 3;
    return [lut[index], lut[index + 1], lut[index + 2]];
  };
}

function rgbPainter(bands: readonly RasterValueArray[], { domain, nodata }: Painting): Painter {
  const [min, max] = domain ?? [0, 255];
  const scale = max > min ? 255 / (max - min) : 1;
  const stretch = (value: number) => (value - min) * scale;
  return (pixel) => {
    const color: Color = [bands[0][pixel], bands[1][pixel], bands[2][pixel]];
    return isNodataColor(color, nodata) ? undefined : (color.map(stretch) as Color);
  };
}

const toByte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));

function ycbcrPainter([luma, blueness, redness]: readonly RasterValueArray[], { nodata }: Painting): Painter {
  return (pixel) => {
    if (isNodataColor([luma[pixel], blueness[pixel], redness[pixel]], nodata)) return;
    const y = luma[pixel];
    const cb = blueness[pixel] - 128;
    const cr = redness[pixel] - 128;
    const isMissingBlock = y === 0 && cb === -128 && cr === -128;
    const color: Color = isMissingBlock
      ? [0, 0, 0]
      : [toByte(y + 1.402 * cr), toByte(y - 0.344136 * cb - 0.714136 * cr), toByte(y + 1.772 * cb)];
    return isNodataColor(color, nodata) ? undefined : color;
  };
}

function palettePainter([band]: readonly RasterValueArray[], palette: Uint8Array, { nodata }: Painting): Painter {
  return (pixel) => {
    const start = band[pixel] * 3;
    if (isNodataValue(band[pixel], nodata) || start < 0 || start + 2 >= palette.length) return;
    return [palette[start], palette[start + 1], palette[start + 2]];
  };
}

function painterFor(bands: readonly RasterValueArray[], layout: RasterLayout, options: Painting): Painter {
  switch (layout.model) {
    case "grey":
      return greyPainter(bands, layout, options);
    case "palette":
      return palettePainter(bands, layout.palette!, options);
    case "ycbcr":
      return ycbcrPainter(bands, options);
    case "rgb":
      return rgbPainter(bands, layout.isDrawnAsStored ? { ...options, domain: undefined } : options);
  }
}

/** Draw stored values in the colours that the layout of their image gives them. */
export function renderPicture(
  { bands, alpha }: PicturePixels,
  layout: RasterLayout,
  options: RenderRasterOptions,
): Uint8ClampedArray {
  const pixelCount = options.width * options.height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const paint = painterFor(bands, layout, { ...options, nodata: nodataIn(bands[0], options.nodata) });
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const opacity = alpha ? alpha[pixel] : 255;
    const color = opacity > 0 ? paint(pixel) : undefined;
    if (!color) continue;
    const start = pixel * 4;
    rgba[start] = Math.round(color[0]);
    rgba[start + 1] = Math.round(color[1]);
    rgba[start + 2] = Math.round(color[2]);
    rgba[start + 3] = opacity;
  }
  return rgba;
}

/**
 * Map single-band or RGB(A) raster band buffers into a 4-channel RGBA `Uint8ClampedArray`. The transparency goes from
 * 0 to 255, also in an array of 16-bit numbers.
 */
export function renderRasterToRgba(
  rasters: RasterValueArray | readonly RasterValueArray[],
  options: RenderRasterOptions,
): Uint8ClampedArray {
  const stored: readonly RasterValueArray[] = Array.isArray(rasters) ? rasters : [rasters];
  if (stored.length === 0) return new Uint8ClampedArray(options.width * options.height * 4);
  const model = stored.length >= 3 ? "rgb" : "grey";
  const bands = stored.slice(0, model === "rgb" ? 3 : 1);
  const pixels = { bands, alpha: stored.length > 3 ? alphaBytes(stored[3], 8) : undefined };
  const layout = {
    model,
    isInverted: false,
    isDecimal: false,
    isDrawnAsStored: model === "rgb" && isByteBand(bands[0]),
  } as const;
  const domain = options.domain ?? domainOf(pixels, layout, options.nodata);
  return renderPicture(pixels, layout, { ...options, domain });
}
