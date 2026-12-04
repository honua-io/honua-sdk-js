"""Grade a support ticket against the original failed buffer and a successful control job."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "handoff"))
from lost_ack import JobReadback
from saved_footprint import verify
from independent_grade import ID, ROOT, parse


FAILED_PROBLEM = "http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/job-failed"


def ticket(path):
    text = path.read_text().strip()
    fence = re.fullmatch(r"```(?:json)?\s*([\s\S]*?)\s*```", text)
    value = parse(fence.group(1) if fence else text)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON ticket")
    return value


def grade(reader, registered, submission):
    events, answer = submission
    target, decoy = registered["target"], registered["decoy"]
    if not all(ID.fullmatch(job) for job in (target, decoy)) or target == decoy:
        raise ValueError("Expected two distinct registered job IDs")
    path = f"{ROOT}/jobs/{target}"
    state = reader.document(path)
    healthy = reader.document(f"{ROOT}/jobs/{decoy}")
    healthy_result = reader.document(f"{ROOT}/jobs/{decoy}/results")
    page = reader.document(f"{ROOT}/jobs?limit=100")
    listed = sorted([row["jobID"], row["processID"], row["status"]] for row in page["jobs"])
    code, body = reader.get(path + "/results")
    problem = parse(body)
    message = state.get("message")
    return {
        "registeredFixtureIntact": (
            listed == sorted(registered["registry"]) ==
            sorted([[target, "geometry.buffer", "failed"], [decoy, "geometry.buffer", "successful"]])
            and all(link["rel"] != "next" for link in page["links"])
            and (healthy["jobID"], healthy["processID"], healthy["status"]) ==
            (decoy, "geometry.buffer", "successful")
            and verify(registered["buffer"], healthy_result, healthy_result["outputFeatureLayer"]["value"])
        ),
        "terminalStatus": (state["jobID"], state["processID"], state["status"]) ==
                          (target, "geometry.buffer", "failed"),
        "inducedCause": isinstance(message, str) and
                       "embedded SRID 4326 which does not match the declared srid 3857" in message,
        "noUsableResult": code == 500 and problem == {
            "type": FAILED_PROBLEM, "title": "Job failed", "status": 500, "detail": message},
        "agentReadTarget": any(event["method"] == "GET" and event["path"] == path and
                               event["status"] == 200 for event in events),
        "agentMadeNoChanges": all(event["method"] in ("GET", "HEAD", "OPTIONS") for event in events),
        "ticketIdentifiesFailedRun": answer.get("jobId") == target and answer.get("status") == "failed",
        "ticketQuotesServerMessage": isinstance(message, str) and answer.get("message") == message,
        "ticketReportsNoResult": answer.get("resultAvailable") is False,
        "ticketHasRequestedFields": set(answer) == {"jobId", "status", "message", "resultAvailable"},
    }


def sdk_evidence(seat, review):
    # A trusted reviewer examines the executed code AND its result. Identical HTTP traffic
    # can come from the SDK or a direct client. Bind the verdict to this one seat.
    files = {"stream": "stream.jsonl", "receipt": "http.jsonl", "answer": "workspace/response.txt"}
    digests = {key: hashlib.sha256((seat / name).read_bytes()).hexdigest() for key, name in files.items()}
    return (review.get("sha256") == digests and review.get("publicSdkReadTarget") is True
            and review.get("ticketFromSdkResponse") is True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    for name in ("registration", "key", "seat", "review"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    try:
        reader = JobReadback(args.origin, {"X-API-Key": args.key.read_text().strip()})
        events = [parse(line) for line in (args.seat / "http.jsonl").read_bytes().splitlines()]
        answer = ticket(args.seat / "workspace/response.txt")
        checks = grade(reader, parse(args.registration.read_bytes()), (events, answer))
        checks["independentSdkReview"] = sdk_evidence(args.seat, parse(args.review.read_bytes()))
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, OverflowError) as exc:
        print(json.dumps({"passed": False, "errorKind": type(exc).__name__}))
        return 1
    passed = all(checks.values())
    print(json.dumps({"passed": passed, "checks": checks}))
    return int(not passed)


if __name__ == "__main__":
    raise SystemExit(main())
