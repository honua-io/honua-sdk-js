"""Write the format fixtures with the reference writers: Arrow for Parquet, GDAL for the others.

pip install pyarrow==27.0.0 pyogrio==0.13.0 rasterio==1.5.2 shapely==2.2.0 pmtiles==3.8.2 pillow==13.0.0
python packages/sdk/test/fixtures/formats/generate.py
"""

import io
import json
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pyogrio.raw
import rasterio
import shapely
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write as open_pmtiles
from rasterio.transform import from_bounds
from rasterio.warp import transform

HERE = Path(__file__).parent
PLACES = [
    (1, "Harbor", 9223372036854775807, True, (-157.87, 21.31)),
    (2, "Unmapped", None, False, None),
    (3, "Market", 7, None, (-157.86, 21.30)),
    (9007199254740993, "Museum", 9007199254740995, True, (-155.09, 19.72)),
]
SHAPES = [shapely.Point(position) if position else None for *_, position in PLACES]


def write_geoparquet(name, geometry, encoding):
    ids, names, visitors, is_open, _ = zip(*PLACES)
    table = pa.table({
        "id": pa.array(ids, pa.int64()),
        "name": pa.array(names),
        "visitors": pa.array(visitors, pa.int64()),
        "open": pa.array(is_open, pa.bool_()),
        "geometry": geometry,
    })
    column = {"encoding": encoding, "geometry_types": ["Point"], "bbox": [-157.87, 19.72, -155.09, 21.31]}
    geo = {"version": "1.1.0", "primary_column": "geometry", "columns": {"geometry": column}}
    pq.write_table(table.replace_schema_metadata({"geo": json.dumps(geo)}), HERE / name, row_group_size=2)


MAPPED = [place for place in PLACES if place[4]]


def write_places(name, driver, crs="EPSG:4326", **options):
    (HERE / name).unlink(missing_ok=True)
    xs, ys = transform("EPSG:4326", crs, *zip(*[place[4] for place in MAPPED]))
    shapes = np.array([shapely.to_wkb(shapely.Point(position)) for position in zip(xs, ys)], object)
    fields = {"place_id": np.array([place[0] for place in MAPPED]), "name": np.array([place[1] for place in MAPPED], object)}
    pyogrio.raw.write(HERE / name, shapes, list(fields.values()), list(fields), geometry_type="Point", crs=crs,
                      driver=driver, layer="places", **options)


def png(color):
    image = io.BytesIO()
    Image.new("RGB", (256, 256), color).save(image, "PNG")
    return image.getvalue()


def write_raster_tiles():
    """One red tile for the world, and four tiles of different colors below it."""
    colors = {(0, 0, 0): (255, 0, 0), (1, 0, 0): (0, 128, 0), (1, 1, 0): (0, 0, 255),
              (1, 0, 1): (255, 255, 0), (1, 1, 1): (0, 0, 0)}
    with open_pmtiles(HERE / "colors.pmtiles") as writer:
        for tile, color in sorted(colors.items(), key=lambda entry: zxy_to_tileid(*entry[0])):
            writer.write_tile(zxy_to_tileid(*tile), png(color))
        writer.finalize({"tile_type": TileType.PNG, "tile_compression": Compression.NONE,
                         "min_lon_e7": -1800000000, "min_lat_e7": -850511287,
                         "max_lon_e7": 1800000000, "max_lat_e7": 850511287,
                         "center_zoom": 0, "center_lon_e7": 0, "center_lat_e7": 0}, {"name": "colors"})


def write_cog():
    """West is 10, east is 200, and the south-west quarter has no data."""
    pixels = np.full((512, 512), 10, "uint8")
    pixels[:, 256:] = 200
    pixels[256:, :256] = 0
    west, south, east, north = -158, 20, -156, 22
    with rasterio.open(HERE / "quarters.tif", "w", driver="COG", width=512, height=512, count=1, dtype="uint8",
                       crs="EPSG:4326", transform=from_bounds(west, south, east, north, 512, 512), nodata=0,
                       compress="DEFLATE", blocksize=256, overview_resampling="nearest") as image:
        image.write(pixels, 1)


write_geoparquet("places-wkb.parquet", pa.array(shapely.to_wkb(SHAPES), pa.binary()), "WKB")
POINT = pa.struct([("x", pa.float64()), ("y", pa.float64())])
write_geoparquet("places-point.parquet",
                 pa.array([place[4] and dict(zip("xy", place[4])) for place in PLACES], POINT), "point")
write_places("places.fgb", "FlatGeobuf")
write_places("places-utm.fgb", "FlatGeobuf", crs="EPSG:32604")
write_places("places.pmtiles", "PMTiles", dataset_options={"MINZOOM": 0, "MAXZOOM": 4, "NAME": "places"})
write_raster_tiles()
write_cog()
