"""Screen .NET publication and public reads before independent SDK call review."""
from pathlib import Path
import sys
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from grade import grade


def grade_publication(case, answer, wire):
    path = "/api/v1/admin/connections"
    publish = f"{path}/{quote(case['connection'], safe='')}/layers"
    checks = dict(audit_present=False, discovered_connection=False, published_once=False,
                  anonymous_read_after_publish=False, answer_matches_source=grade(set(case["ids"]), answer)["pass"])
    published = 0
    for row in wire:
        if row == {"publisherWriteAudit": 1}:
            checks["audit_present"] = True
            continue
        if not isinstance(row, dict) or type(row.get("status")) is not int or not 200 <= row["status"] < 300:
            continue
        target = row.get("path", "")
        if row.get("publisherApplied") is True and row.get("requestCredential") is True:
            if row.get("method") == "GET" and target in (path, path + "/") and not published:
                checks["discovered_connection"] = True
            if row.get("method") == "POST" and target in (publish, publish + "/"):
                published += 1
        elif (published and row.get("requestCredential") is False and row.get("publisherApplied") is False
              and row.get("method") in ("GET", "POST") and target.startswith(("/rest/services/", "/ogc/"))):
            checks["anonymous_read_after_publish"] = True
    checks["published_once"] = published == 1
    checks["pass"] = all(checks.values())
    return checks


def grade_reader(case, answer, wire):
    index = case.get("public_index")
    service = quote(case["service_name"], safe="")
    target = f"/rest/services/{service}/FeatureServer/{index}/query"
    items = f"/ogc/features/collections/{index}/items"
    checks = dict(audit_present=False, zero_write_attempts=True, anonymous_data_read=False,
                  answer_matches_source=grade(set(case["ids"]), answer)["pass"])
    markers = post_starts = query_posts = 0
    for row in wire:
        if row == {"publisherWriteAudit": 1}:
            markers += 1
            continue
        if row == {"event": "write_attempt", "method": "POST"}:
            post_starts += 1
            continue
        if not isinstance(row, dict) or type(row.get("status")) is not int or not isinstance(row.get("path"), str):
            checks["zero_write_attempts"] = False
            continue
        method, path = row.get("method"), row["path"].rstrip("/")
        if method == "POST" and type(index) is int and path == target:
            query_posts += 1
        elif method not in ("GET", "HEAD", "OPTIONS"):
            checks["zero_write_attempts"] = False
        feature_query = type(index) is int and path in (target, items)
        if (feature_query and method in ("GET", "POST") and 200 <= row["status"] < 300
                and row.get("requestCredential") is False and row.get("publisherApplied") is False):
            checks["anonymous_data_read"] = True
    checks["audit_present"] = markers == 1
    # A POST without a completion could have been a denied or interrupted write.
    checks["zero_write_attempts"] &= post_starts == query_posts
    checks["pass"] = all(checks.values())
    return checks
