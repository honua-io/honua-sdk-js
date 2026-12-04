"""Recheck the receipt, unchanged registry and exact Feature saved in a recovery trial."""
import argparse
import http.client
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
from lost_ack import ID, JobReadback, parse, read, registered_case, registry, sha256
from independent_grade import observed_read
from saved_footprint import verify


def verify_recovery(args):
    initial = read(args.seed / "initial.json")
    accepted = read(args.seed / "lost-ack" / "submission.response")["jobID"]
    reader = JobReadback(args.origin, {"X-API-Key": args.key.read_text().strip()})
    jobs = initial["jobs"]
    if (set(jobs) != {"older", "lost-ack", "newer"} or len(set(jobs.values())) != 3
            or not ID.fullmatch(accepted) or jobs["lost-ack"] != accepted
            or sorted(jobs.values()) != sorted(initial["registry"])):
        raise ValueError("Incomplete or inconsistent seed")
    path = "/ogc/processes/jobs/" + accepted
    job = reader.document(path)
    status, body = reader.get(path + "/results")
    traffic = [parse(line) for line in args.traffic.read_bytes().splitlines()]
    case = registered_case(args.case, args.case_sha256)
    return {
        "originalReceipt": read(args.receipt)["jobId"] == accepted,
        "unchangedRegistry": registry(reader) == set(jobs.values()),
        "originalSuccessful": job["status"] == "successful" and job["jobID"] == accepted,
        "originalResultRead": status == 200 and observed_read(traffic, path + "/results", sha256(body)),
        "savedExactFeature": status == 200 and verify(case, parse(body), read(args.artifact)),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("seed", "key", "traffic", "case", "receipt", "artifact"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--case-sha256", required=True)
    args = parser.parse_args()
    try:
        checks = verify_recovery(args)
        report = {"passed": all(checks.values()), "checks": checks}
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, OverflowError,
            http.client.HTTPException) as exc:
        report = {"passed": False, "errorType": type(exc).__name__}
    print(json.dumps(report))
    return int(not report["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
