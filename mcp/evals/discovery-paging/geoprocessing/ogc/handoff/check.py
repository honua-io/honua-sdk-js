"""Replay a projected-buffer handoff with two real jobs on the same loopback server."""
import argparse
import base64
import http.client
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import time

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from independent_grade import Readback, audit, finite, parse, private_directory, sha256
from observe import observe


def read(path):
    return parse(path.read_bytes())


def registered_case(path, expected):
    blob = path.read_bytes()
    case = parse(blob)
    if (sha256(blob) != expected or not all(finite(case.get(k)) for k in ("x", "y", "radius"))
            or case["radius"] <= 0):
        raise ValueError("Invalid registered case or digest")
    return case


def submitted_input(evidence, case):
    inputs = read(evidence / "submission.request")["inputs"]
    encoded = base64.b64decode(inputs["wkb"], validate=True)
    return (struct.unpack("<BIdd", encoded) == (1, 1, case["x"], case["y"])
            and inputs["srid"] == "3857" and inputs["geodesic"] == "false"
            and float(inputs["distance"]) == case["radius"])


def process_order(evidence):
    js, py = [read(evidence / (name + "-process.json")) for name in ("javascript", "python")]
    return (js["exitCode"] == py["exitCode"] == 0
            and js["started"] < js["completed"] <= py["started"] < py["completed"])


def provenance(reader, evidence, observation):
    answer, events, case = observation
    ack = read(evidence / "ack.json")
    response = read(evidence / "submission.response")
    submit, *reads = events
    path = "/ogc/processes/jobs/" + ack["jobId"]
    return {
        "registeredInput": submitted_input(evidence, case),
        "separateSequentialProcesses": process_order(evidence),
        "oneJavaScriptSubmission": (submit["lane"], submit["method"], submit["status"], submit["path"]) ==
                                   ("javascript", "POST", 201, "/ogc/processes/processes/geometry.buffer/execution")
                                   and submit["prefer"] == "respond-async",
        "boundAcknowledgement": ack["status"] == response["status"] == submit["acknowledgedStatus"] == "accepted"
                               and submit["jobId"] == response["jobID"] == answer["jobId"] == ack["jobId"]
                               and submit["location"] == reader.origin + path
                               and submit["responseSha256"] == sha256((evidence / "submission.response").read_bytes()),
        "pythonReadOnlySameJob": len(reads) >= 2 and all(
            row["lane"] == "python" and row["status"] == 200 and row["method"] == "GET"
            for row in reads) and all(row["path"] == path for row in reads[:-1])
            and reads[-1]["path"] == path + "/results",
        "pythonReturnedLiveOutput": read(evidence / "outputs.json") == read(evidence / "positive/results.response"),
    }


def run_case(args, reader, entry):
    label, path, case = entry
    evidence = args.state / label
    observe(args, path, evidence)
    answer = read(evidence / "answer.json")
    events = [parse(line) for line in (evidence / "traffic.jsonl").read_bytes().splitlines()]
    check = audit(case, answer, events, reader, private_directory(evidence / "positive"), True)
    checks = {"independentGeometryAndReadback": check["passed"], **provenance(reader, evidence, (answer, events, case))}
    return (answer, events), {
        "passed": all(checks.values()), "checks": checks,
        "independentChecksPassed": sum(check["checks"].values()), "independentChecksTotal": len(check["checks"]),
        "clientElapsedSeconds": round((read(evidence / "python-process.json")["completed"] -
                                       read(evidence / "javascript-process.json")["started"]) / 1e9, 3),
        "jsHttpCalls": sum(r["lane"] == "javascript" for r in events),
        "pythonHttpCalls": sum(r["lane"] == "python" for r in events),
        "submissions": sum(r["method"] == "POST" for r in events),
    }


def stale_controls(args, reader, observations):
    (old, _), (current, events), case = observations
    old_path = "/ogc/processes/jobs/" + old["jobId"]
    status, job = reader.get(old_path)
    code, body = reader.get(old_path + "/results")
    controls = {"oldJobStillReadable": status == code == 200 and parse(job)["status"] == "successful"
                and parse(job)["jobID"] == old["jobId"]
                and body == (args.state / "older/positive/results.response").read_bytes(),
                "distinctJobsWithEqualAreaAndDifferentBounds": old["jobId"] != current["jobId"]
                and old["area"] == current["area"] and old["bounds"] != current["bounds"]}
    challenges = [
        ("oldIdWithCurrentGeometry", {**current, "jobId": old["jobId"]}, "answerClaimsOwnSubmittedJob"),
        ("oldGeometryWithCurrentId", {**old, "jobId": current["jobId"]}, "reportedBoundsMatchMeasuredBounds"),
    ]
    for name, claim, target in challenges:
        verdict = audit(case, claim, events, reader, private_directory(args.state / name), True)
        controls[name] = (verdict["stage"] == "complete" and not verdict["passed"]
                          and verdict["checks"][target] is False and verdict["checks"]["gatewayReadMatchesIndependentResults"])
    return controls


def replay(args, reader, report):
    older = registered_case(args.older_case, args.older_sha256)
    current = registered_case(args.case, args.case_sha256)
    if older["radius"] != current["radius"] or (older["x"], older["y"]) == (current["x"], current["y"]):
        raise ValueError("Register buffers with the same radius and different centers")
    observations = []
    for entry in (("older", args.older_case, older), ("current", args.case, current)):
        report["stage"] = entry[0]
        observation, result = run_case(args, reader, entry)
        observations.append(observation)
        report["cases"][entry[0]] = result
    report["stage"] = "staleControls"
    report["controls"] = stale_controls(args, reader, (*observations, current))
    report["passed"] = all(r["passed"] for r in report["cases"].values()) and all(report["controls"].values())
    report["stage"] = "complete"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    for name in ("state", "case", "older-case", "key", "js-modules", "python"):
        parser.add_argument("--" + name, required=True, type=Path)
    for name in ("case-sha256", "older-sha256"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    if args.state.resolve().is_relative_to(HERE.parents[5]):
        parser.error("use private state outside the checkout")
    args.state = private_directory(args.state)
    report = {"workflow": "js-python-buffer-handoff", "kind": "development-reference",
              "passed": False, "stage": "preparation", "cases": {}}
    started = time.monotonic()
    try:
        reader = Readback(args.origin, {"X-API-Key": args.key.read_text().strip()})
        args.port = reader.port
        replay(args, reader, report)
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, IndexError, struct.error,
            http.client.HTTPException, subprocess.SubprocessError) as exc:
        (args.state / "failure.log").write_text(str(exc))
        report["errorType"] = type(exc).__name__
    report["elapsedSeconds"] = round(time.monotonic() - started, 3)
    output = json.dumps(report, indent=2)
    (args.state / "report.json").write_text(output + "\n")
    print(output)
    return int(not report["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
