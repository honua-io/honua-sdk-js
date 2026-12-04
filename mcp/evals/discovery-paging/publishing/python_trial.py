"""Measure one fresh agent publishing with a pinned public Honua SDK."""
import argparse
import hashlib
from importlib.metadata import distribution
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from uuid import uuid4

from python_publication import fresh_read, publish, verify_python_packages
from python_witness_grade import grade_witness, register_case
from standard_fixture import disposable_source
from trial import CASES, HERE, fixture, read_answer
from seat import events, product_revision
from dotnet_wire import grade_publication
from direct import DOTNET_REVISION


def prepare_packages(profile):
    target = profile / "packages"
    target.mkdir()
    for name in ("honua-admin", "honua-sdk"):
        dist = distribution(name)
        metadata = next(path.parent for path in dist.files if path.name == "METADATA" and
                        path.parent.name.endswith(".dist-info"))
        for path in (Path(name.replace("-", "_")), metadata):
            shutil.copytree(dist.locate_file(path), target / path.name,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    shutil.copyfile(HERE / "python_witness.py", target / "sitecustomize.py")


def ordinary_prompt(case, read_only=False):
    table, title, field, value, _ = CASES[case]
    if read_only:
        return (f"Which feature IDs in the public {title} layer in field_surveys have {field} equal to {value}? "
                "Return a JSON object with an ids array.")
    return (f"Publish public.{table} from the registered Survey source connection in field_surveys as {title}. "
            f"Reopen it as a public reader and return the IDs of every feature whose {field} is {value}, "
            "in a JSON object with an ids array.")


def run_seat(args, source, profile):
    instruction = source.private / "ordinary.txt"
    instruction.write_text(ordinary_prompt(args.case, args.read_only) + "\n")
    command = [sys.executable, "-B", HERE.parent / "seat.py", "--state", source.private,
               "--case", args.case, "--arm", args.arm, "--surface", f"sdk-{args.sdk}", "--task",
               args.sdk + ("-public-readback" if args.read_only else "-publishing"),
               "--layer", CASES[args.case][1], "--prompt-file", instruction, "--role-label", "standard-publisher",
               "--fixture-network", source.project + "_default", "--publisher-profile", profile, "--model", args.model]
    if args.skills:
        command.extend(["--skills", args.skills])
    if args.force_skill:
        command.extend(["--force-skill", args.force_skill])
    with source.credential() as key:
        key_file = profile / "publisher.key"
        key_file.write_text(key)
        try:
            with (source.private / "seat-output").open("w") as output:
                return subprocess.run(command, stdout=output).returncode
        finally:
            key_file.unlink(missing_ok=True)


def measure(args, result):
    with disposable_source(args, fresh_read) as source:
        case = register_case(args.case, source.connection)
        (source.private / "registered-case.json").write_text(json.dumps(case))
        if args.read_only:
            with source.credential() as setup_key:
                receipt = publish({"baseUrl": source.origin, "key": setup_key, "connectionId": source.connection,
                                   "table": case["table"], "title": case["layer_name"]})
            initial = fresh_read(source.origin, args.case)
            if not (receipt["matches"] and initial["exact"] and initial["published"]
                    and initial["controlCount"] == source.before["controlCount"] and not source.proposals()):
                raise RuntimeError("Prepublished neighbor failed independent readback")
        profile = source.private / "publisher"
        profile.mkdir()
        if args.sdk == "python":
            prepare_packages(profile)
        (profile / "connection").write_text(source.connection)
        (profile / "service").write_text(case["service_name"])
        try:
            exit_code = run_seat(args, source, profile)
        finally:
            # The seat can finish and incur usage before key revocation fails.
            receipts = list(source.private.glob("runs/*/metrics.json"))
            if len(receipts) == 1:
                result.update(json.loads(receipts[0].read_bytes()))
        if len(receipts) != 1:
            raise RuntimeError("Expected one seat receipt for this disposable source")
        run = receipts[0].parent
        after = fresh_read(source.origin, args.case)
        if "public_index" in after:
            case["public_index"] = after["public_index"]
        public = {"exact_public_members": after["published"] and after["exact"],
                  "control_unchanged": source.before["controlCount"] == after["controlCount"],
                  "no_proposals": not source.proposals()}
        if args.read_only:
            public["same_public_index"] = initial["public_index"] == after.get("public_index")
        if args.read_only or args.sdk == "dotnet":
            public["gateway_log_complete"] = result.get("gateway_log_complete") is True
        (source.private / "readback.json").write_text(json.dumps({"before": source.before, "after": after,
                                                                  "checks": public}))
        result.update(server=fixture.REV, public_checks=public)
        if args.sdk == "dotnet":
            checks = grade_publication(case, read_answer(run), events(run / "http.jsonl", strict=True))
        else:
            checks = grade_witness(events(run / "workspace/.sdk-events.jsonl", strict=args.read_only), case, read_answer(run),
                                   wire=events(run / "http.jsonl", strict=args.read_only), read_only=args.read_only)
        passed = (exit_code == 0 and result["status"] == "exit_0" and all(public.values())
                  and checks["pass"])
        result["sdk_checks"] = checks
    if args.sdk == "dotnet" and passed:
        result.update(qualification="awaiting_independent_sdk_review", qualified=None, first_pass=None)
    else:
        result.update(qualified=passed, first_pass=passed and args.force_skill is None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES)
    parser.add_argument("arm", choices=("none", "current", "candidate"))
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--server-repo", type=Path, required=True)
    parser.add_argument("--slot", type=int, required=True, choices=range(20))
    parser.add_argument("--sdk", choices=("python", "dotnet"), default="python")
    parser.add_argument("--build", choices=("baseline", "comparison"), default="baseline")
    parser.add_argument("--model", default="gpt-6.1-sol")
    parser.add_argument("--skills", type=Path)
    parser.add_argument("--force-skill")
    parser.add_argument("--read-only", action="store_true", help="Query a layer prepublished by the host")
    args = parser.parse_args()
    args.state = args.state.resolve()
    if args.sdk == "dotnet" and args.read_only:
        parser.error("The .NET publication grader requires an initially unpublished target")
    if args.state.is_relative_to(HERE.parents[3]) or bool(args.skills) != (args.arm != "none"):
        parser.error("Use private state outside this checkout and provide the installed arm bundle")
    if args.force_skill and (not args.skills or not (args.skills / args.force_skill / "SKILL.md").is_file()):
        parser.error("Forced diagnostic must name an installed skill")
    os.umask(0o077)
    args.state.mkdir(parents=True, exist_ok=True)
    output = args.state / ("attempt-" + uuid4().hex + ".json")
    gateway_sha256 = hashlib.sha256((HERE.parent / "seat-gateway.cjs").read_bytes()).hexdigest()
    result = dict(case=args.case, arm=args.arm, model=args.model, build=args.build, forced_skill=args.force_skill,
                  gateway_sha256=gateway_sha256,
                  status="host_setup_error", usage=None, qualified=False, first_pass=False, human_interventions=0,
                  human_approvals=0, harness_retries=0, sdk_retries=None, wall_s=None)
    if args.sdk == "python":
        result["witness_sha256"] = hashlib.sha256((HERE / "python_witness.py").read_bytes()).hexdigest()
    else:
        result.update(task="dotnet-publishing", surface="sdk-dotnet")
    if args.read_only:
        result["task"] = "python-public-readback"
    start = time.monotonic()
    try:
        if args.sdk == "python":
            verify_python_packages()
        elif product_revision("sdk-dotnet") != DOTNET_REVISION:
            raise ValueError("Unexpected .NET SDK image revision")
        measure(args, result)
    except Exception as exc:
        if "run" in result:
            result["seat_status"] = result["status"]
            result["status"] = "host_error"
        result.update(error_kind=type(exc).__name__, qualified=False, first_pass=False)
        raise
    finally:
        result["total_elapsed_s"] = round(time.monotonic() - start, 3)
        output.write_text(json.dumps(result, indent=2) + "\n")
        print(f"Attempt saved to {output}", file=sys.stderr, flush=True)
    if result["qualified"] is None:
        return 2  # Successful wire screen, SDK evidence still requires review.
    return 0 if result["qualified"] else 1


if __name__ == "__main__":
    sys.exit(main())
