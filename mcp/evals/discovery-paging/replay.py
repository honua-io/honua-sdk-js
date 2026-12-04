"""Replay a qualified workflow locally and emit content-free reference measurements."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

import fixture
from grade import challenge, expected_ids, grade


HERE = Path(__file__).resolve().parent
SDK = HERE.parents[2]
MCP_REF = Path("mcp/evals/discovery-paging/mcp-reference.mjs")
JS_REF = Path("examples/discover-filtered-ids.mjs")
OWNERS = {"native": "honua-server", "standalone-rest": "honua-sdk-js",
          "standalone-grpc-web": "honua-sdk-js", "proxy": "honua-sdk-js",
          "javascript": "honua-sdk-js", "python": "honua-sdk-python", "dotnet": "honua-sdk-dotnet"}
CONTROLS = {"full": True, "drop_last_page": False, "same_length_duplicate": False, "count_only": False}


def read_json(path):
    return json.loads(path.read_bytes())


def build_digest(root, files):
    digest = hashlib.sha256()
    for path in sorted(files):
        digest.update(str(path.relative_to(root)).encode() + bytes([0]))
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def clients(args):
    js = args.js_root
    for name in (MCP_REF, JS_REF, MCP_REF.with_name("catalog.mjs")):
        if (js / name).read_bytes() != (SDK / name).read_bytes():
            raise ValueError("alternate JS checkout must use identical reference programs")
    packages = {}
    for name, root in (("javascript", js), ("mcp", js / "mcp")):
        compiled = list((root / "dist").rglob("*.js"))
        if not compiled:
            raise ValueError("build both the JS SDK and MCP package before replay")
        manifest = root / "package.json"
        packages[name] = {"version": read_json(manifest)["version"],
                          "sha256": build_digest(root, [manifest, *compiled])}
    assemblies = [*args.dotnet.parent.glob("Honua.*.dll"), args.dotnet.with_suffix(".dll")]
    packages["dotnet"] = {"sha256": build_digest(args.dotnet.parent, assemblies)}
    script = """from pathlib import Path
import hashlib, json, honua_sdk
from importlib.metadata import version
root = Path(honua_sdk.__file__).parent
h = hashlib.sha256()
for p in sorted(root.rglob('*.py')):
    h.update(str(p.relative_to(root)).encode() + bytes([0]) + hashlib.sha256(p.read_bytes()).digest())
print(json.dumps({'version': version('honua-sdk'), 'sha256': h.hexdigest()}))
"""
    packages["python"] = json.loads(subprocess.check_output([args.python, "-c", script]))
    return packages


def fixture_command(args, stack, action):
    return [sys.executable, HERE / "fixture.py", action, "--state", stack,
            "--server-repo", args.server_repo, "--slot", args.slot, "--case", args.case,
            "--server-image", args.server_image, "--server-revision", args.server_revision]


def prepare(args, run):
    stack = args.state / "stack"
    project = "honua-skill-paging" + ("" if args.slot == "development" else "-" + args.slot)
    for action in ("up", "seed", "check"):
        with (run / (action + ".log")).open("wb") as log:
            subprocess.run(fixture_command(args, stack, action), stdout=log, stderr=log, check=True)
        if action == "up":
            container = subprocess.check_output(
                ["docker", "ps", "-q", "--filter", "label=com.docker.compose.project=" + project,
                 "--filter", "label=com.docker.compose.service=honua"], text=True).strip()
            actual = subprocess.check_output(["docker", "inspect", "-f", "{{.Image}}", container], text=True).strip()
            pinned, = json.loads(subprocess.check_output(["docker", "image", "inspect", args.server_image]))
            if actual != pinned["Id"]:
                raise ValueError("running server image differs from requested release")
            revision = (pinned["Config"].get("Labels") or {}).get("org.opencontainers.image.revision")
            if revision and revision != args.server_revision:
                raise ValueError("running image source label differs from requested source revision")
    return actual


def command(args, surface, url, output):
    title = fixture.CASES[args.case][0]
    if surface == "javascript":
        return ["node", args.js_root / JS_REF, url, title, "inspection_note"]
    if surface == "dotnet":
        return [args.dotnet, url, title, "inspection note", "100"]
    common = ["--layer", title, "--output", output, "--page-size", "100"]
    if surface == "python":
        return [args.python, HERE / "python-reference.py", "--url", url, *common]
    return ["node", args.js_root / MCP_REF, "--mode", surface.split("-")[0], *common]


def reference(args, surface, context):
    run, url, key, expected = context
    role = "admin-key" if surface in ("native", "proxy") else "anonymous"
    env = {k: v for k, v in os.environ.items() if not k.startswith("HONUA_")}
    env["HONUA_BASE_URL"] = url
    env["HONUA_TRANSPORT"] = "grpc-web" if surface == "standalone-grpc-web" else "rest"
    if role == "admin-key":
        env["HONUA_API_KEY"] = key
    out = run / (surface + ".json")
    stdout_path = out if surface in ("dotnet", "javascript") else out.with_suffix(".stdout")
    result = {"surface": surface, "role": role, "owner": OWNERS[surface], "passed": False}
    started = time.monotonic()
    try:
        with stdout_path.open("wb") as stdout, out.with_suffix(".stderr").open("wb") as stderr:
            process = subprocess.run(command(args, surface, url, out), env=env, stdout=stdout,
                                     stderr=stderr, timeout=180)
        result["exitCode"] = process.returncode
        answer = read_json(out)
        verdict = grade(expected, answer)
        result.update(verifier=verdict, passed=process.returncode == 0 and verdict["pass"])
        if "pages" in answer:
            result["pageSizes"] = [p["rows"] for p in answer["pages"]]
        if surface == "dotnet":
            result.update(pageSizes=answer["pageSizes"], sdkVersion=answer["sdk"], httpCalls=answer["calls"])
        if surface == "python":
            result["httpCalls"] = sum(answer["httpStatuses"].values())
        if surface in ("native", "standalone-rest", "standalone-grpc-web", "proxy"):
            result["mcpCalls"] = len(answer["calls"])
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        result.update(errorType=type(exc).__name__, passed=False)
    result["elapsedSeconds"] = round(time.monotonic() - started, 3)
    return result


def paging(args, run):
    packages = clients(args)
    image = prepare(args, run)
    stack = args.state / "stack"
    source = (stack / "observations.json").read_bytes()
    expected = expected_ids(json.loads(source))
    url = "http://127.0.0.1:" + str(38480 + list(fixture.CASES).index(args.slot) * 100)
    key = dict(line.split("=", 1) for line in (stack / "stack.env").read_text().splitlines())["HONUA_ADMIN_PASSWORD"]
    controls = {name: verdict["pass"] for name, verdict in challenge(expected, 100).items()}
    results = [reference(args, surface, (run, url, key, expected)) for surface in OWNERS]
    return {"schemaVersion": 1, "workflow": "discovery-paging", "kind": "reference-replay",
            "passed": controls == CONTROLS and all(row["passed"] for row in results), "case": args.case,
            "sourceSha256": hashlib.sha256(source).hexdigest(), "revision": args.server_revision,
            "serverImage": args.server_image, "runningImageId": image, "clients": packages,
            "controls": controls, "results": results}


def comparable_rows(report):
    if (report.get("schemaVersion"), report.get("kind"), report.get("workflow")) != (
            1, "reference-replay", "discovery-paging"):
        raise ValueError("expected a completed paging reference report")
    if report.get("controls") != CONTROLS:
        raise ValueError("verifier controls did not give their registered outcomes")
    rows = {row["surface"]: row for row in report["results"]}
    if set(rows) != set(OWNERS) or len(rows) != len(report["results"]):
        raise ValueError("missing, unknown or repeated surface")
    for surface, row in rows.items():
        if row["owner"] != OWNERS[surface] or type(row["passed"]) is not bool:
            raise ValueError("invalid outcome or owning repository")
        if row["passed"]:
            verdict = row.get("verifier", {})
            if (row.get("exitCode") != 0 or verdict.get("pass") is not True
                    or verdict.get("valid_ids") is not True or verdict.get("reported_count_consistent") is not True
                    or type(verdict.get("expected")) is not int or verdict["expected"] <= 0
                    or verdict.get("received") != verdict["expected"]
                    or any(verdict.get(field) != 0 for field in ("missing", "extra", "duplicates"))):
                raise ValueError("positive outcome lacks a verified exact ID set")
    if report.get("passed") is not all(row["passed"] for row in rows.values()):
        raise ValueError("overall outcome disagrees with surface results")
    return rows


def compare(baseline, comparison):
    before, after = map(comparable_rows, (baseline, comparison))
    for field in ("case", "sourceSha256", "clients"):
        if baseline[field] != comparison[field]:
            raise ValueError("cannot compare different " + field)
    if (baseline["revision"] == comparison["revision"] or
            baseline["runningImageId"] == comparison["runningImageId"]):
        raise ValueError("release comparison requires two distinct builds")
    labels = {(True, True): "retained", (False, False): "gap",
              (False, True): "newly passing", (True, False): "regression"}
    rows = []
    for surface, old in before.items():
        new = after[surface]
        if old["role"] != new["role"]:
            raise ValueError("cannot compare different roles for " + surface)
        rows.append({"surface": surface, "role": new["role"], "owner": new["owner"],
                     "outcome": labels[old["passed"], new["passed"]]})
    return {"schemaVersion": 1, "workflow": baseline["workflow"], "kind": "release-comparison",
            "baseline": baseline["revision"], "comparison": comparison["revision"],
            "sourceSha256": baseline["sourceSha256"], "results": rows}


def main():
    if sys.argv[1:2] == ["published-footprint"]:
        return subprocess.call([sys.executable, "-B", HERE / "geoprocessing/ogc/handoff/published.py", *sys.argv[2:]])
    if sys.argv[1:2] == ["lost-ack"]:
        return subprocess.call([sys.executable, "-B", HERE / "geoprocessing/ogc/handoff/lost_ack.py", *sys.argv[2:]])
    if sys.argv[1:2] == ["handoff"]:
        return subprocess.call([sys.executable, "-B", HERE / "geoprocessing/ogc/handoff/check.py", *sys.argv[2:]])
    if sys.argv[1:2] == ["projected-buffer"]:
        return subprocess.call([sys.executable, HERE / "geoprocessing/ogc/independent_grade.py", *sys.argv[2:]])
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="workflow", required=True)
    sub = subs.add_parser("paging", help="Provision a disposable deployment and run all paging references")
    subs.add_parser("handoff", help="Recover a JavaScript job with Python and challenge its result with a live older job")
    subs.add_parser("published-footprint", help="Verify a protected polygon on a separate receiving deployment")
    subs.add_parser("lost-ack", help="Retry an accepted JavaScript job after losing its acknowledgement")
    diff = subs.add_parser("compare", help="Compare two matched, completed paging reports")
    diff.add_argument("baseline", type=Path)
    diff.add_argument("comparison", type=Path)
    subs.add_parser("projected-buffer", help="Verify a completed SDK buffer job and read its polygon independently")
    for arg in ("state", "server-repo", "python", "dotnet"):
        sub.add_argument("--" + arg, required=True, type=Path)
    sub.add_argument("--server-image", default=fixture.IMAGE)
    sub.add_argument("--server-revision", default=fixture.REV)
    sub.add_argument("--js-root", default=SDK, type=Path)
    sub.add_argument("--slot", choices=fixture.CASES, default="development")
    sub.add_argument("--case", choices=fixture.CASES, default="final")
    args = parser.parse_args()
    if args.workflow == "compare":
        try:
            delta = compare(read_json(args.baseline), read_json(args.comparison))
        except (OSError, ValueError, TypeError, KeyError) as exc:
            parser.error(str(exc))
        print(json.dumps(delta, indent=2))
        return int(any(row["outcome"] == "regression" for row in delta["results"]))
    os.umask(0o077)
    args.state = args.state.resolve()
    if args.state.is_relative_to(SDK):
        parser.error("keep replay state outside the source checkout")
    args.state.mkdir(mode=0o700, parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(dir=args.state, prefix="replay-"))
    try:
        report = paging(args, run)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        report = {"workflow": "discovery-paging", "kind": "reference-replay", "passed": False,
                  "stage": "preparation", "errorType": type(exc).__name__}
        (run / "failure.log").write_text(str(exc))
    output = json.dumps(report, indent=2) + "\n"
    (run / "summary.json").write_text(output)
    print(output, end="")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
