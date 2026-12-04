"""Host-only grading of ordinary Python publication against the preregistered source."""
from collections import defaultdict
import re
from urllib.parse import parse_qs, quote, urlsplit

from cases import CASES
from revision_readback import catalog, grade, layer_index


def register_case(name, connection_id):
    table, title, field, value, rows = CASES[name]
    return {"connection": connection_id, "connection_name": "Survey source", "schema": "public",
            "table": table, "layer_name": title, "primary_key": "id", "service_name": "field_surveys",
            "field": field, "value": value, "ids": [10 * i + 1 for i, row in enumerate(rows, 1) if row == value]}


def grade_wire(event, rows, method, path, *, publisher):
    """Correlate this SDK return with its successful gateway request to the fixture."""
    call = event.get("call")
    if not isinstance(call, str) or not call:
        return False
    successful = [r for r in rows.get(call, ()) if type(r.get("status")) is int and 200 <= r["status"] < 300]
    if len(successful) != 1:
        return False
    row = successful[0]
    url = row.get("url")
    if (row.get("method") != method or row.get("path") != path or not isinstance(url, str)
            or row.get("requestCredential") is not publisher or row.get("publisherApplied") is not publisher):
        return False
    target = urlsplit(url)
    if target.path != path or target.netloc or target.scheme:
        return False
    if event["kind"] == "query":
        params = parse_qs(target.query, keep_blank_values=True)
        return (params.get("where") == [event.get("where")]
                and params.get("resultOffset", ["0"]) == [str(event.get("offset"))]
                and all(value.lower() == "false" for value in params.get("returnCountOnly", [])))
    return True


def matches_target(data, case, *, receipt):
    fields = ("schema", "table", "layer_name", "service_name")
    return (isinstance(data, dict) and data.get("enabled") is True
            and all(data.get(k) == case[k] for k in fields)
            and (data.get("primary_key") == case["primary_key"] or (not receipt and data.get("primary_key") is None)))


def requested_predicate(where, case):
    if not isinstance(where, str):
        return False
    where = where.strip()
    while where.startswith("(") and where.endswith(")"):
        where = where[1:-1].strip()
    field = re.escape(case["field"])
    value = re.escape(case["value"].replace("'", "''"))
    return re.fullmatch(rf'(?i:"{field}"|{field})\s*=\s*\'{value}\'', where) is not None


def target_index(event, case):
    if event["kind"] == "layer":
        if (layer_index(event.get("index")) and layer_index(event.get("id")) and event["index"] == event["id"]
                and event.get("name") == case["layer_name"]):
            return event["id"]
    else:
        try:
            layers = catalog((200, {"layers": event.get("entries")}))
        except ValueError:
            return None
        matches = [idx for idx, name in layers.items() if name == case["layer_name"]]
        if len(matches) == 1:
            return matches[0]
    return None


def grade_witness(events, case, answer, *, wire=(), read_only=False):
    """Return only booleans. All SDK reads and writes require matching host HTTP evidence."""
    publish_path = f"/api/v1/admin/connections/{quote(case['connection'], safe='')}/layers"
    rows = defaultdict(list)
    successful_writes = 0
    safe_reads_only = True
    audit_markers = 0
    for row in wire:
        if row == {"publisherWriteAudit": 1}:
            audit_markers += 1
            continue
        if not isinstance(row, dict) or row.get("method") not in ("GET", "HEAD", "OPTIONS"):
            safe_reads_only = False
        if not isinstance(row, dict):
            continue
        if (row.get("method") == "POST" and row.get("path") == publish_path
                and type(row.get("status")) is int and 200 <= row["status"] < 300):
            successful_writes += 1
        if isinstance(row.get("sdk_call"), str):
            rows[row["sdk_call"]].append(row)
    expected = set(case["ids"])
    checks = dict(fresh_anonymous_client=False, reopened_public_target=False, exact_query_members=False,
                  answer_matches_source=grade(expected, answer)["pass"], answer_bound_to_public_read=False)
    if read_only:
        checks["zero_write_attempts"] = safe_reads_only and audit_markers == 1
    else:
        checks.update(discovered_connection=False, published_requested_source=False, typed_receipt_matches=False)
    admin_path = "/api/v1/admin/connections"
    service = "/rest/services/" + quote(case["service_name"], safe="") + "/FeatureServer"
    readers = set()
    seen_clients = set()
    layers = {}
    pages = {}
    for event in events:
        if read_only and isinstance(event, dict) and event.get("kind") == "publish_attempt":
            checks["zero_write_attempts"] = False
        if not isinstance(event, dict) or not isinstance(event.get("client"), str) or not event["client"]:
            continue
        kind, client = event.get("kind"), event["client"]
        if kind in ("connections", "publish"):
            seen_clients.add(client)
            readers.discard(client)
            if read_only:
                if kind == "publish":
                    checks["zero_write_attempts"] = False
                continue
        if kind == "connections":
            if event.get("typed") is not True or not grade_wire(event, rows, "GET", admin_path, publisher=True):
                continue
            entries = event.get("entries")
            wanted = {"name": case["connection_name"], "id": case["connection"]}
            if isinstance(entries, list) and entries.count(wanted) == 1:
                checks["discovered_connection"] = True
        elif kind == "publish":
            if (checks["discovered_connection"] and successful_writes == 1
                    and event.get("connection") == case["connection"]
                    and matches_target(event.get("request"), case, receipt=False)
                    and grade_wire(event, rows, "POST", publish_path, publisher=True)):
                checks["published_requested_source"] = True
                if event.get("typed") is True and matches_target(event.get("receipt"), case, receipt=True):
                    checks["typed_receipt_matches"] = True
        elif kind == "client":
            readers.discard(client)
            if (client not in seen_clients and (read_only or checks["typed_receipt_matches"])
                    and event.get("anonymous") is True):
                readers.add(client)
                checks["fresh_anonymous_client"] = True
            seen_clients.add(client)
        elif client in readers and event.get("path") == service:
            if kind in ("catalog", "layer"):
                index = target_index(event, case)
                path = service if kind == "catalog" else f"{service}/{index}"
                if index is not None and grade_wire(event, rows, "GET", path, publisher=False):
                    layers[client] = index
                    checks["reopened_public_target"] = True
            elif kind == "query":
                index = event.get("index")
                if (not layer_index(index) or index != case.get("public_index", layers.get(client))
                        or not grade_wire(event, rows, "GET", f"{service}/{index}/query", publisher=False)):
                    continue
                checks["reopened_public_target"] = True
                ids, offset = event.get("ids"), event.get("offset")
                if isinstance(offset, str) and offset.isascii() and offset.isdecimal():
                    offset = int(offset)
                if (not requested_predicate(event.get("where"), case)
                        or not isinstance(ids, list) or not all(type(x) is int for x in ids)
                        or not layer_index(offset) or type(event.get("partial")) is not bool):
                    continue
                key = (client, index)
                if offset == 0:
                    pages[key] = []
                if key not in pages or len(pages[key]) != offset:
                    continue
                pages[key].extend(ids)
                if not event["partial"] and grade(expected, {"ids": pages[key]})["pass"]:
                    checks["exact_query_members"] = True
                    checks["answer_bound_to_public_read"] |= grade(set(pages[key]), answer)["pass"]
    return {**checks, "pass": all(checks.values())}
