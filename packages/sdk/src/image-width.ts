type WidthReader = (view: DataView) => number | undefined;

const ascii = (view: DataView, start: number, length: number) =>
  String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + start, length));

/** Read 14 bits of a little-endian number. */
const low14 = (value: number) => value & 0x3fff;

const pngWidth: WidthReader = (view) => (ascii(view, 12, 4) === "IHDR" ? view.getUint32(16) : undefined);

/** Walk the segments of a JPEG to the one that starts the frame. */
const jpegWidth: WidthReader = (view) => {
  const notFrames = [0xc4, 0xc8, 0xcc];
  for (let at = 2; view.getUint8(at) === 0xff; at += 2 + view.getUint16(at + 2)) {
    while (view.getUint8(at + 1) === 0xff) at += 1;
    const marker = view.getUint8(at + 1);
    if (marker >= 0xc0 && marker <= 0xcf && !notFrames.includes(marker)) return view.getUint16(at + 7);
  }
  return undefined;
};

const webpWidth: WidthReader = (view) => {
  const chunk = ascii(view, 12, 4);
  if (chunk === "VP8 ") return low14(view.getUint16(26, true));
  if (chunk === "VP8L") return low14(view.getUint32(21, true)) + 1;
  return chunk === "VP8X" ? (view.getUint32(24, true) & 0xffffff) + 1 : undefined;
};

/** An AVIF names its size in an `ispe` box, whose place depends on the boxes before it. */
const avifWidth: WidthReader = (view) => {
  const at = ascii(view, 0, Math.min(view.byteLength, 4096)).indexOf("ispe");
  return at < 0 ? undefined : view.getUint32(at + 8);
};

const WIDTH_READERS: Readonly<Record<string, WidthReader>> = {
  png: pngWidth,
  jpeg: jpegWidth,
  webp: webpWidth,
  avif: avifWidth,
};

/** The width in pixels that an image names in its first bytes. Undefined when it cannot be read. */
export function imageWidth(image: Uint8Array, format: string): number | undefined {
  try {
    return WIDTH_READERS[format]?.(new DataView(image.buffer, image.byteOffset, image.byteLength)) || undefined;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
