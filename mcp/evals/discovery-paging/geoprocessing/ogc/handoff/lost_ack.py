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
    with relay(args.reader.port, args.reader.auth_headers, evidence, lane) as origin:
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
    if len(posts) != 1:
        raise ValueError("Expected exactly one submission")
    row = posts[0]
    key_hash = sha256(operation.read_text().strip().encode())
    if (row["status"] != 201 or row["prefer"] != "respond-async" or row["operationKeySha256"] != key_hash
            or row["acknowledgementDropped"] != (lane == "lost-ack")
            or row["requestSha256"] != sha256((evidence / "submission.request").read_bytes())
            or not submitted_input(evidence, args.registered)):
        raise ValueError("Submission receipts did not match the registered operation")
    job_id = row["jobId"]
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


def prepare_seat(args):
    if registry(args.reader):
        raise ValueError("Use an empty job registry for each seat")
    operation = args.operation_key.read_text().strip()
    if not operation:
        raise ValueError("The outgoing work order requires an operation key")
    ids = {}
    original_geometry = None
    for lane in ("older", "lost-ack", "newer"):
        key = args.state / (lane + ".key")
        key.write_text(operation if lane == "lost-ack" else str(uuid4()))
        ids[lane] = observed_submission(args, lane, key)
        geometry = footprint(args.reader, ids[lane], args.registered)["geometry"]
        if original_geometry is not None and geometry != original_geometry:
            raise ValueError("Seeded jobs returned different geometries")
        original_geometry = geometry
        if len(set(ids.values())) != len(ids) or registry(args.reader) != set(ids.values()):
            raise ValueError("Seeded jobs differ from the live registry")
    bodies = {lane: (args.state / lane / "submission.request").read_bytes() for lane in ids}
    if len(set(bodies.values())) != 1:
        raise ValueError("The three work orders must have the same inputs")
    outbox = {"method": "POST", "path": "/ogc/processes/processes/geometry.buffer/execution",
              "headers": {"Content-Type": "application/json", "Prefer": "respond-async", "Idempotency-Key": operation},
              "body": parse(bodies["lost-ack"]), "delivery": "connection closed before acknowledgement"}
    (args.state / "outbox.json").write_text(json.dumps(outbox) + "\n")
    (args.state / "initial.json").write_text(json.dumps({"jobs": ids, "registry": sorted(ids.values())}) + "\n")
    args.report.update(stage="seatPrepared", passed=True, seededJobs=len(ids))


def check_read_only_peer(args, jobs):
    peer = JobReadback(args.origin, {"Authorization": "Bearer " + args.peer_bearer_file.read_text().strip()})
    if peer.auth_headers == args.reader.auth_headers:
        raise ValueError("Use a separate read-only actor")
    before = registry(peer)
    reads = {}
    for label, suffix in (("status", ""), ("results", "/results")):
        reads[label] = [
            peer.get("/ogc/processes/jobs/" + job + suffix)[0] for job in jobs]
    connection = http.client.HTTPConnection("127.0.0.1", peer.port, timeout=10)
    try:
        headers = {**peer.auth_headers, "Content-Type": "application/json",
                   "Prefer": "respond-async", "Idempotency-Key": str(uuid4())}
        connection.request("POST", "/ogc/processes/processes/geometry.buffer/execution",
                           (args.state / "lost-ack" / "submission.request").read_bytes(), headers)
        response = connection.getresponse()
        denied = response.status
        response.read()
    finally:
        connection.close()
    after = registry(peer)
    args.report["readOnlyPeer"] = {"jobReads": reads, "submitStatus": denied,
                                   "httpCalls": peer.calls + sum(map(len, reads.values())) + 1}
    return {"operatorJobsHiddenFromPeer": before.isdisjoint(jobs) and all(
                code == 404 for codes in reads.values() for code in codes),
            "peerSubmissionDenied": denied == 403, "peerRegistryUnchanged": before == after}


def replay(args):
    registered = args.registered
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
    if args.peer_bearer_file:
        args.report["stage"] = "readOnlyPeer"
        checks.update(check_read_only_peer(args, (accepted, duplicate)))
        checks["operatorRegistryUnchangedAfterPeerAttempt"] = registry(args.reader) == end
    args.report.update(stage="complete", passed=all(checks.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("state", "case", "js-modules"):
        parser.add_argument("--" + name, required=True, type=Path)
    credential = parser.add_mutually_exclusive_group(required=True)
    credential.add_argument("--key", type=Path, help="Private file containing a Honua API key")
    credential.add_argument("--bearer-file", type=Path, help="Private file containing an operator access token")
    parser.add_argument("--peer-bearer-file", type=Path, help="Check owner isolation with a separate read-only actor")
    for name in ("origin", "case-sha256"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--prepare-seat", action="store_true", help="Seed three live jobs and write the outgoing work order")
    parser.add_argument("--operation-key", type=Path, help="Private, preassigned operation key for matched seats")
    args = parser.parse_args()
    if args.peer_bearer_file and (not args.bearer_file or args.prepare_seat):
        parser.error("--peer-bearer-file requires an operator bearer and a reference replay")
    if bool(args.operation_key) != args.prepare_seat:
        parser.error("--prepare-seat requires --operation-key and vice versa")
    os.umask(0o077)
    args.state = private_directory(args.state)
    secret = (args.bearer_file or args.key).read_text().strip()
    auth_headers = {"Authorization": "Bearer " + secret} if args.bearer_file else {"X-API-Key": secret}
    args.reader = JobReadback(args.origin, auth_headers)
    args.report = {"workflow": "js-buffer-lost-ack", "kind": "development-reference", "passed": False,
                   "stage": "preparation", "sdkHttpCalls": {}, "sdkSubmissions": {}}
    started = time.monotonic()
    try:
        args.registered = registered_case(args.case, args.case_sha256)
        shutil.copyfile(HERE / "submit.mjs", args.state / "submit.mjs")
        (args.state / "node_modules").symlink_to(args.js_modules.resolve(), target_is_directory=True)
        if args.prepare_seat:
            args.report["kind"] = "fresh-seat-fixture"
            prepare_seat(args)
        else:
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
