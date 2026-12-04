"""Export content-free Python publishing measurements from private attempt receipts."""
import argparse
import json
from pathlib import Path


def public_attempt(record):
    measurements = {key: record.get(key) for key in (
        "case", "build", "server", "surface", "role", "arm", "forced_skill", "skill_reads",
        "gateway_sha256", "prompt_sha256", "skills_sha256", "model", "effort", "cli", "image",
        "status", "error_kind", "wall_s", "total_elapsed_s", "usage", "tool_calls", "failed_tools",
        "session_errors", "transport_reconnects", "http_calls", "sdk_retries", "harness_retries",
        "human_interventions", "human_approvals", "public_checks", "sdk_checks", "qualified", "first_pass",
    )}
    if record.get("task") == "python-public-readback":
        measurements["task"] = record["task"]
    if "witness_sha256" in record:
        measurements["witness_sha256"] = record["witness_sha256"]
    if "seat_status" in record:
        measurements["seat_status"] = record["seat_status"]
    return measurements


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", type=Path, help="Private directory dedicated to this Python publishing trial")
    args = parser.parse_args()
    paths = sorted(args.state.glob("attempt-*.json"), key=lambda p: p.stat().st_mtime_ns)
    if not paths:
        parser.error("No private attempt receipts found")
    for path in paths:
        print(json.dumps(public_attempt(json.loads(path.read_bytes())), separators=(",", ":")))


if __name__ == "__main__":
    main()
