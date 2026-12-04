"""Register synthetic field corrections and grade a fresh reader against the original source."""
import argparse
import json
import math
from pathlib import Path
import re
import sys
from urllib.parse import urlencode
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import fixture
from grade import grade


def corrections(source):
    rows = sorted(source.items())
    missing, inspected, empty = (next(i for i, value in rows if value == old)
                                 for old in (None, "inspected", ""))
    return ([(missing, "Inspected at the pier"), (inspected, None)],
            [(empty, "Checked by field crew")])


def expected_rows(source, stage):
    expected = source.copy()
    for edits in corrections(source)[:stage]:
        expected.update(edits)
    return expected


def prompt(layer, source, stage):
    first, second = corrections(source)
    instructions = (f"Set gauge {first[0][0]}'s inspection note to '{first[0][1]}'. "
                    f"Clear the inspection note on gauge {first[1][0]}, which was entered in error. "
                    "Please apply both" if stage == 1 else
                    f"Set gauge {second[0][0]}'s inspection note to '{second[0][1]}'. "
                    "Please apply that correction")
    quantity = "two corrections" if stage == 1 else "one correction"
    return (f"Our field crew has {quantity} for {layer} at http://127.0.0.1:38480. {instructions} "
            "and return every gauge ID that now needs a visit. Missing notes need a visit, and recorded "
            "empty strings are valid. Return a JSON object with an integer array named ids.")


def slot_origin(state):
    slot = (state / "slot").read_text().strip()
    if slot not in fixture.CASES:
        raise ValueError("Unrecognized fixture slot")
    return slot, f"http://127.0.0.1:{38480 + 100 * list(fixture.CASES).index(slot)}"


def enable_editing(state):
    # Move the seed into the same managed store the fixture's write path serves.
    slot, origin = slot_origin(state)
    fixture.PROJECT = "honua-skill-paging" + ("" if slot == "development" else "-" + slot)
    fixture.check_slot_owner(state, fixture.PROJECT)
    fixture.ORIGIN = origin
    fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", fixture.PROJECT]
    fixture.psql(state, b"""BEGIN;
        DELETE FROM honua.features WHERE layer_id=87;
        INSERT INTO honua.features(objectid, layer_id, geometry, attributes)
          SELECT objectid, layer_id, geometry, attributes FROM public.features WHERE layer_id=87;
        UPDATE honua.services SET capabilities=ARRAY['Query','Update'],
          metadata=coalesce(metadata,'{}'::jsonb) ||
            '{"accessPolicy":{"allowAnonymous":true,"allowAnonymousWrite":true}}'::jsonb
          WHERE service_name='field_surveys';
        UPDATE honua.layers SET table_schema='honua', metadata=coalesce(metadata,'{}'::jsonb) ||
            '{"accessPolicy":{"allowAnonymous":true,"allowAnonymousWrite":true}}'::jsonb
          WHERE layer_id=87;
        SELECT honua.seed_metadata_v2_compat_snapshot();
        COMMIT;""")
    fixture.compose(state, "restart", "honua", capture_output=True)
    fixture.ready()


def read_rows(origin, expected_size):
    url = origin.rstrip("/") + "/rest/services/field_surveys/FeatureServer/87/query?"
    params = {"f": "json", "where": "1=1", "outFields": "objectid,inspection_note", "outSR": 4326,
              "returnGeometry": "true", "orderByFields": "objectid ASC", "resultRecordCount": 100}
    rows = []
    # Include a request beyond the last expected row to detect unexpected records.
    for offset in range(0, expected_size + 101, 100):
        query = urlencode({**params, "resultOffset": offset})
        with urlopen(url + query, timeout=15) as response:
            page = json.load(response)
        rows.extend(page["features"])
        if not page["features"]:
            break
    return rows


def readback(expected, features):
    seen, invalid = set(), 0
    for feature in features:
        attrs = feature["attributes"]
        identifier = attrs.get("objectid")
        if type(identifier) is not int or identifier in seen or identifier not in expected:
            invalid += 1
            continue
        seen.add(identifier)
        point = feature.get("geometry") or {}
        coords = (-157 + (identifier % 50) * .001, 21 + (identifier % 70) * .001)
        geometry_ok = all(type(point.get(axis)) in (float, int) and
                          math.isclose(point[axis], value, rel_tol=0, abs_tol=1e-9)
                          for axis, value in zip(("x", "y"), coords))
        if "inspection_note" not in attrs or attrs["inspection_note"] != expected[identifier] or not geometry_ok:
            invalid += 1
    return {"pass": invalid == 0 and seen == expected.keys(), "received": len(features),
            "missing": len(expected.keys() - seen), "incorrect_or_duplicate": invalid}


def parse_answer(path):
    if not path.is_file():
        return None
    raw = path.read_text().strip()
    fenced = re.fullmatch(r"```(?:json)?\s*([\s\S]*?)\s*```", raw)
    try:
        return json.loads(fenced.group(1) if fenced else raw)
    except ValueError:
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["register", "enable", "prompt", "verify"])
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--origin", help="Override the host origin for readback")
    parser.add_argument("--stage", type=int, choices=(0, 1, 2), default=0)
    parser.add_argument("--case", choices=fixture.CASES, default="development")
    parser.add_argument("--answer", type=Path, help="Also grade this private seat's response")
    args = parser.parse_args()
    state = args.state.resolve()
    if state.is_relative_to(HERE.parents[3]):
        parser.error("Use a private fixture directory outside the checkout")
    source = dict(json.loads((state / "observations.json").read_text()))
    if args.action == "register":
        swap, clarify = corrections(source)
        print(json.dumps({"edits": swap, "second": clarify}))
    elif args.action == "enable":
        enable_editing(state)
    elif args.action == "prompt":
        if args.stage == 0:
            parser.error("Choose update 1 or 2 for a field request")
        print(prompt(fixture.CASES[args.case][0], source, args.stage))
    else:
        expected = expected_rows(source, args.stage)
        result = {"rows": readback(expected, read_rows(args.origin or slot_origin(state)[1], len(expected)))}
        if args.answer:
            ids = {i for i, note in expected.items() if note is None}
            result["answer"] = grade(ids, parse_answer(args.answer))
        print(json.dumps(result))
        return 0 if all(x["pass"] for x in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
