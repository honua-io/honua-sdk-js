"""Publish with the typed admin client or independently read a synthetic public layer."""
import argparse
import json
from importlib.metadata import distribution, version
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlencode

from cases import CASES
from revision_readback import PublicReader, catalog, members_match


def verify_python_packages():
    registered = json.loads(Path(__file__).with_name("python-direct-results.json").read_text())
    for name, expected in registered["python_package_versions"].items():
        package = distribution(name)
        origin = json.loads(package.read_text("direct_url.json") or "{}")
        source = origin.get("vcs_info", {})
        if (package.version != expected or source.get("vcs") != "git"
                or source.get("commit_id") != registered["python_source_revision"]
                or origin.get("subdirectory") != f"packages/{name}"):
            raise ValueError(f"Install {name} from its registered Git revision before replay")


def receipt_matches(receipt, target):
    return (receipt.enabled is True and receipt.service_name == target.service_name
            and receipt.table == target.table and receipt.layer_name == target.layer_name
            and receipt.schema == target.schema and receipt.primary_key == target.primary_key)


def publish(info):
    from honua_admin import HonuaAdminClient, PublishLayerRequest

    target = PublishLayerRequest(table=info["table"], layer_name=info["title"], primary_key="id",
                                 geometry_column="geom", service_name="field_surveys")
    with HonuaAdminClient(info["baseUrl"], api_key=info["key"], allow_insecure_http=True,
                          max_retries=0) as admin:
        receipt = admin.publish_layer(info["connectionId"], target)
    return {"matches": receipt_matches(receipt, target),
            "versions": {name: version(name) for name in ("honua-admin", "honua-sdk")}}


def read_public(origin, case):
    _, title, field, value, rows = CASES[case]
    expected = [10 * i + 1 for i, row in enumerate(rows, 1) if row == value]
    reader = PublicReader(origin, None)
    base = "/rest/services/field_surveys/FeatureServer"
    entries = catalog(reader.get(base + "?f=json"))
    matches = [index for index, name in entries.items() if name == title]
    if len(matches) > 1:
        raise ValueError("Ambiguous published layer")
    control = urlencode({"f": "json", "where": "1=1", "returnCountOnly": "true"})
    status, body = reader.get(f"{base}/87/query?{control}")
    if status != 200 or "error" in body or type(body.get("count")) is not int:
        raise ValueError("Invalid control count")
    result = {"controlCount": body["count"], "published": bool(matches), "matchingCount": None, "exact": False}
    if matches:
        query = urlencode({"f": "json", "where": f"{field} = '{value}'", "returnIdsOnly": "true"})
        reply = reader.get(f"{base}/{matches[0]}/query?{query}")
        ids = reply[1].get("objectIds") if isinstance(reply[1], dict) else None
        result.update(public_index=matches[0], exact=members_match(reply, expected),
                      matchingCount=len(ids) if isinstance(ids, list) else None)
    return {**result, "reads": reader.calls}


def fresh_read(origin, case):
    command = [sys.executable, "-B", Path(__file__), "read", origin, case]
    return json.loads(subprocess.check_output(command, text=True, timeout=40))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("publish")
    reader = commands.add_parser("read")
    reader.add_argument("origin")
    reader.add_argument("case", choices=CASES)
    args = parser.parse_args()
    if args.action == "read":
        print(json.dumps(read_public(args.origin, args.case)))
    else:
        print(json.dumps(publish(json.load(sys.stdin))))
