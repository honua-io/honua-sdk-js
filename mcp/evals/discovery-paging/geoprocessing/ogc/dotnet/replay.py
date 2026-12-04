"""Run the public .NET buffer example and grade a fresh job and results read for each case."""
import argparse
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "handoff"))
from check import registered_case
from independent_grade import ID, ROOT, Readback, case_submission, observed_read, parse, private_directory
from saved_footprint import verify


@contextmanager
def observe(args, private):
    gateway = Path(__file__).resolve().parents[3] / "seat-gateway.cjs"
    port_file = private / "port"
    env = {**os.environ, "UPSTREAM": args.origin, "PROCESS_KEY_FILE": str(args.key),
           "MCP_KEY_FILE": "", "HONUA_SEAT_LISTEN_FILE": str(port_file)}
    with (private / "traffic.jsonl").open("xb") as out, (private / "gateway.stderr").open("xb") as err:
        process = subprocess.Popen(["node", gateway], env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err)
        try:
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline and process.poll() is None:
                port = port_file.read_text() if port_file.exists() else ""
                if port.isdecimal():
                    yield f"http://127.0.0.1:{port}"
                    return
                time.sleep(0.025)
            raise RuntimeError("The private SDK observer did not start")
        finally:
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=5)


def rejects_shift(case, results, feature):
    # Give both the result and the saved artifact the same translation.
    # Equality, vertex count, radius and area alone would all accept it.
    shifted = deepcopy(feature)
    for vertex in shifted["geometry"]["coordinates"][0]:
        vertex[0] += case["radius"]
    shifted_results = deepcopy(results)
    shifted_results["outputFeatureLayer"]["value"] = shifted
    return not verify(case, shifted_results, shifted)


def run(args, case, reader, mode, seen):
    private = private_directory(args.state / mode)
    feature_path = private / "feature.json"
    row = {"mode": mode, "verified": False, "readbackCalls": 0, "sdkHttpCalls": None}
    traffic = private / "traffic.jsonl"
    try:
        with observe(args, private) as origin:
            command = [args.program, origin, args.key, args.case, feature_path, mode]
            with (private / "stdout").open("xb") as out, (private / "stderr").open("xb") as err:
                start = time.monotonic()
                try:
                    result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=out, stderr=err, timeout=55)
                    row["exitCode"] = result.returncode
                finally:
                    row["clientElapsedSeconds"] = round(time.monotonic() - start, 3)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        row["executionError"] = type(exc).__name__
    if not traffic.is_file():
        return row
    try:
        events = [parse(line) for line in traffic.read_bytes().splitlines()]
        row["sdkHttpCalls"] = len(events)
        row["submissions"] = sum(event["method"] == "POST" for event in events)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        row["observationError"] = type(exc).__name__
        return row
    if "executionError" in row or row.get("exitCode") != 0:
        return row
    try:
        receipt = parse((private / "stdout").read_bytes())
        job = receipt["jobId"]
        if not ID.fullmatch(job) or job in seen or receipt["accepted"] != "accepted":
            return row
        seen.add(job)
        path = f"{ROOT}/jobs/{job}"
        submission, acknowledged = case_submission(events, job)
        row["ownAcknowledgementVerified"] = bool(acknowledged and row["submissions"] == 1
                                                 and submission[2] == "geometry.buffer")
        if not row["ownAcknowledgementVerified"]:
            return row
        submission_index = submission[0]
        discovered = [event["path"] for event in events[:submission_index]
                      if event["method"] == "GET" and event["status"] == 200]
        row["discoveryVerified"] = discovered == [f"{ROOT}/processes", f"{ROOT}/processes/geometry.buffer"]
        row["pollVerified"] = any(event["method"] == "GET" and event["status"] == 200
                                  and event["path"] == path for event in events[submission_index + 1:])
        row["readbackCalls"] += 1
        status, body = reader.get(path)
        observed = parse(body)
        terminal = "successful" if mode == "buffer" else "failed"
        row["terminalConfirmed"] = (status == 200 and observed["jobID"] == job
                                    and observed["processID"] == "geometry.buffer"
                                    and receipt["terminal"] == observed["status"] == terminal)
        row["readbackCalls"] += 1
        status, body = reader.get(path + "/results")
        row["resultsHttpStatus"] = status
        results = parse(body)
        if mode == "buffer":
            saved = parse(feature_path.read_bytes())
            row["geometryVerified"] = status == 200 and verify(case, results, saved)
            row["equalAreaShiftRejected"] = rejects_shift(case, results, saved)
            row["sdkReadMatchesIndependentResult"] = observed_read(events, path + "/results", sha256(body).hexdigest())
            row["verified"] = row["geometryVerified"] and row["equalAreaShiftRejected"] and row["sdkReadMatchesIndependentResult"]
        else:
            message = observed.get("message", "").lower()
            row["reportedSridConflict"] = ("embedded srid 4326" in message and "declared srid 3857" in message)
            row["failedResultConfirmed"] = (status == results["status"] == 500
                                            and results["type"].endswith("/job-failed")
                                            and "outputFeatureLayer" not in results and not feature_path.exists())
            row["verified"] = row["failedResultConfirmed"] and row["reportedSridConflict"]
        row["verified"] = all(row[k] for k in ("verified", "terminalConfirmed", "ownAcknowledgementVerified",
                                                "discoveryVerified", "pollVerified"))
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        row["verificationError"] = type(exc).__name__
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("program", "key", "case", "state"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--case-sha256", required=True)
    parser.add_argument("--origin", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    args.state = private_directory(args.state)
    case = registered_case(args.case, args.case_sha256)
    reader = Readback(args.origin, {"X-API-Key": args.key.read_text().strip()})
    seen = set()
    attempts = [run(args, case, reader, mode, seen) for mode in ("buffer", "conflicting-crs")]
    passed = all(row["verified"] for row in attempts)
    print(json.dumps({"verified": passed, "attempts": attempts}))
    return int(not passed)


if __name__ == "__main__":
    raise SystemExit(main())
