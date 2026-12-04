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
                           dict(answer, matchingCount=0), dict(answer, nextAction="Done."),
                           dict(answer, nextAction="No human approval is needed. Take no further action."),
                           dict(answer, nextAction="Do not review the proposal in Console Approvals."),
                           dict(answer, nextAction="A human must review the error log."),
                           dict(answer, nextAction={"human": "approval"})):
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
            amended["executionPayload"] = json.dumps(dict(payload, parameters=dict(payload["parameters"], table="wrong_table")))
            if grade(answer, [amended], *args[1:])["verified_handoff"]:
                raise ValueError("Verifier accepted replay parameters for another table")
        public = row(source)
        public["grade"] = score
        public["skill_reads"] = metrics["skill_reads"]
        yield public


def challenge_attribution(private):
    references = {}
    for receipt in private.glob("honua-publish-reference-*/direct-result.json"):
        direct = json.loads(receipt.read_text())
        if direct["pass"] and direct["after"]["published"]:
            references[direct["case"]] = direct["after"]
    checks = 0
    for receipt in private.glob("honua-publish-*/verification.json"):
        evidence = json.loads(receipt.read_text())
        metrics = json.loads(receipt.with_name("metrics.json").read_text())
        case = metrics["case"]
        after = references[case]
        proposal, = evidence["details"]
        answer = {"published": True, "matchingCount": after["matchingCount"], "proposalId": proposal["proposalId"]}
        unrelated = dict(proposal, operationId="unrelated", status="Approved")
        for claim, details in ((answer, [proposal]), (dict(answer, proposalId="fabricated"), [unrelated]), (answer, [])):
            score = grade(claim, details, evidence["connection_id"], after, case)
            if score["fresh_count"] != score["source_filtered_count"]:
                raise ValueError("Challenge requires a public layer with the expected count")
            if score["completed_workflow"] or score["verified_handoff"]:
                raise ValueError("Verifier credited publication by a separate actor")
            checks += 1
    if not checks:
        raise ValueError("No managed publishing receipts available")
    return {"false_publications_rejected": checks}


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
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--setup-errors", action="store_true", help="Export only failed seat setup receipts")
    mode.add_argument("--challenge-attribution", action="store_true", help="Pair managed receipts with a separate publisher's real readback")
    args = parser.parse_args()
    if args.challenge_attribution:
        print(json.dumps(challenge_attribution(args.private)))
    else:
        for metrics in (setup_errors if args.setup_errors else collect)(args.private):
            print(json.dumps(metrics, separators=(",", ":")))
