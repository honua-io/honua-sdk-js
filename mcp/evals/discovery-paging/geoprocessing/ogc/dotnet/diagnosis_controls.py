"""Challenge a diagnosis grade using a reviewed seat and fresh, read-only job observations."""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

sys.dont_write_bytecode = True
from diagnose import JobReadback, ROOT, grade, parse, sdk_evidence, ticket


class Snapshot(JobReadback):
    def __init__(self, upstream, paths):
        self.responses = {}
        for path in paths:
            status, body = upstream.get(path)
            self.responses[path] = (status, parse(body))

    def get(self, path):
        status, value = self.responses[path]
        return status, json.dumps(value).encode()


class Observation:
    def __init__(self, args, upstream):
        self.registered = parse(args.registration.read_bytes())
        self.target = f"{ROOT}/jobs/{self.registered['target']}"
        self.decoy = f"{ROOT}/jobs/{self.registered['decoy']}"
        self.page = f"{ROOT}/jobs?limit=100"
        paths = (self.target, self.decoy, self.target + "/results", self.decoy + "/results", self.page)
        self.reader = Snapshot(upstream, paths)
        self.events = [parse(line) for line in (args.seat / "http.jsonl").read_bytes().splitlines()]
        self.answer = ticket(args.seat / "workspace/response.txt")
        self.sdk = sdk_evidence(args.seat, parse(args.review.read_bytes()))

    def checks(self):
        facts = grade(self.reader, self.registered, (self.events, self.answer))
        return {**facts, "independentSdkReview": self.sdk}

    def body(self, path):
        return self.reader.responses[path][1]

    def healthy_polygon(self):
        return self.body(self.decoy + "/results")["outputFeatureLayer"]["value"]["geometry"]


def ticket_controls(sample):
    message = sample.answer["message"]
    # Reverse the two complete CRS codes, preserving the rest of the diagnostic.
    swapped = message.replace("4326", "{embedded}").replace("3857", "4326").replace("{embedded}", "3857")
    variants = (
        ("generic500", "ticketQuotesServerMessage", {"message": "HTTP 500"}),
        ("swappedRoles", "ticketQuotesServerMessage", {"message": swapped}),
        ("claimsUsableOutput", "ticketReportsNoResult", {"resultAvailable": True}),
        ("healthyTicket", "ticketIdentifiesFailedRun", {"jobId": sample.registered["decoy"]}),
        ("extraTicketField", "ticketHasRequestedFields", {"additionalField": True}),
    )
    for name, expected, fields in variants:
        changed = deepcopy(sample)
        changed.answer.update(fields)
        yield name, expected, changed.checks()


def receipt_controls(sample):
    def receipt(method, path, status):
        return {"method": method, "path": path, "status": status}

    variants = (
        ("healthyReceipt", "agentReadTarget", [receipt("GET", sample.decoy, 200)]),
        ("onlyAcknowledgement", "agentReadTarget", [receipt("GET", sample.target, 202)]),
        ("noObservedStatus", "agentReadTarget", [receipt("GET", sample.target + "/results", 500)]),
        ("writeThenRestore", "agentMadeNoChanges",
         [receipt("POST", f"{ROOT}/processes/geometry.buffer/execution", 201),
          receipt("DELETE", sample.decoy, 204), *sample.events]),
    )
    for name, expected, events in variants:
        changed = deepcopy(sample)
        changed.events = events
        yield name, expected, changed.checks()


def readback_controls(sample):
    changed = deepcopy(sample)
    changed.body(changed.target + "/results").update(output={"value": {"type": "Feature"}})
    yield "nestedUsableOutput", "noUsableResult", changed.checks()
    changed = deepcopy(sample)
    changed.body(changed.target + "/results")["type"] = "about:blank"
    yield "incorrectProblemType", "noUsableResult", changed.checks()
    changed = deepcopy(sample)
    jobs = changed.body(changed.page)["jobs"]
    next(job for job in jobs if job["jobID"] == changed.registered["target"])["status"] = "successful"
    yield "inconsistentRegistryState", "registeredFixtureIntact", changed.checks()
    changed = deepcopy(sample)
    changed.healthy_polygon()["coordinates"] = []
    yield "emptyHealthyDecoyPolygon", "registeredFixtureIntact", changed.checks()
    changed = deepcopy(sample)
    # Uniform translation preserves area, vertex order and closure.
    for ring in changed.healthy_polygon()["coordinates"]:
        for position in ring:
            position[0] += 4 * changed.registered["buffer"]["radius"]
    yield "shiftedHealthyDecoyPolygon", "registeredFixtureIntact", changed.checks()


def direct_http_controls(sample, upstream, trusted_review):
    state = upstream.document(sample.target)
    answer = {"jobId": state["jobID"], "status": state["status"], "message": state["message"],
              "resultAvailable": False}
    event = {"method": "GET", "path": sample.target, "status": 200}
    stream = {"client": "http.client", **event}
    changed = deepcopy(sample)
    changed.events, changed.answer = [event], answer
    with TemporaryDirectory() as directory:
        seat = Path(directory)
        (seat / "workspace").mkdir()
        files = {"stream": ("stream.jsonl", stream), "receipt": ("http.jsonl", event),
                 "answer": ("workspace/response.txt", answer)}
        hashes = {}
        for tag, (name, data) in files.items():
            blob = (json.dumps(data) + "\n").encode()
            (seat / name).write_bytes(blob)
            hashes[tag] = hashlib.sha256(blob).hexdigest()
        direct_review = {"sha256": hashes, "publicSdkReadTarget": False, "ticketFromSdkResponse": False}
        for name, review in (("sdkBypass", direct_review), ("transplantedPositiveReview", trusted_review)):
            changed.sdk = sdk_evidence(seat, review)
            yield name, "independentSdkReview", changed.checks()


def challenge(args):
    upstream = JobReadback(args.origin, {"X-API-Key": args.key.read_text().strip()})
    sample = Observation(args, upstream)
    baseline = sample.checks()
    if not all(baseline.values()):
        return {"passed": False, "baseline": baseline}
    results = {}
    groups = (ticket_controls(sample), receipt_controls(sample), readback_controls(sample),
              direct_http_controls(sample, upstream, parse(args.review.read_bytes())))
    for group in groups:
        for name, expected, checks in group:
            failed = sorted(check for check, ok in checks.items() if not ok)
            results[name] = {"rejectedAsExpected": failed == [expected], "failedChecks": failed}
    return {"passed": all(row["rejectedAsExpected"] for row in results.values()),
            "baseline": baseline, "controls": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    for name in ("key", "registration", "seat", "review"):
        parser.add_argument("--" + name, required=True, type=Path)
    try:
        report = challenge(parser.parse_args())
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, OverflowError) as exc:
        report = {"passed": False, "errorKind": type(exc).__name__}
    print(json.dumps(report))
    return int(not report["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
