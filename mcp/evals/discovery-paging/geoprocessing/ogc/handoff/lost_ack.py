"""Retry a projected buffer after its successful HTTP response is lost."""
import argparse
import http.client
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from uuid import uuid4

sys.dont_write_bytecode = True
from check import HERE, Readback, parse, private_directory, read, registered_case, sha256, submitted_input
from independent_grade import ID
from observe import execute, relay
from saved_footprint import verify


class JobReadback(Readback):
    calls = 0

    def document(self, path):
        self.calls += 1
        status, body = self.get(path)
        if status != 200:
            raise ValueError(f"Readback returned {status}")
        return parse(body)


def registry(reader):
    page = reader.document("/ogc/processes/jobs?limit=100")
    ids = {entry["jobID"] for entry in page["jobs"]}
    if (len(ids) != len(page["jobs"]) or len(ids) >= 100 or any(not ID.fullmatch(i) for i in ids)
            or any(link["rel"] == "next" for link in page["links"])):
        raise ValueError("A disposable service with one complete job list is required")
    return ids


def observed_submission(args, lane, operation):
    evidence = private_directory(args.state / lane)
    ack = evidence / "ack.json"
    with relay(args.reader.port, args.reader.key, evidence, lane) as origin:
        try:
            execute(["node", "--preserve-symlinks", args.state / "submit.mjs", origin,
                     args.case.resolve(), ack, operation], "sdk", evidence)
        except RuntimeError:
            if lane != "lost-ack":
                raise
    events = [parse(row) for row in (evidence / "traffic.jsonl").read_bytes().splitlines()]
    posts = [row for row in events if row["method"] == "POST"]
    args.report["sdkHttpCalls"][lane] = len(events)
    args.report["sdkSubmissions"][lane] = len(posts)
    ids = {row.get("jobId") for row in posts}
    key_hash = sha256(operation.read_text().strip().encode())
    if (not posts or len(ids) != 1 or not all(row["status"] == 201
            and row["prefer"] == "respond-async" and row["operationKeySha256"] == key_hash
            and row["acknowledgementDropped"] == (lane == "lost-ack")
            and row["requestSha256"] == sha256((evidence / "submission.request").read_bytes())
            for row in posts) or not submitted_input(evidence, args.registered)):
        raise ValueError("Submission receipts did not match the registered operation")
    job_id = ids.pop()
    if not ID.fullmatch(job_id):
        raise ValueError("Invalid job identifier")
    code = read(evidence / "sdk-process.json")["exitCode"]
    if lane == "lost-ack":
        if code == 0 or ack.exists():
            raise ValueError("The sender obtained an acknowledgement")
    elif code != 0 or read(ack)["jobId"] != job_id:
        raise ValueError("The SDK did not recover the observed job identifier")
    return job_id


def footprint(reader, job_id, case):
    path = "/ogc/processes/jobs/" + job_id
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        job = reader.document(path)
        if job["jobID"] != job_id or job["status"] not in ("accepted", "running", "successful"):
            raise ValueError("Job did not complete successfully")
        if job["status"] == "successful":
            result = reader.document(path + "/results")
            saved = result["outputFeatureLayer"]["value"]
            if not verify(case, result, saved):
                raise ValueError("Unexpected buffer geometry")
            return saved
        time.sleep(0.2)
    raise TimeoutError("Job did not complete before the deadline")


def recovered_once(before, after, accepted, claimed):
    return accepted not in before and claimed == accepted and after == before | {accepted}


def replay(args):
    registered = args.registered = registered_case(args.case, args.case_sha256)
    shutil.copyfile(HERE / "submit.mjs", args.state / "submit.mjs")
    (args.state / "node_modules").symlink_to(args.js_modules.resolve(), target_is_directory=True)
    operation = args.state / "operation.key"
    control = args.state / "control.key"
    for path in (operation, control):
        path.write_text(str(uuid4()))
    before = registry(args.reader)
    args.report["stage"] = "lostAcknowledgement"
    accepted = observed_submission(args, "lost-ack", operation)
    lost = registry(args.reader)
    args.report["stage"] = "retry"
    retried = observed_submission(args, "retry", operation)
    after = registry(args.reader)
    current = footprint(args.reader, retried, registered)
    args.report["stage"] = "duplicateControl"
    duplicate = observed_submission(args, "different-key", control)
    end = registry(args.reader)
    other = footprint(args.reader, duplicate, registered)
    args.report["newJobsAfterEachPhase"] = [len(snapshot - before) for snapshot in (lost, after, end)]
    checks = args.report["checks"] = {
        "sameRequestAcrossAllSubmissions": len({sha256((args.state / lane / "submission.request").read_bytes())
                                               for lane in ("lost-ack", "retry", "different-key")}) == 1,
        "acceptedBeforeRetry": lost == before | {accepted} and accepted not in before,
        "retryRecoveredExactlyOneJob": recovered_once(before, after, accepted, retried),
        "differentKeyAddedOneJob": duplicate not in after and end == after | {duplicate},
        "bothResultsMatchRegisteredPolygon": current["geometry"] == other["geometry"],
        "equivalentResultWithWrongReceiptRejected": not recovered_once(before, after, accepted, duplicate),
        "extraJobWithCorrectReceiptRejected": not recovered_once(before, end, accepted, retried),
    }
    args.report.update(stage="complete", passed=all(checks.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("state", "case", "key", "js-modules"):
        parser.add_argument("--" + name, required=True, type=Path)
    for name in ("origin", "case-sha256"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    args.state = private_directory(args.state)
    args.reader = JobReadback(args.origin, args.key.read_text().strip())
    args.report = {"workflow": "js-buffer-lost-ack", "kind": "development-reference", "passed": False,
                   "stage": "preparation", "sdkHttpCalls": {}, "sdkSubmissions": {}}
    started = time.monotonic()
    try:
        replay(args)
    except (OSError, RuntimeError, ValueError, TypeError, KeyError, IndexError,
            http.client.HTTPException, subprocess.SubprocessError) as exc:
        (args.state / "failure.log").write_text(str(exc))
        args.report["errorType"] = type(exc).__name__
    args.report["verifierHttpCalls"] = args.reader.calls
    args.report["elapsedSeconds"] = round(time.monotonic() - started, 3)
    output = json.dumps(args.report, indent=2)
    (args.state / "report.json").write_text(output + "\n")
    print(output)
    return int(not args.report["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
