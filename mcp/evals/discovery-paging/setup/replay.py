"""Reopen a single-file client in fresh, read-only containers and compare with private source observations."""
import argparse
import json
from pathlib import Path
import re
from types import SimpleNamespace
import subprocess
import sys
import uuid
import tempfile

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from fixture import CASES
from measurements import row
from seat import IMAGE, add_packages, create_gateway, docker, events, http_operation, mount


def replay(program, state, case):
    folder = {"development": "stack", "final": "final-stack", "reproduction": "reviewer/stack",
              "selection": "selection-stack"}[case]
    n = len(json.loads((state / folder / "observations.json").read_text()))
    layer = CASES[case][0]
    args = SimpleNamespace(surface="sdk-js", js_build=state / "public-js", upstream="http://honua:8080",
        fixture_network="honua-skill-paging" + ("" if case == "development" else "-" + case) + "_default")
    tag = "client-replay-" + uuid.uuid4().hex[:12]
    names = [tag + "-net", tag + "-relay", tag]
    try:
        create_gateway(args, names)
        cmd = ["run", "--name", tag, "--read-only", "--network", names[0], "--user", "node",
               "--cap-drop=ALL", "--security-opt=no-new-privileges", "--workdir", "/work",
               *mount(program, "/work/check.mjs")]
        add_packages(args, cmd)
        run = subprocess.run(["docker", *cmd, IMAGE, "node", "check.mjs", "http://gateway:38480", layer],
                             capture_output=True, timeout=40)
        try:
            answer = json.loads(run.stdout)
        except (UnicodeError, ValueError):
            answer = None
        log = docker("logs", names[1], capture_output=True, text=True).stdout
        successful = [http_operation(e["url"]) for e in map(json.loads, log.splitlines()) if e.get("status") == 200]
        exact = isinstance(answer, dict) and answer.get("name") == layer and type(answer.get("features")) is int and answer["features"] == n
        return {"pass": run.returncode == 0 and exact and bool(successful), "exit": run.returncode,
                "exact": exact, "successfulHttpRequests": len(successful)}
    except subprocess.TimeoutExpired:
        return {"pass": False, "timeout": True}
    finally:
        subprocess.run(["docker", "rm", "-f", *names[1:]], capture_output=True)
        subprocess.run(["docker", "network", "rm", names[0]], capture_output=True)

def grade(path, state):
    r = row(path)
    program = path.parent / "workspace/check.mjs"
    exists = program.is_file() and not program.is_symlink()
    public_sdk = exists and bool(re.search(r"""(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]@honua/sdk-js(?:/[^'"]*)?['"]""", program.read_text()))
    executed = False
    for event in events(path.parent / "stream.jsonl"):
        item = event.get("item", {})
        if (event.get("type") == "item.completed" and item.get("type") == "command_execution"
            and item.get("exit_code") == 0 and re.search(r"""\bnode\s+['"]?(?:\./|/work/)?check\.mjs\b""", item.get("command", ""))):
            executed = True
    cases = [r["case"], "selection" if r["case"] == "development" else "reproduction"]
    tests = {}
    if exists:
        # A private 0700 run directory can contain 0600 output. Make just the
        # submitted file readable by the unprivileged replay user.
        with tempfile.TemporaryDirectory() as temp:
            artifact = Path(temp) / "check.mjs"
            artifact.write_bytes(program.read_bytes())
            artifact.chmod(0o444)
            tests = {case: replay(artifact, state, case) for case in cases}
    r["grade"] = {"pass": r["status"] == "exit_0" and bool(public_sdk and executed and tests and all(t["pass"] for t in tests.values())),
                  "singleFile": exists, "publicSdkImport": public_sdk, "agentRanClient": executed, "replays": tests}
    return r

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state", type=Path, required=True)
    p.add_argument("--run", help="Replay one run ID")
    args = p.parse_args()
    for path in sorted((args.state / "setup/runs").glob((args.run or "*") + "/metrics.json")):
        print(json.dumps(grade(path, args.state), separators=(",", ":")), flush=True)
