"""Write the raster corpus with a reference writer, and what the reference reader decodes from each file.

pip install rasterio==1.5.2 numpy
python packages/sdk/test/fixtures/rasters/generate.py

Each image is 128 pixels wide and covers four tiles of 64 pixels at zoom 10, so that one stored pixel is one drawn
pixel. An overview of 64 pixels covers one tile at zoom 9. `corpus.json` lists the files, and `<name>.<level>.rgba.gz`
holds the expected pixels of a level: 0 is the image and 1 its overview.
"""

import gzip
import json
import struct
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.shutil import copy
from rasterio.transform import from_origin

HERE = Path(__file__).parent
SIDE = 128
TILE = {"z": 10, "x": 60, "y": 450}
WORLD = 20037508.342789244
PIXEL = 2 * WORLD / 2 ** TILE["z"] / 64
TRANSFORM = from_origin(-WORLD + TILE["x"] * 64 * PIXEL, WORLD - TILE["y"] * 64 * PIXEL, PIXEL, PIXEL)

row, column = np.mgrid[0:SIDE, 0:SIDE]
CENTER = slice(56, 64), slice(64, 72)
OTHER_CENTER = slice(64, 72), slice(64, 72)
INSIDE = (column - 60) ** 2 + (row - 70) ** 2 < 50 ** 2


def whole_range(band, low, high):
    """Give every level of the image, and its visible part, the lowest and the highest value."""
    band = band.copy()
    band[CENTER], band[OTHER_CENTER] = low, high
    return band


across, down = column // 4, row // 4
PICTURE = np.stack([across * 8, down * 8, (across + down) * 4]).astype("uint8")
SMOOTH = np.stack([40 + column // 2, 200 - row // 2, 60 + (column + row) // 4]).astype("uint8")
GREY = whole_range((column + row).astype("uint8"), 0, 255)
CLASSES = ((column // 16 + row // 16) % 5).astype("uint8")
COLORS = {0: (12, 34, 56), 1: (220, 30, 30), 2: (30, 160, 60), 3: (40, 80, 220), 4: (240, 220, 40)}
SOFT_EDGE = np.where(INSIDE, 55 + across * 5, 0).astype("uint8")
WIDE = whole_range((400 + across * 90 + down).astype("uint16"), 0, 4000)
WIDE_PICTURE = np.stack([WIDE, WIDE[::-1], WIDE.T])
WIDE_EDGE = SOFT_EDGE.astype("uint16") * 257
HEIGHTS = whole_range((column * 3.5 - row).astype("float32"), -200, 900)
HEIGHTS[:20, :20] = -9999
NODATA_TAG = struct.pack("<HHI", 42113, 2, 4)
LOWEST = np.finfo("float32").min
UNIT_PICTURE = (WIDE_PICTURE / 4000).astype("float32")

corpus = []


def to_bytes(values, low, high):
    return np.floor(np.clip((values.astype("float64") - low) / (high - low), 0, 1) * 255 + 0.5).astype("uint8")


def grey(bands, _):
    return np.stack([bands[0]] * 3)


def inverted_grey(bands, _):
    return 255 - grey(bands, _)


def one_bit_inverted_grey(bands, _):
    return np.stack([255 - bands[0] * 255] * 3)


def wide_grey(bands, _):
    return np.stack([to_bytes(bands[0], 0, 4000)] * 3)


def inverted_wide_grey(bands, _):
    return np.stack([to_bytes(4000.0 - bands[0], 0, 4000)] * 3)


def unit_picture(bands, _):
    return to_bytes(bands[:3], 0, 1)


def heights(bands, _):
    return np.stack([to_bytes(bands[0], -200, 900)] * 3)


def picture(bands, _):
    return bands[:3]


def wide_picture(bands, _):
    return to_bytes(bands[:3], 0, 4000)


def premultiplied_picture(bands, _):
    alpha = np.maximum(bands[3], 1).astype("float64")
    return np.minimum(np.floor(bands[:3] * 255.0 / alpha + 0.5), 255).astype("uint8")


def palette(bands, image):
    colors = image.colormap(1)
    table = np.array([colors.get(index, (0, 0, 0, 255))[:3] for index in range(256)], "uint8")
    return np.moveaxis(table[bands[0]], 2, 0)


def decode(path, to_colors, level):
    with rasterio.open(path) as image:
        overview = {"overview_level": level - 1} if level and image.overviews(1) else {}
    with rasterio.open(path, **overview) as image:
        size = SIDE >> level, SIDE >> level
        bands = image.read(out_shape=size)
        colors = np.concatenate([to_colors(bands, image), image.dataset_mask(out_shape=size)[None]]).astype("uint8")
    colors[:3, colors[3] == 0] = 0
    return np.moveaxis(colors, 0, 2).tobytes()


def rewrite(path, *, lowest_bit_first=False, replaced=None):
    """Make what the reference writer does not: a rounded nodata text, or bytes that start with their lowest bit."""
    content = path.read_bytes()
    if replaced:
        old, new = replaced
        assert content.count(old) == 1
        content = content.replace(old, new.rjust(len(old)))
    if lowest_bit_first:
        start, = struct.unpack_from("<I", content, 4)
        count, = struct.unpack_from("<H", content, start)
        entries = [content[start + 2 + 12 * i:][:12] for i in range(count)]
        tags = {struct.unpack_from("<H", entry)[0]: entry for entry in entries}
        fill_order = 266
        tags[fill_order] = struct.pack("<HHIHH", fill_order, 3, 1, 2, 0)
        table = struct.pack("<H", len(tags)) + b"".join(tags[tag] for tag in sorted(tags)) + bytes(4)
        reverse = bytes(int(f"{value:08b}"[::-1], 2) for value in range(256))
        offsets, = struct.unpack_from("<I", tags[324], 8)
        blocks = struct.unpack_from("<4I", content, offsets)
        changed = bytearray(content)
        for block in blocks:
            changed[block:block + 512] = changed[block:block + 512].translate(reverse)
        changed[4:8] = struct.pack("<I", len(content))
        content = bytes(changed) + table
    path.write_bytes(content)


def write(name, bands, *, colors=None, has_overview=False, mask=None, layout="GTiff", refused=None, tolerance=0,
          interpretation=None, second_page=None, has_second_overview=False,
          rewritten=None, **options):
    bands = bands if bands.ndim == 3 else bands[None]
    path = HERE / f"{name}.tif"
    created = {"tiled": True, "blockxsize": 64, "blockysize": 64, "compress": "DEFLATE", **options}
    if created["compress"] == "DEFLATE" and bands.dtype.kind in "iu" and "nbits" not in options:
        created.setdefault("predictor", 2)
    with TemporaryDirectory() as folder, rasterio.Env(GDAL_TIFF_INTERNAL_MASK=True):
        first = path if layout == "GTiff" else Path(folder) / "source.tif"
        with rasterio.open(first, "w", driver="GTiff", width=SIDE, height=SIDE, count=len(bands), dtype=bands.dtype,
                           crs="EPSG:3857", transform=TRANSFORM, **created) as image:
            image.write(bands)
            if colors:
                image.write_colormap(1, colors)
            if mask is not None:
                image.write_mask(mask)
        if has_overview:
            with rasterio.open(first, "r+") as image:
                image.build_overviews([2], Resampling.nearest)
        if second_page is not None:
            with rasterio.open(first, "w", driver="GTiff", width=second_page.shape[2],
                               height=second_page.shape[1], count=len(second_page), dtype="uint8",
                               append_subdataset="YES", photometric="RGB", compress="DEFLATE") as image:
                image.write(second_page)
            if has_second_overview:
                with rasterio.open(f"GTIFF_DIR:3:{first}", "r+") as image:
                    image.build_overviews([2], Resampling.nearest)
        if layout == "COG":
            copy(first, path, driver="COG", BLOCKSIZE=128, COMPRESS=created["compress"],
                 OVERVIEWS="FORCE_USE_EXISTING")
    Path(f"{path}.aux.xml").unlink(missing_ok=True)
    if rewritten:
        rewrite(path, **rewritten)
    if refused:
        corpus.append({"name": name, "refused": refused})
        return
    levels = [0, 1] if has_overview or second_page is not None else [0]
    for level in levels:
        (HERE / f"{name}.{level}.rgba.gz").write_bytes(gzip.compress(decode(path, interpretation, level), 9, mtime=0))
    corpus.append({"name": name, "levels": levels, "tolerance": tolerance})


def with_alpha(bands, alpha):
    return np.concatenate([bands if bands.ndim == 3 else bands[None], alpha[None]])


for existing in [*HERE.glob("*.tif"), *HERE.glob("*.rgba.gz")]:
    existing.unlink()

RGB = {"photometric": "RGB", "interpretation": picture}
write("rgb", PICTURE, has_overview=True, **RGB)
write("rgb-separate-bands", PICTURE, interleave="BAND", **RGB)
write("rgb-mask", PICTURE, mask=INSIDE, has_overview=True, **RGB)
write("rgb-mask-cloud-optimized", PICTURE, mask=INSIDE, has_overview=True, layout="COG", **RGB)
write("rgb-mask-one-level", PICTURE, mask=INSIDE, **RGB)
write("rgb-alpha", with_alpha(PICTURE, SOFT_EDGE), alpha="YES", has_overview=True, **RGB)
write("rgb-premultiplied-alpha",
      with_alpha(np.floor(PICTURE * (SOFT_EDGE / 255) + 0.5).astype("uint8"), SOFT_EDGE),
      photometric="RGB", alpha="PREMULTIPLIED", interpretation=premultiplied_picture)
write("rgb-infrared", with_alpha(PICTURE, SOFT_EDGE), alpha="NO", **RGB)
write("rgb-two-pages", PICTURE, second_page=255 - PICTURE[:, :64, :64], **RGB)
write("rgb-two-pages-copies", PICTURE, has_overview=True, second_page=255 - PICTURE, has_second_overview=True,
      **RGB)
write("rgb-jpeg", SMOOTH, compress="JPEG", jpeg_quality=95, tolerance=3, **RGB)

YCBCR = {"compress": "JPEG", "jpeg_quality": 95, "photometric": "YCBCR", "tolerance": 3, "interpretation": picture}
write("ycbcr-jpeg", SMOOTH, has_overview=True, **YCBCR)
write("ycbcr-jpeg-left-out-block", np.where((row < 64) & (column < 64), 255, SMOOTH).astype("uint8"), nodata=255,
      sparse_ok="YES", **YCBCR)
write("ycbcr-jpeg-mask", SMOOTH, mask=INSIDE, has_overview=True, layout="COG", **YCBCR)

PALETTE = {"photometric": "PALETTE", "colors": COLORS, "interpretation": palette}
write("palette", CLASSES, has_overview=True, **PALETTE)
write("palette-4-bit", CLASSES, nbits=4, **PALETTE)
write("palette-mask", CLASSES, mask=INSIDE, has_overview=True, layout="COG", **PALETTE)
write("palette-nodata", CLASSES, nodata=0, **PALETTE)

BLACK = {"photometric": "MINISBLACK"}
WHITE = {"photometric": "MINISWHITE"}
write("grey-black-is-zero", GREY, has_overview=True, interpretation=grey, **BLACK)
write("grey-white-is-zero", GREY, has_overview=True, interpretation=inverted_grey, **WHITE)
write("grey-white-is-zero-1-bit", INSIDE.astype("uint8"), nbits=1, interpretation=one_bit_inverted_grey, **WHITE)
write("grey-mask", GREY, mask=INSIDE, has_overview=True, interpretation=grey, **BLACK)
write("grey-alpha", with_alpha(GREY, SOFT_EDGE), alpha="YES", has_overview=True, interpretation=grey, **BLACK)
write("grey-and-other-band", with_alpha(GREY, SOFT_EDGE), alpha="NO", interpretation=grey, **BLACK)
write("grey-16-bit", WIDE, interpretation=wide_grey, **BLACK)
write("grey-white-is-zero-16-bit", WIDE, interpretation=inverted_wide_grey, **WHITE)
write("grey-alpha-16-bit", with_alpha(WIDE, WIDE_EDGE), alpha="YES", interpretation=wide_grey, **BLACK)
write("grey-big-endian-16-bit", WIDE, endianness="BIG", predictor=1, interpretation=wide_grey, **BLACK)
write("heights", HEIGHTS, nodata=-9999, interpretation=heights, **BLACK)
write("heights-rounded-nodata", np.where(HEIGHTS == -9999, LOWEST, HEIGHTS), nodata=float(LOWEST),
      rewritten={"replaced": (b"-3.4028234663852886e+38", b"-3.40282346638529e+38")}, interpretation=heights, **BLACK)
write("heights-left-out-block", np.where((row < 64) & (column < 64), -9999, HEIGHTS), nodata=-9999, sparse_ok="YES",
      interpretation=heights, **BLACK)

WIDE_RGB = {"photometric": "RGB", "interpretation": wide_picture}
write("rgb-16-bit", WIDE_PICTURE, has_overview=True, **WIDE_RGB)
write("rgb-16-bit-one-level", WIDE_PICTURE, **WIDE_RGB)
write("rgb-alpha-16-bit", with_alpha(WIDE_PICTURE, WIDE_EDGE), alpha="YES", has_overview=True, **WIDE_RGB)
NOT_A_NUMBER = np.where((row < 64) & (column < 64), np.nan, np.where(HEIGHTS == -9999, 0, HEIGHTS)).astype("float32")
write("heights-nan-left-out-block", NOT_A_NUMBER, nodata=np.nan, sparse_ok="YES", interpretation=heights, **BLACK)
write("grey-odd-nodata-left-out-block", np.where((row < 64) & (column < 64), 250, GREY).astype("uint8"), nodata=250,
      sparse_ok="YES", rewritten={"replaced": (NODATA_TAG + b"250", NODATA_TAG + b"999")}, interpretation=grey, **BLACK)
write("rgb-decimal", UNIT_PICTURE, photometric="RGB", interpretation=unit_picture)
write("rgb-decimal-64-bit", (WIDE_PICTURE / 4000).astype("float64"), predictor=3, photometric="RGB",
      interpretation=unit_picture)
write("three-bands-16-bit", WIDE_PICTURE, interpretation=wide_picture, **BLACK)

write("cmyk", with_alpha(PICTURE, SOFT_EDGE), photometric="CMYK", refused="CMYK")
write("lab", PICTURE, photometric="CIELAB", refused="CIELab")
write("rgb-12-bit", WIDE_PICTURE, photometric="RGB", nbits=12, refused="12-bit")
write("complex", HEIGHTS.astype("complex64"), refused="sample format 6")
write("grey-64-bit", GREY.astype("int64"), refused="64-bit")
write("grey-24-bit", GREY.astype("uint32"), nbits=24, refused="24-bit")
write("grey-20-bit", GREY.astype("uint32"), nbits=20, refused="20-bit")
write("grey-12-bit-big-endian", WIDE, nbits=12, endianness="BIG", refused="big-endian 12-bit")
write("heights-big-endian-left-out-block", np.where((row < 64) & (column < 64), -9999, HEIGHTS), nodata=-9999,
      endianness="BIG", predictor=1, sparse_ok="YES", refused="leaves out")
write("rgb-alpha-decimal", with_alpha(UNIT_PICTURE, np.where(INSIDE, 1, 0).astype("float32")), photometric="RGB",
      alpha="YES", refused="decimal numbers")
write("grey-12-bit-jpeg", WIDE, nbits=12, compress="JPEG", refused="JPEG")
write("grey-big-endian-predictor", WIDE, endianness="BIG", refused="big-endian")
write("heights-big-endian-predictor", HEIGHTS, endianness="BIG", predictor=3, refused="big-endian")
write("heights-64-bit-predictor", HEIGHTS.astype("float64"), predictor=2, refused="predictor 2")
write("heights-lerc", np.where(INSIDE, 5, np.nan).astype("float32"), compress="LERC", refused="LERC")
write("grey-alpha-lerc", with_alpha(GREY, INSIDE * 255).astype("uint8"), alpha="YES", compress="LERC", refused="LERC")
write("grey-1-bit-reversed", INSIDE.astype("uint8"), nbits=1, compress="NONE",
      rewritten={"lowest_bit_first": True}, refused="FillOrder")

lines = ",\n".join(f"    {json.dumps(entry)}" for entry in corpus)
(HERE / "corpus.json").write_text(f'{{\n  "tile": {json.dumps(TILE)},\n  "files": [\n{lines}\n  ]\n}}\n')
