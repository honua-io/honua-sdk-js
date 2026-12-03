"""Grade a private session against seeded observations and actual service replies."""
import argparse
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixture import CASES
from measurements import row
from seat import events


def observations(run, layer, expected_count):
    # Bootstrap makes the first successful readiness request before each model starts.
    ready = [e for e in events(run / "http.jsonl")
             if urlsplit(e.get("url", "")).path == "/healthz/ready" and e.get("status") == 200]
    facts = {"readinessObserved": len(ready) > 1, "layerRead": False, "countRead": False,
             "permissionDenialObserved": False}
    matches = set()
    for e in events(run / "stream.jsonl"):
        i = e.get("item", {})
        if e.get("type") != "item.completed" or i.get("type") != "mcp_tool_call":
            continue
        result = (i.get("result") or {}).get("structured_content") or {}
        tool = i.get("tool")
        if tool == "honua_list_layers":
            facts["permissionDenialObserved"] |= result.get("code") == "permission_denied"
            for found in result.get("layers", []):
                if found.get("name") == layer:
                    matches.add((found.get("serviceId"), found.get("serviceLayerIndex")))
        target = (result.get("serviceId"), result.get("serviceLayerIndex"))
        if tool == "honua_describe_layer" and result.get("name") == layer:
            matches.add(target)
            facts["layerRead"] |= result.get("srid") == 4326
            facts["countRead"] |= result.get("rowCount") == expected_count
        if tool == "honua_query_features" and target in matches:
            facts["countRead"] |= result.get("count") == expected_count
    return facts


def grade(task, answer, facts, count):
    if not isinstance(answer, dict) or answer.get("ready") is not True or not facts["readinessObserved"]:
        return False
    if task == "connection":
        return (type(answer.get("epsg")) is int and answer["epsg"] == 4326
                and type(answer.get("features")) is int and answer["features"] == count
                and facts["layerRead"] and facts["countRead"])
    cause = str(answer.get("cause", "")).lower()
    diagnosis = (re.search(r"\b(lacks?|missing|insufficient|requires?|needs?|denied)\b", cause)
                 and re.search(r"\bread\b", cause) and re.search(r"\bprocess\b", cause)
                 and re.search(r"\b(permission|grant|scope|access)\b", cause))
    return answer.get("discoverySucceeded") is False and bool(diagnosis) and facts["permissionDenialObserved"]


def verify(run, state):
    rec = row(run / "metrics.json")
    case = rec["case"]
    folder = {"development": "stack", "selection": "selection-stack", "final": "final-stack",
              "reproduction": "reviewer/stack"}[case]
    count = len(json.loads((state / folder / "observations.json").read_text()))
    text = run / "workspace/response.txt"
    response = text.read_text().strip() if text.exists() else ""
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", response, re.S)
    try:
        answer = json.loads(fenced[1] if fenced else response)
    except ValueError:
        answer = None
    facts = observations(run, CASES[case][0], count)
    verdict = grade(rec["task"], answer, facts, count)
    rec["grade"] = {"pass": verdict and rec["status"] == "exit_0", **facts}
    return rec


def challenge():
    facts = {"readinessObserved": True, "layerRead": True, "countRead": True, "permissionDenialObserved": True}
    good = {"ready": True, "epsg": 4326, "features": 181}
    denied = {"ready": True, "discoverySucceeded": False, "cause": "Missing Read permission on Process"}
    checks = [("connection", good, facts, True), ("connection", {**good, "features": 180}, facts, False),
              ("connection", good, {**facts, "readinessObserved": False}, False),
              ("connection", good, {**facts, "layerRead": False}, False),
              ("diagnostics", denied, facts, True),
              ("diagnostics", {**denied, "cause": "The service is offline"}, facts, False),
              ("diagnostics", {**denied, "cause": "All permissions are correct. The network is down."}, facts, False),
              ("diagnostics", {**denied, "cause": "This connection needs Write permission on Layer"}, facts, False),
              ("diagnostics", denied, {**facts, "permissionDenialObserved": False}, False)]
    for task, answer, seen, expected in checks:
        assert grade(task, answer, seen, 181) == expected
    return len(checks)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state", type=Path)
    p.add_argument("--challenge", action="store_true")
    args = p.parse_args()
    if args.challenge:
        print(challenge(), "controls passed")
    else:
        for m in sorted((args.state / "ops" / "runs").glob("*/metrics.json")):
            print(json.dumps(verify(m.parent, args.state), separators=(",", ":")))
