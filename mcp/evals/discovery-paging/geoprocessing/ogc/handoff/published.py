"""Read a protected publication from the receiving deployment with the sender offline."""
import argparse
import http.client
import json
from pathlib import Path
import sys
import time
from urllib.parse import quote, urlencode

sys.dont_write_bytecode = True
from check import Readback, parse, read, registered_case
from saved_footprint import matches_buffer


def fetch(reader, path):
    status, body = reader.get(path)
    doc = parse(body)
    if status != 200 or "error" in doc:
        raise ValueError("Peer read failed")
    return doc


def sender_offline(sender):
    try:
        sender.get("/healthz/ready")
    except ConnectionRefusedError:
        return True
    return False


def check_row(rows, expected, case):
    if (rows.get("geometryType") != "esriGeometryPolygon" or rows.get("exceededTransferLimit")
            or len(rows.get("features", [])) != 1):
        return False
    sr = rows["spatialReference"]
    if sr.get("latestWkid", sr.get("wkid")) != 3857:
        return False
    feature = rows["features"][0]
    attrs = feature["attributes"]
    geometry = feature["geometry"]
    local_sr = geometry.get("spatialReference", sr)
    if local_sr.get("latestWkid", local_sr.get("wkid")) != 3857:
        return False
    return (attrs.get("source_job") == expected["jobId"] and type(attrs.get("revision")) is int
            and attrs["revision"] == expected["revision"] and matches_buffer(case, {
                "type": "Feature", "geometry": {"type": "Polygon", "coordinates": geometry["rings"]},
                "honua:spatialReference": {"state": "known", "srid": 3857}}))


def denied(reader, path):
    status, body = reader.get(path)
    if status in (401, 403):
        return True
    doc = parse(body)
    return (status == 200 and doc.get("error", {}).get("code") in (401, 403, 498, 499)
            and not doc.get("features"))


def run(args):
    case = registered_case(args.case, args.case_sha256)
    expected = read(args.receipt)
    if not isinstance(expected.get("jobId"), str) or not expected["jobId"] or args.revision < 1:
        raise ValueError("Missing source receipt or revision")
    expected = {"jobId": expected["jobId"], "revision": args.revision}
    key = args.reader_key.read_text().strip()
    if not key:
        raise ValueError("Missing receiving identity")
    sender = Readback(args.sender, {})
    peer = Readback(args.peer, {"X-API-Key": key})
    if sender.origin == peer.origin or not sender_offline(sender):
        raise ValueError("Expected a distinct offline sender")
    service = "/rest/services/" + quote(args.service, safe="") + "/FeatureServer"
    layers = [layer for layer in fetch(peer, service + "?f=json")["layers"] if layer["name"] == args.layer]
    if len(layers) != 1 or type(layers[0]["id"]) is not int:
        raise ValueError("Published layer is missing or ambiguous")
    query = f"{service}/{layers[0]['id']}/query?"
    def query_path(where):
        return query + urlencode({"f": "json", "where": where, "outFields": "*",
                                  "returnGeometry": "true", "outSR": 3857})
    full = query_path("1=1")
    all_rows = fetch(peer, full)
    job = expected["jobId"].replace("'", "''")
    selected = fetch(peer, query_path(f"source_job = '{job}' AND revision = {args.revision}"))
    return {"registeredBufferAndProvenance": check_row(all_rows, expected, case),
            "filteredReadMatches": check_row(selected, expected, case) and selected["features"] == all_rows["features"],
            "anonymousQueryDenied": denied(Readback(args.peer, {}), full),
            "senderRemainedOffline": sender_offline(sender)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("sender", "peer", "service", "layer", "case-sha256"):
        parser.add_argument("--" + name, required=True)
    for name in ("case", "receipt", "reader-key"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--revision", type=int, required=True)
    args = parser.parse_args()
    started = time.monotonic()
    result = {"passed": False}
    try:
        result["checks"] = run(args)
        result["passed"] = all(result["checks"].values())
    except (OSError, ValueError, TypeError, IndexError, KeyError, AttributeError, http.client.HTTPException) as exc:
        result["errorType"] = type(exc).__name__
    result["elapsedSeconds"] = round(time.monotonic() - started, 3)
    print(json.dumps(result))
    return int(not result["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
