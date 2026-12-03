"""Read back an agent's own native MCP job and emit content-free outcome metrics."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent


def json_text(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if value.startswith("```json") and value.endswith("```"):
        value = value[7:-3].strip()
    try:
        return json.loads(value)
    except ValueError:
        return None


def payloads(result):
    data = result.get("structured_content")
    if isinstance(data, dict):
        yield data
        return
    for item in result.get("content", []):
        raw = json_text(item.get("text"))
        if not isinstance(raw, dict):
            continue
        yield raw
        for content in raw.get("contents", []):
            document = json_text(content.get("text"))
            if isinstance(document, dict):
                yield document


def numeric(value):
    return type(value) in (int, float) and math.isfinite(value)


def score(run, case, origin, key, private):
    metrics = json.loads((run / "metrics.json").read_text())
    submitted = []
    retrieved = {}
    final = None
    failed_packages = 0
    for line in (run / "stream.jsonl").read_text().splitlines():
        event = json.loads(line)
        item = event.get("item", {})
        if event.get("type") != "item.completed":
            continue
        if item.get("type") == "agent_message":
            final = json_text(item["text"])
        if item.get("type") != "mcp_tool_call" or item.get("error"):
            continue
        for data in payloads(item.get("result") or {}):
            job = data.get("jobId")
            if not isinstance(job, str):
                continue
            tool = item.get("tool")
            if tool == "honua_execute_plan":
                submitted.append(job)
            if tool in ("honua_get_job_results", "read_mcp_resource") and "artifacts" in data:
                for artifact in data["artifacts"]:
                    if isinstance(artifact.get("uri"), str) and artifact["uri"].startswith("data:"):
                        retrieved.setdefault(job, set()).add(artifact.get("artifactId"))
                failed_packages += data.get("status") == "Failed"
    answer = final if isinstance(final, dict) else {}
    own_job = isinstance(answer.get("jobId"), str) and answer["jobId"] in submitted
    selected = answer["jobId"] if own_job else (submitted[-1] if submitted else None)
    actual = {}
    if selected:
        subprocess.run(["node", str(HERE / "reference.mjs"), "read", str(key), str(case),
                        str(private), selected], stdout=subprocess.DEVNULL,
                       env={**os.environ, "HONUA_BASE_URL": origin}, check=False)
        actual = json.loads(private.read_text())
        if actual.get("jobId") != selected:
            raise ValueError("Readback identity mismatch")
    measured = actual.get("result") or {}
    bounds = answer.get("bounds")
    expected = measured.get("bounds", [])
    area = answer.get("area")
    artifact = answer.get("artifactId")
    checks = {
        "ownJob": own_job,
        "terminalJob": actual.get("status") == "Succeeded" and actual.get("resultStatus") == "Completed",
        "statusAnswer": answer.get("status") in ("Succeeded", "Completed"),
        "retrievedArtifact": isinstance(artifact, str) and artifact in retrieved.get(selected, set())
            and artifact == measured.get("artifactId"),
        "projectedCrs": actual.get("geometryChecks", {}).get("projectedCrs", False),
        "expectedGeometry": all(actual.get("geometryChecks", {}).get(k) for k in ("circleArea", "bounds")),
        "boundsAnswer": isinstance(bounds, list) and len(bounds) == len(expected) == 4
            and all(numeric(v) and abs(v - w) <= 1e-6 for v, w in zip(bounds, expected)),
        "areaAnswer": numeric(area) and numeric(measured.get("area")) and abs(area - measured["area"]) <= .0050001,
    }
    return {
        "arm": metrics["arm"], "case": metrics["case"], "passed": all(checks.values()), "checks": checks,
        "jobsSubmitted": len(submitted), "failedPackagesRetrieved": failed_packages,
        "terminalStatus": actual.get("status"), "artifactCount": actual.get("artifactCount"),
        **{k: metrics[k] for k in ("model", "effort", "role", "view", "wall_s", "usage", "tool_calls",
                                     "failed_tools", "session_errors", "http_calls", "skill_reads", "human_interventions")},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("run", "case", "key", "private"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--origin", required=True)
    args = parser.parse_args()
    uri = urlparse(args.origin)
    if uri.scheme != "http" or uri.hostname != "127.0.0.1":
        parser.error("Use the seat's loopback fixture origin")
    if args.private.exists() or args.private.resolve().is_relative_to(HERE.parents[3]):
        parser.error("Provide a new private evidence path outside the repository")
    print(json.dumps(score(args.run, args.case, args.origin, args.key, args.private), indent=2))


if __name__ == "__main__":
    main()
