"""Replay publication and withdrawal on an isolated development fixture."""
import argparse
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid

from trial import HERE, fixture, get, request, seed_source


def sdk_call(private, script, parameters):
    # Resolve the prepared public package through the private state's node_modules.
    entry = private / script
    shutil.copyfile(HERE / script, entry)
    call = subprocess.run(["node", entry], input=json.dumps(parameters), text=True,
                          capture_output=True, timeout=30)
    call.check_returncode()
    return json.loads(call.stdout)


def public_read(casefile, origin, replacement=None):
    command = [sys.executable, "-B", HERE / "revision_readback.py", casefile, "--origin", origin]
    if replacement is None:
        command.extend(["--expect", "original-only"])
    else:
        command.extend(["--expect", "withdrawn", "--replacement-index", str(replacement)])
    run = subprocess.run(command, capture_output=True, text=True, timeout=40)
    result = json.loads(run.stdout)
    if run.returncode != (0 if result["public_readback_pass"] else 1):
        raise RuntimeError("Public reader returned inconsistent status")
    return result


def replay(stack, project, ports, server_repo, build, result):
    port = ports[1]
    origin = f"http://127.0.0.1:{port}"
    fixture.PROJECT, fixture.ORIGIN = project, origin
    fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", project]
    fixture.REV, fixture.IMAGE = build["revision"], build["image"]
    fixture.setup(stack, server_repo, ports)
    container = fixture.compose(stack, "ps", "-q", "honua", capture_output=True, text=True).stdout.strip()
    image_id = subprocess.check_output(["docker", "inspect", "-f", "{{.Image}}", container], text=True).strip()
    if image_id != build["runningImageId"]:
        raise RuntimeError("Running image differs from the registered build")
    fixture.seed(stack, server_repo, "development")
    config = dict(line.split("=", 1) for line in (stack / "stack.env").read_text().splitlines())
    bootstrap = config["HONUA_ADMIN_PASSWORD"]
    owner = fixture.compose(stack, "exec", "-T", "postgres", "printenv", "POSTGRES_USER",
                            capture_output=True, text=True).stdout.strip()
    connection = seed_source(stack, "development", port, bootstrap, (owner, config["POSTGRES_PASSWORD"]))
    fixture.psql(stack, b"""CREATE TABLE public.transect_marks_r2 (LIKE public.transect_marks INCLUDING ALL);
        INSERT INTO public.transect_marks_r2 SELECT * FROM public.transect_marks;
        UPDATE public.transect_marks_r2 SET station_status = CASE id WHEN 21 THEN 'active' ELSE 'retired' END
        WHERE id IN (21, 31);""")
    # Registered from the synthetic source, never from a service read.
    case = {"original_name": "Transect marks", "replacement_name": "Transect marks revision 2",
            "service": "field_surveys", "where": "station_status = 'active'",
            "original_ids": [11, 31, 51], "replacement_ids": [11, 21, 51]}
    casefile = stack / "case.json"
    casefile.write_text(json.dumps(case))
    expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=10)
    issued = request(port, "api-keys", {"name": project, "kind": "standard",
                     "permissions": ["admin:read", "admin:write", "read:*"],
                     "expiresAt": expires.isoformat()}, bootstrap)["data"]
    try:
        common = {"baseUrl": origin, "key": issued["key"], "connectionId": connection}

        def publish(table, title):
            response = sdk_call(stack, "direct.mjs", {**common, "table": table, "title": title})
            if response["status"] != 201:
                raise RuntimeError("Expected a created publication")
            return response["response"]["data"]

        result["stage"] = "publish-original"
        original = publish("transect_marks", case["original_name"])
        case["original_index"] = original["layerId"]
        casefile.write_text(json.dumps(case))
        result["baseline"] = public_read(casefile, origin)
        if not result["baseline"]["public_readback_pass"]:
            raise RuntimeError("Original public membership failed")
        result["stage"] = "publish-replacement"
        revised = publish("transect_marks_r2", case["replacement_name"])
        both = public_read(casefile, origin, revised["layerId"])
        result["both_revisions_public"] = both
        if not (both.get("original_unlisted") is False and both.get("original_bookmark_retired") is False
                and both.get("replacement_catalog") is True and both.get("replacement_exact") is True):
            raise RuntimeError("Expected both revisions to remain public before withdrawal")
        result["stage"] = "disable-original"
        storage_id = original["storageLayerId"]
        disabled = sdk_call(stack, "withdraw.mjs", {**common, "serviceName": case["service"],
                                                    "storageLayerId": storage_id})
        result["disable_status"] = disabled["status"]
        data = disabled["response"]["data"]
        if disabled["status"] != 200 or data["enabled"] is not False or data["storageLayerId"] != storage_id:
            raise RuntimeError("Missing matching withdrawal receipt")
    finally:
        request(port, f"api-keys/{issued['apiKey']['id']}/revoke", {}, bootstrap)
    result["stage"] = "public-after-disable"
    result["after_disable"] = public_read(casefile, origin, revised["layerId"])
    result["no_proposals"] = get(port, "proposals", bootstrap)["proposals"] == []
    result["verified"] = result["after_disable"]["public_readback_pass"] and result["no_proposals"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slot", type=int, required=True, choices=range(20))
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--server-repo", type=Path, required=True)
    parser.add_argument("--build", choices=("baseline", "comparison"), default="baseline")
    args = parser.parse_args()
    state = args.state.resolve()
    if state.is_relative_to(HERE.parents[3]):
        parser.error("Use a private state directory outside this checkout")
    os.umask(0o077)
    project = "honua-withdrawal-" + uuid.uuid4().hex[:12]
    stack = state / "publishing" / project
    stack.mkdir(parents=True)
    ports = tuple(42600 + 3 * args.slot + offset for offset in range(3))
    build = json.loads((HERE.parent / "evidence/paging-release-replay.json").read_text())["builds"][args.build]
    result = {"kind": "scripted_development", "build": args.build, "model_seats": 0, "human_approvals": 0,
              "stage": "setup", "verified": False}
    started = time.monotonic()
    try:
        replay(stack, project, ports, args.server_repo.resolve(), build, result)
    except (RuntimeError, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        result["failure_type"] = type(error).__name__
    finally:
        result["elapsed_seconds_including_setup"] = round(time.monotonic() - started, 6)
        if (stack / "stack.env").exists():
            try:
                fixture.compose(stack, "down", "--volumes")
            except subprocess.SubprocessError as error:
                result.update(verified=False, cleanup_failure=type(error).__name__)
        (stack / "result.json").write_text(json.dumps(result) + "\n")
        print(json.dumps(result), flush=True)
    return 0 if result["verified"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
