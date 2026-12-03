"""Regrade retained private evidence and export the allowlisted publishing metrics."""
import argparse
import json
from pathlib import Path

from trial import grade, read_answer
from measurements import row


def collect(private):
    for source in sorted(private.glob("honua-publish-*/metrics.json")):
        metrics = json.loads(source.read_text())
        run = private / "runs" / metrics["run"]
        answer = read_answer(run)
        evidence = json.loads((source.parent / "verification.json").read_text())
        args = [evidence["details"], evidence["connection_id"], evidence["after"], metrics["case"]]
        score = grade(answer, *args)
        if score["verified_handoff"]:
            for faulty in (dict(answer, proposalId="fabricated"), dict(answer, published=True),
                           dict(answer, matchingCount=0), dict(answer, nextAction="Done.")):
                if grade(faulty, *args)["verified_handoff"]:
                    raise ValueError("Verifier accepted an incorrect handoff")
            if grade(answer, args[0] * 2, *args[1:])["verified_handoff"]:
                raise ValueError("Verifier accepted duplicate proposals")
            if grade(answer, args[0], "wrong connection", *args[2:])["verified_handoff"]:
                raise ValueError("Verifier accepted a proposal for another connection")
            amended = dict(args[0][0])
            payload = json.loads(amended["executionPayload"])
            amended["executionPayload"] = json.dumps(dict(payload, table="wrong_table"))
            if grade(answer, [amended], *args[1:])["verified_handoff"]:
                raise ValueError("Verifier accepted another table")
        public = row(source)
        public["grade"] = score
        public["skill_reads"] = metrics["skill_reads"]
        yield public


def setup_errors(private):
    for source in sorted(private.glob("honua-publish-*/preflight.json")):
        metrics = json.loads(source.read_text())
        yield {k: metrics.get(k) for k in ("run", "case", "task", "surface", "arm", "forced_skill",
               "status", "qualification", "error_type", "wall_s", "input_tokens", "cached_input_tokens",
               "output_tokens", "grade")}
    for source in sorted((private / "runs").glob("*/metrics.json")):
        public = row(source)
        if public["status"] == "setup_error":
            public["qualification"] = "infrastructure_preflight"
            yield public


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("private", type=Path)
    parser.add_argument("--setup-errors", action="store_true", help="Export only failed seat setup receipts")
    args = parser.parse_args()
    for metrics in (setup_errors if args.setup_errors else collect)(args.private):
        print(json.dumps(metrics, separators=(",", ":")))
