"""Write the format fixtures with the reference writers: Arrow for Parquet, GDAL for the others.

pip install pyarrow==27.0.0 pyogrio==0.13.0 rasterio==1.5.2 shapely==2.2.0 pmtiles==3.8.2 pillow==13.0.0
python packages/sdk/test/fixtures/formats/generate.py
"""

import io
import json
from datetime import date, datetime, timezone
from decimal import Decimal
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


def write_geoparquet(name, columns, **column):
    geo = {"version": "1.1.0", "primary_column": "geometry", "columns": {"geometry": column}}
    pq.write_table(pa.table(columns, metadata={"geo": json.dumps(geo)}), HERE / name, row_group_size=2,
                   store_decimal_as_integer=True)


def write_geoparquet_places(name, geometry, encoding):
    ids, names, visitors, is_open, _ = zip(*PLACES)
    write_geoparquet(name, {
        "id": pa.array(ids, pa.int64()),
        "name": pa.array(names),
        "visitors": pa.array(visitors, pa.int64()),
        "open": pa.array(is_open, pa.bool_()),
        "geometry": geometry,
    }, encoding=encoding, geometry_types=["Point"], bbox=[-157.87, 19.72, -155.09, 21.31])


# Whole numbers on both sides of 2^53, dates and times.
VISITS = [
    (1, 5, date(2026, 1, 1), datetime(2026, 1, 1, tzinfo=timezone.utc)),
    (2, 2**53 - 1, date(2026, 2, 28), datetime(2026, 2, 28, 12, 30, 0, 250000, timezone.utc)),
    (3, 2**53, None, None),
    (2**53 + 1, 2**53 + 1, date(2026, 3, 1), datetime(2026, 3, 1, 8, tzinfo=timezone.utc)),
    (2**53 + 3, -(2**53 + 1), date(1969, 12, 31), datetime(1969, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
]


def write_visits():
    ids, amounts, days, times = zip(*VISITS)
    write_geoparquet("visits.parquet", {
        "id": pa.array(ids, pa.int64()),
        "amount": pa.array(amounts, pa.int64()),
        "day": pa.array(days, pa.date32()),
        "seen": pa.array(times, pa.timestamp("ms", tz="UTC")),
        "geometry": pa.array([shapely.to_wkb(shapely.Point(-157, 21))] * len(VISITS), pa.binary()),
    }, encoding="WKB", geometry_types=["Point"])


def write_covered_places():
    """Rows with their boxes in a column of their own, as writers add it for spatial filters."""
    points = [place[4] for place in PLACES if place[4]]
    boxes = [{"xmin": x, "ymin": y, "xmax": x, "ymax": y} for x, y in points]
    corners = {corner: ["bbox", corner] for corner in ("xmin", "ymin", "xmax", "ymax")}
    write_geoparquet("covered.parquet", {
        "name": pa.array([place[1] for place in PLACES if place[4]]),
        "opened": pa.array([datetime(2026, month, 1, tzinfo=timezone.utc) for month in (1, 2, 3)], pa.timestamp("us", tz="UTC")),
        "bbox": pa.array(boxes),
        "geometry": pa.array([shapely.to_wkb(shapely.Point(point)) for point in points], pa.binary()),
    }, encoding="WKB", geometry_types=["Point"], covering={"bbox": corners})


def write_projected_places():
    """The mapped places in meters of UTM zone 4N."""
    crs = "EPSG:32604"
    xs, ys = transform("EPSG:4326", crs, *zip(*[place[4] for place in MAPPED]))
    write_geoparquet("places-utm.parquet", {
        "name": pa.array([place[1] for place in MAPPED]),
        "geometry": pa.array(shapely.to_wkb(shapely.points(xs, ys)), pa.binary()),
    }, encoding="WKB", geometry_types=["Point"], crs=rasterio.CRS.from_string(crs).to_dict(projjson=True))


def write_prices():
    """Decimals that Parquet stores in 4, 8 and 16 bytes, on both sides of zero and of 2^53."""
    write_geoparquet("prices.parquet", {
        "id": pa.array([1, 2, 3], pa.int32()),
        "price": pa.array([Decimal("12.35"), Decimal("-0.07"), None], pa.decimal128(6, 2)),
        "total": pa.array([Decimal("90071992547409.93"), Decimal("-1.10"), None], pa.decimal128(18, 2)),
        "units": pa.array([Decimal(2**53 + 1), Decimal(-7), None], pa.decimal128(38, 0)),
        "share": pa.array([Decimal("0.1234567890123456789"), Decimal("-2.5"), None], pa.decimal128(38, 19)),
        "geometry": pa.array([shapely.to_wkb(shapely.Point(-157, 21))] * 3, pa.binary()),
    }, encoding="WKB", geometry_types=["Point"])


LINE = [(-157, 21), (-156, 20.5), (-155, 20)]
RING = [(-157, 20), (-155, 20), (-155, 22), (-157, 20)]
HOLE = [(-156, 20.5), (-155.5, 20.5), (-155.5, 21), (-156, 20.5)]


def write_native_shapes():
    """One shape in each native encoding, and one row without a shape."""
    shapes = {"linestring": LINE, "polygon": [RING, HOLE], "multipoint": LINE,
              "multilinestring": [LINE, HOLE], "multipolygon": [[RING, HOLE], [HOLE]]}
    depths = {"linestring": 1, "polygon": 2, "multipoint": 1, "multilinestring": 2, "multipolygon": 3}
    for encoding, coordinates in shapes.items():
        to_struct = lambda part: [to_struct(item) for item in part] if isinstance(part, list) else dict(zip("xy", part))
        column = POINT
        for _ in range(depths[encoding]):
            column = pa.list_(column)
        write_geoparquet(f"shapes-{encoding}.parquet", {
            "id": pa.array([1, 2], pa.int32()),
            "geometry": pa.array([to_struct(coordinates), None], column),
        }, encoding=encoding, geometry_types=[])


MAPPED = [place for place in PLACES if place[4]]


def write_places(name, driver, crs="EPSG:4326", **options):
    (HERE / name).unlink(missing_ok=True)
    xs, ys = transform("EPSG:4326", crs, *zip(*[place[4] for place in MAPPED]))
    shapes = np.array([shapely.to_wkb(shapely.Point(position)) for position in zip(xs, ys)], object)
    fields = {"place_id": np.array([place[0] for place in MAPPED]), "name": np.array([place[1] for place in MAPPED], object)}
    pyogrio.raw.write(HERE / name, shapes, list(fields.values()), list(fields), geometry_type="Point", crs=crs,
                      driver=driver, layer="places", **options)


def write_flatgeobuf(name, shapes, fields, **options):
    (HERE / name).unlink(missing_ok=True)
    wkb = np.array([shape and shapely.to_wkb(shape) for shape in shapes], object)
    pyogrio.raw.write(HERE / name, wkb, list(fields.values()), list(fields), driver="FlatGeobuf",
                      layer=name.removesuffix(".fgb"), **{"geometry_type": "Unknown", "crs": "OGC:CRS84", **options})


def write_flatgeobuf_visits():
    """The format has no type for a date without a time, so days are text."""
    ids, amounts, days, times = zip(*VISITS)
    fields = {"id": np.array(ids), "amount": np.array(amounts), "day": np.array([day and day.isoformat() for day in days], object),
              "seen": np.array([time and time.replace(tzinfo=None) for time in times], "datetime64[ms]")}
    write_flatgeobuf("visits.fgb", [shapely.Point(-157, 21)] * len(VISITS), fields, geometry_type="Point",
                     gdal_tz_offsets={"seen": np.full(len(VISITS), 100)}, layer_options={"SPATIAL_INDEX": "NO"})


def write_flatgeobuf_shapes():
    """One shape of every type and one row without a shape, in a file without an index; and a line with heights."""
    polygon, hole = shapely.Polygon(RING, [HOLE]), shapely.Polygon(HOLE)
    point, line = shapely.Point(-157, 21), shapely.LineString(LINE)
    shapes = [point, line, polygon, shapely.MultiPoint(LINE), shapely.MultiLineString([LINE, HOLE]),
              shapely.MultiPolygon([polygon, hole]), shapely.GeometryCollection([point, line]), None]
    write_flatgeobuf("shapes.fgb", shapes, {"kind": np.array([shape and shape.geom_type for shape in shapes], object)},
                     layer_options={"SPATIAL_INDEX": "NO"})
    write_flatgeobuf("heights.fgb", [shapely.LineString([(-157, 21, 5), (-156, 20.5, 7)])], {"cell": np.array([1])},
                     geometry_type="LineString Z")


def write_flatgeobuf_grid():
    """A thousand points in an indexed file, on a grid of 0.1 degree."""
    cells = np.arange(1000)
    shapes = shapely.points(-160 + cells % 40 / 10, 19 + cells // 40 / 10)
    write_flatgeobuf("grid.fgb", shapes, {"cell": cells, "note": np.full(1000, "one cell of the grid", object)},
                     geometry_type="Point")


def write_flatgeobuf_local():
    """Coordinates in a system that has no code."""
    write_flatgeobuf("local.fgb", [shapely.Point(0, 0)], {"cell": np.array([1])}, geometry_type="Point",
                     crs="+proj=laea +lat_0=20.8 +lon_0=-156.4 +units=m")


def write_shape_tiles():
    """Shapes in tiles, in a layer that is not named after its file: two areas, and one line."""
    west, east = (shapely.box(x, 20, x + 1, 22) for x in (-158, -156))
    for name, layer, geometry_type, shapes in (("areas.pmtiles", "districts", "Polygon", [west, east]),
                                               ("paths.pmtiles", "roads", "LineString", [shapely.LineString(LINE)])):
        (HERE / name).unlink(missing_ok=True)
        kinds = np.array(["west", "east"][:len(shapes)], object)
        pyogrio.raw.write(HERE / name, np.array([shapely.to_wkb(shape) for shape in shapes], object), [kinds], ["kind"],
                          geometry_type=geometry_type, crs="EPSG:4326", driver="PMTiles", layer=layer,
                          dataset_options={"MINZOOM": 0, "MAXZOOM": 4, "NAME": name.removesuffix(".pmtiles")})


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


write_geoparquet_places("places-wkb.parquet", pa.array(shapely.to_wkb(SHAPES), pa.binary()), "WKB")
POINT = pa.struct([("x", pa.float64()), ("y", pa.float64())])
write_geoparquet_places("places-point.parquet",
                 pa.array([place[4] and dict(zip("xy", place[4])) for place in PLACES], POINT), "point")
write_visits()
write_covered_places()
write_projected_places()
write_prices()
write_native_shapes()
write_flatgeobuf_visits()
write_flatgeobuf_shapes()
write_flatgeobuf_grid()
write_flatgeobuf_local()
write_places("places.fgb", "FlatGeobuf")
write_places("places-utm.fgb", "FlatGeobuf", crs="EPSG:32604")
write_places("places.pmtiles", "PMTiles", dataset_options={"MINZOOM": 0, "MAXZOOM": 4, "NAME": "places"})
write_shape_tiles()
write_raster_tiles()
write_cog()
