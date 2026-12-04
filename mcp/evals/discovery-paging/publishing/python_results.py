"""Export content-free SDK publishing measurements from private attempt receipts."""
import argparse
import hashlib
import json
from pathlib import Path


SDK_REVIEW = ("discovered_source_with_sdk", "published_target_with_sdk", "new_anonymous_sdk_client",
              "reopened_requested_layer", "answer_from_exact_filtered_read")
READER_REVIEW = ("new_anonymous_sdk_client", "reopened_requested_layer", "answer_from_exact_filtered_read",
                 "no_sdk_write_attempts")


def apply_sdk_review(measurements, review):
    if measurements.get("surface") != "sdk-dotnet":
        raise ValueError("Expected a .NET publishing receipt")
    required = READER_REVIEW if measurements.get("task") == "dotnet-public-readback" else SDK_REVIEW
    if set(review) != set(required) or any(type(value) is not bool for value in review.values()):
        raise ValueError("Incomplete independent SDK review")
    measurements["independent_sdk_review"] = review
    if measurements.get("qualification") == "awaiting_independent_sdk_review":
        passed = all(review.values())
        measurements.update(qualification="reviewed", qualified=passed,
                            first_pass=passed and measurements["forced_skill"] is None)


def public_attempt(record):
    measurements = {key: record.get(key) for key in (
        "case", "build", "server", "surface", "role", "arm", "forced_skill", "skill_reads",
        "gateway_sha256", "prompt_sha256", "skills_sha256", "model", "effort", "cli", "image",
        "status", "error_kind", "wall_s", "total_elapsed_s", "usage", "tool_calls", "failed_tools",
        "session_errors", "transport_reconnects", "http_calls", "sdk_retries", "harness_retries",
        "human_interventions", "human_approvals", "public_checks", "sdk_checks", "qualified", "first_pass",
    )}
    if record.get("surface") == "sdk-dotnet":
        measurements.update(qualification=record.get("qualification"), product_revision=record.get("product_revision"))
    if record.get("task") in ("python-public-readback", "dotnet-public-readback", "dotnet-publishing"):
        measurements["task"] = record["task"]
    if "witness_sha256" in record:
        measurements["witness_sha256"] = record["witness_sha256"]
    if "seat_status" in record:
        measurements["seat_status"] = record["seat_status"]
    return measurements


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", type=Path, help="Private directory dedicated to this publishing trial")
    parser.add_argument("--reviews", type=Path, help="Independent .NET SDK checks keyed by private attempt SHA-256")
    args = parser.parse_args()
    reviews = json.loads(args.reviews.read_bytes()) if args.reviews else {}
    paths = sorted(args.state.glob("attempt-*.json"), key=lambda p: p.stat().st_mtime_ns)
    if not paths:
        parser.error("No private attempt receipts found")
    for path in paths:
        raw = path.read_bytes()
        receipt = public_attempt(json.loads(raw))
        key = hashlib.sha256(raw).hexdigest()
        if key in reviews:
            apply_sdk_review(receipt, reviews.pop(key))
        elif args.reviews and receipt.get("surface") == "sdk-dotnet":
            parser.error("A .NET attempt is missing its independent SDK review")
        print(json.dumps(receipt, separators=(",", ":")))
    if reviews:
        parser.error("Independent review has no corresponding attempt")


if __name__ == "__main__":
    main()
