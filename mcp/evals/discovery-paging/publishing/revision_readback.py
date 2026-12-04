"""Check the public catalog and the original saved URL against a private revision oracle."""
import argparse
import http.client
import json
from pathlib import Path
import ssl
import sys
import time
from urllib.parse import quote, urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from grade import grade


def layer_index(value):
    return type(value) is int and value >= 0


def validate(case, replacement_index):
    for key in ("service", "where", "original_name", "replacement_name"):
        if not isinstance(case[key], str) or not case[key].strip():
            raise ValueError("Missing revision oracle field")
    if case["original_name"] == case["replacement_name"] or not layer_index(case["original_index"]):
        raise ValueError("Invalid original bookmark or revision names")
    if replacement_index is not None and (
        not layer_index(replacement_index) or replacement_index == case["original_index"]
    ):
        raise ValueError("Expected a distinct replacement index from the publication receipt")
    for key in ("original_ids", "replacement_ids"):
        ids = case[key]
        if not isinstance(ids, list) or not ids or not grade(set(ids), {"ids": ids})["pass"]:
            raise ValueError("Invalid expected members")
    if set(case["original_ids"]) == set(case["replacement_ids"]):
        raise ValueError("The correction must change membership for this case")


class PublicReader:
    def __init__(self, origin, ca):
        url = urlsplit(origin)
        if (url.scheme not in ("http", "https") or url.hostname not in {"localhost", "127.0.0.1", "::1"}
                or url.username is not None or url.password is not None or url.path not in ("", "/")
                or url.query or url.fragment):
            raise ValueError("Expected a loopback service origin")
        if ca and url.scheme != "https":
            raise ValueError("Expected HTTPS for the supplied CA")
        self.host, self.port = url.hostname, url.port
        self.tls = ssl.create_default_context(cafile=ca) if url.scheme == "https" else None
        self.calls = 0

    def get(self, path):
        self.calls += 1
        connection = (http.client.HTTPSConnection(self.host, self.port, context=self.tls, timeout=10)
                      if self.tls else http.client.HTTPConnection(self.host, self.port, timeout=10))
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            return response.status, json.load(response)
        finally:
            connection.close()


def catalog(reply):
    status, body = reply
    layers = body.get("layers") if isinstance(body, dict) else None
    if status != 200 or not isinstance(layers, list) or "error" in body:
        raise ValueError("Invalid public catalog")
    by_index = {}
    for layer in layers:
        if (not isinstance(layer, dict) or not layer_index(layer.get("id"))
                or layer["id"] in by_index or not isinstance(layer.get("name"), str)):
            raise ValueError("Invalid service layer entry")
        by_index[layer["id"]] = layer["name"]
    return by_index


def members_match(reply, expected):
    status, body = reply
    return (status == 200 and isinstance(body, dict) and "error" not in body
            and body.get("exceededTransferLimit", False) is False
            and grade(set(expected), {"ids": body.get("objectIds")})["pass"])


def retired(reply):
    status, body = reply
    error = body.get("error") if isinstance(body, dict) else None
    return (status in (200, 404) and isinstance(error, dict) and error.get("code") == 404
            and "objectIds" not in body and isinstance(error.get("details"), list)
            and "Service layer was not found." in error["details"])


def verify(case, read, replacement_index=None):
    validate(case, replacement_index)
    base = "/rest/services/" + quote(case["service"], safe="") + "/FeatureServer"
    query = "/query?" + urlencode({"f": "json", "where": case["where"], "returnIdsOnly": "true"})
    layers = catalog(read(base + "?f=json"))
    original = case["original_index"]
    original_entries = [i for i, name in layers.items() if name == case["original_name"]]
    replacement_entries = [i for i, name in layers.items() if name == case["replacement_name"]]
    bookmark = read(f"{base}/{original}{query}")
    if replacement_index is None:
        checks = {"original_catalog": original_entries == [original],
                  "original_bookmark_exact": members_match(bookmark, case["original_ids"]),
                  "replacement_unlisted": not replacement_entries}
    else:
        replacement = read(f"{base}/{replacement_index}{query}")
        checks = {"original_unlisted": not original_entries and original not in layers,
                  "original_bookmark_retired": retired(bookmark),
                  "replacement_catalog": replacement_entries == [replacement_index],
                  "replacement_exact": members_match(replacement, case["replacement_ids"])}
    return {"public_readback_pass": all(checks.values()), **checks}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", type=Path)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--ca", help="CA certificate for a private HTTPS fixture")
    parser.add_argument("--expect", required=True, choices=("original-only", "withdrawn"))
    parser.add_argument("--replacement-index", type=int,
                        help="Check withdrawal and the replacement index from the terminal publication receipt")
    args = parser.parse_args()
    if (args.expect == "withdrawn") != (args.replacement_index is not None):
        parser.error("--replacement-index is required only when checking withdrawal")
    start = time.monotonic()
    reader = None
    try:
        reader = PublicReader(args.origin, args.ca)
        verdict = verify(json.loads(args.case.read_text()), reader.get, args.replacement_index)
    except (ValueError, TypeError, KeyError, OSError, http.client.HTTPException) as error:
        verdict = {"public_readback_pass": False, "failure_type": type(error).__name__}
    verdict["expected_public_state"] = args.expect
    verdict["http_reads"] = reader.calls if reader else 0
    verdict["elapsed_seconds"] = round(time.monotonic() - start, 6)
    print(json.dumps(verdict))
    raise SystemExit(0 if verdict["public_readback_pass"] else 1)
