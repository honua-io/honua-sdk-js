"""Check a receiver's saved Feature against a direct results GET and a registered buffer."""
import argparse
import json
import math
from pathlib import Path
import sys

sys.dont_write_bytecode = True
from check import read, registered_case
from independent import measure


def matches_buffer(case, saved):
    geometry_ok, srid, area, _ = measure(json.dumps(saved, allow_nan=False), case)
    if not geometry_ok or srid != 3857 or saved["type"] != "Feature":
        return False
    ring = saved["geometry"]["coordinates"][0][:-1]
    # This build's planar buffer uses eight segments per quadrant.
    vertices = 32
    vertex_tolerance_m = 1e-6
    x, y, radius = (case[name] for name in ("x", "y", "radius"))
    expected = [(x + radius * math.cos(i * math.tau / vertices),
                 y + radius * math.sin(i * math.tau / vertices)) for i in range(vertices)]
    regular = len(ring) == vertices and any(
        all(math.dist(point, ring[(start + direction * i) % vertices]) <= vertex_tolerance_m
            for i, point in enumerate(expected))
        for start in range(vertices) for direction in (-1, 1))
    expected_area = 0.5 * vertices * radius ** 2 * math.sin(math.tau / vertices)
    perimeter = 2 * vertices * radius * math.sin(math.pi / vertices)
    # Moving every vertex by at most e changes the shoelace area by at most P*e + n*e²/2.
    area_tolerance_m2 = perimeter * vertex_tolerance_m + vertices * vertex_tolerance_m ** 2 / 2
    return regular and abs(area - expected_area) <= area_tolerance_m2


def verify(case, results, saved):
    member = results["outputFeatureLayer"]
    return (member["mediaType"] == "application/geo+json" and saved == member["value"]
            and matches_buffer(case, saved))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("case", "results", "artifact"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--case-sha256", required=True)
    args = parser.parse_args()
    try:
        case = registered_case(args.case, args.case_sha256)
        passed = verify(case, read(args.results), read(args.artifact))
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, OverflowError):
        passed = False
    print(json.dumps({"savedFootprintVerified": passed}))
    return int(not passed)


if __name__ == "__main__":
    raise SystemExit(main())
