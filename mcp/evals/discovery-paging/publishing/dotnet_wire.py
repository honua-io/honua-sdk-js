"""Screen .NET publication for observable outcomes before independent SDK call review."""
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
