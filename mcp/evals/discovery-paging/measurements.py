"""Export content-free seat observations to JSON Lines. Never read a model transcript."""
import argparse
import json
from pathlib import Path


def row(path):
    data = json.loads(path.read_text())
    usage = data.get("usage") or {}
    grade = data.get("grade") or {}
    keys = ("run", "case", "surface", "task", "arm", "forced_skill", "model", "effort", "role",
            "view", "cli", "image", "product_revision", "prompt_sha256", "skills_sha256", "source_sha256",
            "status", "wall_s", "tool_calls", "failed_tools", "session_errors",
            "transport_reconnects", "skill_read_events", "http_calls", "http_operations",
            "human_interventions")
    record = {key: data.get(key) for key in keys}
    record.update({key: usage.get(key) for key in ("input_tokens", "cached_input_tokens", "output_tokens")})
    record["grade"] = {key: grade.get(key) for key in (
        "pass", "expected", "received", "duplicates", "missing", "extra", "valid_ids", "reported_count_consistent"
    )} if grade else None
    # A recoverable error may result in a changed query or another action. Failure counts
    # and transport reconnects are observable. Intent behind subsequent calls isn't.
    if data.get("run") in {"1b2d23dd97e54e1298934620e5836646", "5747529c261043dcb3e1f712495f3449",
                            "66d3792212cf4f589e8a15b2ba5f312d"}:
        record["qualification"] = "invalid_fixture"
    elif data.get("forced_skill"):
        record["qualification"] = "diagnostic"
    elif data.get("status") != "exit_0":
        record["qualification"] = "incomplete_run"
    elif data.get("task") == "map":
        record["qualification"] = "routing_only_until_browser_verified"
    else:
        record["qualification"] = data.get("case")
    record["model_action_retries"] = data.get("model_action_retries")
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path, help="Private run directory")
    args = parser.parse_args()
    for path in sorted(args.runs.glob("*/metrics.json")):
        print(json.dumps(row(path), separators=(",", ":")))
