"""Controls for single-row provenance and projected buffer readback."""
import math
import unittest

from published import check_row


class PublishedFootprintTest(unittest.TestCase):
    def setUp(self):
        self.case = {"x": 8_500_000.25, "y": -4_100_000.5, "radius": 930.5}
        self.expected = {"jobId": "current-job", "revision": 2}
        # A text transport can round every coordinate and still preserve the buffer.
        ring = [[round(self.case["x"] + self.case["radius"] * math.cos(i * math.tau / 32), 8),
                 round(self.case["y"] + self.case["radius"] * math.sin(i * math.tau / 32), 8)]
                for i in range(32)]
        self.feature = {"attributes": {"source_job": "current-job", "revision": 2},
                        "geometry": {"rings": [ring + [ring[0]]]}}
        self.rows = {"geometryType": "esriGeometryPolygon", "spatialReference": {"wkid": 3857},
                     "features": [self.feature]}

    def test_serialized_registered_polygon(self):
        self.assertTrue(check_row(self.rows, self.expected, self.case))

    def test_stale_provenance_with_identical_geometry(self):
        for field, old in (("source_job", "earlier-job"), ("revision", 1)):
            with self.subTest(field=field):
                row = dict(self.feature, attributes={**self.feature["attributes"], field: old})
                self.assertFalse(check_row(dict(self.rows, features=[row]), self.expected, self.case))

    def test_translated_polygon_with_identical_area(self):
        for point in self.feature["geometry"]["rings"][0][:-1]:
            point[0] += 2
        self.assertFalse(check_row(self.rows, self.expected, self.case))

    def test_incomplete_or_duplicated_feature(self):
        for changes in ({"features": []}, {"features": [self.feature, self.feature]},
                        {"exceededTransferLimit": True}):
            with self.subTest(fields=changes.keys()):
                self.assertFalse(check_row(dict(self.rows, **changes), self.expected, self.case))


if __name__ == "__main__":
    unittest.main()
