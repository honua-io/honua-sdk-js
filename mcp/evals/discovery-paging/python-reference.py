"""Run the public Python SDK discovery and paging reference against a live GeoServices catalog."""

import argparse
import json
import os
import platform
import re
from collections import Counter
from importlib.metadata import version
from pathlib import Path
from time import perf_counter

import httpx
from honua_sdk import HonuaClient, ServiceAddress


def discover_layer(client, name):
    root = client.list_services()
    listings = [root, *(client.list_services(folder_name=f) for f in root.get("folders", []))]
    matches = []
    for listing in listings:
        for entry in listing["services"]:
            if entry.get("type") != "FeatureServer":
                continue
            address = ServiceAddress(entry["url"]) if entry.get("url") else entry["name"]
            service = client.feature_server(address)
            matches.extend((service, layer.id) for layer in service.get_metadata().layers if layer.name == name)
    if len(matches) != 1:
        raise ValueError(f"Expected one exact layer name match, found {len(matches)}")
    return matches[0]


def normalize(value):
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def collect(args, report):
    def observe(response):
        report["httpStatuses"][response.status_code] += 1
        url = response.request.url
        if url.path.endswith("/query"):
            report["requestedOffsets"].append(int(url.params.get("resultOffset", 0)))

    with (
        httpx.Client(base_url=args.url, event_hooks={"response": [observe]}) as transport_client,
        HonuaClient(args.url, client=transport_client) as client,
    ):
        service, layer_id = discover_layer(client, args.layer)
        schema = service.schema(layer_id)
        if schema.name != args.layer or schema.layer_id != layer_id:
            raise ValueError("Layer description disagrees with discovery")
        oid = schema.object_id_field or next((f.name for f in schema.fields if f.raw_type == "esriFieldTypeOID"), None)
        if not oid:
            raise ValueError("Layer does not advertise an object ID field")
        fields = [f for f in schema.fields if any(
            value and normalize(value) == normalize(args.field) for value in (f.name, f.alias)
        )]
        if len(fields) != 1 or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", fields[0].name):
            raise ValueError("Expected one note field with a simple SQL identifier")

        ids = []
        for page in service.query_pages(
            layer_id, where=f"{fields[0].name} IS NULL", out_fields=[oid], return_geometry=False,
            page_size=args.page_size, max_pages=None, extra_params={"orderByFields": f"{oid} ASC"},
        ):
            rows = [feature.attributes[oid] for feature in page.features]
            if any(type(oid_value) is not int for oid_value in rows):
                raise ValueError("Query returned an invalid feature ID")
            report["pages"].append({"offset": len(ids), "rows": len(rows), "more": page.exceeded_transfer_limit})
            ids.extend(rows)
        if not report["pages"] or report["pages"][-1]["more"]:
            raise ValueError("SDK paging ended without a terminal response")
        report.update(ids=ids, count=len(ids), uniqueCount=len(set(ids)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--layer", required=True)
    parser.add_argument("--output", type=Path, required=True, help="New private result file")
    parser.add_argument("--page-size", type=int, default=1000)
    parser.add_argument("--field", default="inspection note")
    args = parser.parse_args()
    if args.page_size < 1:
        parser.error("--page-size must be positive")
    report = {
        "python": platform.python_version(), "honuaSdk": version("honua-sdk"),
        "httpStatuses": Counter(), "requestedOffsets": [], "pages": [],
    }
    started = perf_counter()
    try:
        collect(args, report)
    except Exception as exc:
        report["error"] = str(exc)
    report["elapsedMs"] = round((perf_counter() - started) * 1000, 3)
    with os.fdopen(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as result:
        json.dump(report, result)
        result.write("\n")
    return int("error" in report)


if __name__ == "__main__":
    raise SystemExit(main())
