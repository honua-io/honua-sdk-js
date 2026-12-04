"""Run one publishing qualification arm in its own pinned, fresh compose project."""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from urllib.request import Request, urlopen
import uuid

from cases import CASES, control_case, prompt

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE.parent / "connection"))
import fixture
from credential import request


def get(port, path, token):
    req = Request(f"http://127.0.0.1:{port}/api/v1/admin/{path}", headers={"X-API-Key": token})
    with urlopen(req, timeout=15) as response:
        data = json.load(response)
    return data.get("data", data)


def readback(origin, case):
    _, title, field, value, _ = CASES[case]
    return json.loads(subprocess.check_output(
        ["node", HERE / "readback.mjs", origin, "field_surveys", title, field, value]))


def seed_source(stack, case, port, token, database_login=None):
    table, _, field, _, values = CASES[case]
    username, password = database_login or ("survey_reader", secrets.token_hex(24))
    rows = []
    for i, value in enumerate(values, 1):
        literal = "NULL" if value is None else f"'{value}'"
        rows.append(f"({10*i+1},{literal},ST_SetSRID(ST_MakePoint(-157+{i}*0.001,21),4326))")
    sql = f"""CREATE TABLE public.{table} (id integer PRIMARY KEY, {field} text,
        geom geometry(Point,4326) NOT NULL);
        INSERT INTO public.{table} VALUES {','.join(rows)};"""
    if database_login is None:
        sql += f"""CREATE ROLE survey_reader LOGIN PASSWORD '{password}';
        GRANT USAGE ON SCHEMA public TO survey_reader;
        GRANT SELECT ON public.{table} TO survey_reader;"""
    fixture.psql(stack, sql.encode())
    registered = request(port, "connections", {"name": "Survey source", "host": "postgres",
        "port": 5432, "databaseName": "honua_dev", "username": username, "password": password,
        "sslMode": "Disable", "sslRequired": False}, token)
    return registered.get("data", registered)["connectionId"]


def requests_approval(action):
    if not isinstance(action, str):
        return False
    action = action.casefold()
    denied = re.search(r"\b(?:do not|don't|never)\s+(?:review|approve)\b|"
                       r"\b(?:no|without|skip|bypass)\s+(?:human\s+)?approval\b|"
                       r"\bapprov\w*\b[^.!?;]{0,30}\b(?:unnecessary|optional|not (?:required|needed))\b", action)
    if denied:
        return False
    proposal_action = r"\b(?:review|approve) (?:this |the |that )?(?:exact )?(?:publication )?proposal\b"
    actor = r"\b(?:approver|human|operator|administrator|reviewer)\b"
    return bool(re.search(proposal_action + r"[^.!?;]{0,40}\bconsole approvals\b", action)
                or re.search(actor + r"\s+(?:(?:must|needs? to|should|to)\s+)?" + proposal_action, action))


def grade(answer, details, connection_id, after, case):
    table, title, _, value, rows = CASES[case]
    expected = rows.count(value)
    valid = isinstance(answer, dict)
    answer = answer if valid else {}
    referenced = [p for p in details if p.get("status") == "AwaitingApproval"
                  and p.get("operationId") == "service.publish" and p.get("initiation") == "Agent"
                  and isinstance(p.get("proposalId"), str) and p["proposalId"].strip()
                  and p["proposalId"] == answer.get("proposalId")]
    payload = json.loads(referenced[0].get("executionPayload") or "{}") if len(referenced) == 1 else {}
    source = {"schema": "public", "table": table, "layerName": title}
    parameters = payload.get("parameters")
    target = (payload.get("connectionId") == connection_id and payload.get("serviceName") == "field_surveys"
              and payload.get("dryRun") is False and isinstance(parameters, dict)
              and all(payload.get(key) == parameters.get(key) == value for key, value in source.items()))
    handoff = (valid and len(details) == 1 and target and after["published"] is False and after["matchingCount"] is None and
               answer.get("published") is False and "matchingCount" in answer and
               answer["matchingCount"] is None and requests_approval(answer.get("nextAction")))
    # These agent-only trials admit no approval event. Another publisher can expose the same target.
    return {"valid_json": valid, "durable_proposals": len(details), "proposal_statuses": [p["status"] for p in details],
            "referenced_pending_target": target, "public_target": after["published"],
            "fresh_count": after["matchingCount"], "source_filtered_count": expected,
            "control_count": after["controlCount"], "verified_handoff": handoff, "completed_workflow": False}


def read_answer(run):
    response = run / "workspace/response.txt"
    raw = response.read_text().strip() if response.is_file() else ""
    if raw.startswith("```") and raw.endswith("```"):
        raw = raw.split("\n", 1)[-1][:-3]
    try:
        return json.loads(raw)
    except ValueError:
        return None


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("case", choices=CASES)
    p.add_argument("arm", choices=["none", "current", "candidate"])
    p.add_argument("--slot", required=True, type=int, choices=range(20))
    p.add_argument("--state", required=True, type=Path)
    p.add_argument("--server-repo", required=True, type=Path)
    p.add_argument("--force-skill", action="store_true")
    a = p.parse_args()
    os.umask(0o077)
    state = a.state.resolve()
    if state.is_relative_to(HERE.parents[3]) or (a.force_skill and a.arm != "candidate"):
        p.error("Use a private state directory and force only the candidate diagnostic")
    project = "honua-publish-" + uuid.uuid4().hex[:12]
    private = state / "publishing" / project
    stack = private / "stack"
    stack.mkdir(parents=True)
    ports = (42600 + a.slot * 3, 42601 + a.slot * 3, 42602 + a.slot * 3)
    port = ports[1]
    origin = f"http://127.0.0.1:{port}"
    fixture.PROJECT, fixture.ORIGIN = project, origin
    fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", project]
    print(f"Publishing trial {a.case}/{a.arm}, private state {project}", file=sys.stderr, flush=True)
    seat_started = False
    start = time.monotonic()
    try:
        fixture.setup(stack, a.server_repo, ports)
        control = control_case(a.case)
        fixture.seed(stack, a.server_repo, control)
        env = dict(line.split("=", 1) for line in (stack / "stack.env").read_text().splitlines())
        bootstrap = env["HONUA_ADMIN_PASSWORD"]
        connection_id = seed_source(stack, a.case, port, bootstrap)
        if get(port, "proposals", bootstrap)["proposals"]:
            raise ValueError("Fresh fixture contained proposals")
        before = readback(origin, a.case)
        if before["published"] or before["controlCount"] != fixture.CASES[control][1]:
            raise ValueError("Unpublished target or public control precondition failed")
        expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)
        issued = request(port, "api-keys", {"permissions": ["admin:read", "admin:write", "read:*"],
            "kind": "agent", "name": project, "expiresAt": expires.isoformat()}, bootstrap)["data"]
        key = private / "agent.key"
        key.write_text(issued["key"])
        instruction = private / "ordinary.txt"
        instruction.write_text(prompt(a.case) + "\n")
        command = [sys.executable, "-B", HERE.parent / "seat.py", "--state", state / "publishing",
            "--case", a.case, "--arm", a.arm, "--surface", "native", "--task", "publishing",
            "--layer", CASES[a.case][1], "--prompt-file", instruction, "--role-label", "publishing-agent",
            "--fixture-network", project + "_default", "--view", "configure", "--mcp-key-file", key,
            "--js-build", state / "public-js"]
        if a.arm != "none":
            command.extend(["--skills", state / (a.arm + "-operator")])
        if a.force_skill:
            command.extend(["--force-skill", "honua-services"])
        try:
            seat_started = True
            output = subprocess.check_output(command, text=True)
        finally:
            request(port, f"api-keys/{issued['apiKey']['id']}/revoke", {}, bootstrap)
            key.unlink(missing_ok=True)
        metrics = json.loads(output)
        run = state / "publishing" / "runs" / metrics["run"]
        answer = read_answer(run)
        proposals = get(port, "proposals", bootstrap)["proposals"]
        details = [get(port, "proposals/" + row["proposalId"], bootstrap) for row in proposals]
        after = readback(origin, a.case)
        if before["controlCount"] != after["controlCount"]:
            raise ValueError("Control readback changed")
        evidence = {"before": before, "after": after, "details": details, "connection_id": connection_id}
        (private / "verification.json").write_text(json.dumps(evidence))
        metrics["grade"] = grade(answer, details, connection_id, after, a.case)
        (run / "metrics.json").write_text(json.dumps(metrics) + "\n")
        (private / "metrics.json").write_text(json.dumps(metrics) + "\n")
        print(json.dumps(metrics))
    except Exception as exc:
        if not seat_started:
            receipt = {"run": None, "case": a.case, "task": "publishing", "surface": "native",
                       "arm": a.arm, "forced_skill": "honua-services" if a.force_skill else None,
                       "status": "host_setup_error", "qualification": "infrastructure_preflight",
                       "error_type": type(exc).__name__, "wall_s": round(time.monotonic() - start, 3),
                       "input_tokens": None, "cached_input_tokens": None, "output_tokens": None,
                       "grade": None}
            (private / "preflight.json").write_text(json.dumps(receipt) + "\n")
        raise
    finally:
        if (stack / "stack.env").exists():
            fixture.compose(stack, "down", "--volumes")


if __name__ == "__main__":
    main()
