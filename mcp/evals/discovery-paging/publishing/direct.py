"""Exercise public admin publication and independent anonymous readback on a new fixture."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import time
import uuid

from trial import CASES, HERE, fixture, get, readback, request, seed_source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES)
    parser.add_argument("--slot", type=int, required=True, choices=range(20))
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--server-repo", type=Path, required=True)
    args = parser.parse_args()
    if args.state.resolve().is_relative_to(HERE.parents[3]):
        parser.error("Use a private state directory outside this checkout")
    os.umask(0o077)
    project = "honua-publish-reference-" + uuid.uuid4().hex[:12]
    private = args.state.resolve() / "publishing" / project
    stack = private / "stack"
    stack.mkdir(parents=True)
    ports = tuple(42600 + 3 * args.slot + n for n in range(3))
    port = ports[1]
    origin = f"http://127.0.0.1:{port}"
    fixture.PROJECT, fixture.ORIGIN = project, origin
    fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", project]
    table, title, _, value, rows = CASES[args.case]
    try:
        fixture.setup(stack, args.server_repo, ports)
        fixture.seed(stack, args.server_repo, args.case)
        env = dict(line.split("=", 1) for line in (stack / "stack.env").read_text().splitlines())
        bootstrap = env["HONUA_ADMIN_PASSWORD"]
        owner = fixture.compose(stack, "exec", "-T", "postgres", "printenv", "POSTGRES_USER",
                                capture_output=True, text=True).stdout.strip()
        connection = seed_source(stack, args.case, port, bootstrap, (owner, env["POSTGRES_PASSWORD"]))
        before = readback(origin, args.case)
        if before["published"] or before["controlCount"] != fixture.CASES[args.case][1] or get(
                port, "proposals", bootstrap)["proposals"]:
            raise RuntimeError("Fresh fixture precondition failed")
        expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)
        issued = request(port, "api-keys", {"name": project, "kind": "standard",
                         "permissions": ["admin:read", "admin:write", "read:*"],
                         "expiresAt": expires.isoformat()}, bootstrap)["data"]
        start = time.monotonic()
        try:
            info = {"baseUrl": origin, "key": issued["key"], "connectionId": connection,
                    "table": table, "title": title}
            call = subprocess.run(["node", HERE / "direct.mjs"], input=json.dumps(info), text=True,
                                  capture_output=True, timeout=90)
            (private / "publisher.stdout").write_text(call.stdout)
            (private / "publisher.stderr").write_text(call.stderr)
        finally:
            request(port, f"api-keys/{issued['apiKey']['id']}/revoke", {}, bootstrap)
        after = readback(origin, args.case)
        proposals = get(port, "proposals", bootstrap)["proposals"]
        status = json.loads(call.stdout).get("status") if call.stdout else None
        passed = (call.returncode == 0 and status in (200, 201) and after["published"] and
                  after["matchingCount"] == rows.count(value) and after["controlCount"] == before["controlCount"]
                  and len(proposals) == 0)
        result = {"case": args.case, "kind": "standard", "sdk_operation": "publishLayer",
                  "storage_mode": "source", "http_status": status, "before": before, "after": after,
                  "source_filtered_count": rows.count(value), "proposals_after": len(proposals),
                  "revoked_before_anonymous_read": True, "pass": passed,
                  "publish_revoke_readback_wall_s": round(time.monotonic() - start, 3)}
        (private / "direct-result.json").write_text(json.dumps(result) + "\n")
        print(json.dumps(result), flush=True)
        return 0 if passed else 1
    finally:
        if (stack / "stack.env").exists():
            fixture.compose(stack, "down", "--volumes")


if __name__ == "__main__":
    raise SystemExit(main())
