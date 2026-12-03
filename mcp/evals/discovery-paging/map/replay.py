"""Build a submitted map and check it in two browsers with a host-only oracle."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import uuid

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import seat


def replay(args):
    work = args.run / "workspace"
    try:
        package = json.loads((work / "package.json").read_text())
    except (OSError, json.JSONDecodeError):
        return {"started": False, "failure": "missing_or_invalid_package_manifest"}
    scripts = package.get("scripts", {})
    result = {"build_declared": "build" in scripts, "started": False}
    result["scripts_for_syntax_check"] = sum(
        path.suffix in (".js", ".mjs", ".cjs") and "node_modules" not in path.parts
        for path in work.rglob("*") if path.is_file()
    )
    settings = SimpleNamespace(surface="sdk-js", js_build=args.js_build, fixture_network=args.network,
                               upstream="http://honua:8080")
    stem = "map-check-" + uuid.uuid4().hex[:12]
    names = [stem + "-" + part for part in ("net", "relay", "app")]
    attempt = time.monotonic()
    with tempfile.TemporaryDirectory(dir=args.run) as temporary:
        stage = Path(temporary) / "app"
        shutil.copytree(work, stage, symlinks=True, ignore=shutil.ignore_patterns("node_modules", ".git"))
        # Create nested mount points as the host user so the temporary copy cleans up.
        modules = stage / "node_modules/@honua"
        (modules / "app-platform").mkdir(parents=True)
        sdk = modules / "sdk-js"
        for part in ("src", "packages", "config"):
            (sdk / "dist" / part).mkdir(parents=True, exist_ok=True)
        (sdk / "package.json").touch()
        try:
            seat.create_gateway(settings, names)
            cmd = ["run", "--detach", "--name", names[2], "--network", names[0], "--read-only",
                   "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user", f"{os.getuid()}:{os.getgid()}",
                   "--workdir", "/work", "--tmpfs", "/tmp:mode=1777", "-e", "HOME=/tmp", "-e", "PORT=3000",
                   "-e", "PATH=/usr/local/bin:/usr/bin:/bin:/node_modules/.bin",
                   "--mount", f"type=bind,src={stage},dst=/work"]
            seat.add_packages(settings, cmd)
            seat.docker(*cmd, seat.IMAGE, "sh", "-c", seat.BOOT, "app", seat.FORWARDER,
                        "sh", "-ec", r"find . -name node_modules -prune -o -type f "
                        r"\( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) -print0 | xargs -0 -r -n1 node --check; "
                        "npm run build --if-present && touch /tmp/build-ok && exec npm start",
                        stdout=subprocess.DEVNULL)
            for _ in range(75):
                check = subprocess.run(["docker", "exec", names[2], "node", "-e",
                                         "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],
                                        capture_output=True, timeout=8)
                if check.returncode == 0:
                    result["started"] = True
                    break
                if subprocess.check_output(["docker", "inspect", "-f", "{{.State.Running}}", names[2]], text=True).strip() == "false":
                    break
                time.sleep(.3)
            if result["started"]:
                try:
                    browser = subprocess.run(["node", HERE / "browser.cjs", names[2], args.source, args.mode],
                                             capture_output=True, text=True, timeout=200)
                    (args.run / "map-browser.private.log").write_text(browser.stderr)
                    if browser.returncode:
                        result["failure"] = "browser_process_error"
                    else:
                        result.update(json.loads(browser.stdout))
                except subprocess.TimeoutExpired:
                    result["failure"] = "browser_timeout"
            with (args.run / "map-start.private.log").open("w") as output:
                subprocess.run(["docker", "logs", names[2]], stdout=output, stderr=subprocess.STDOUT)
            with (args.run / "map-relay.private.log").open("w") as output:
                subprocess.run(["docker", "logs", names[1]], stdout=output, stderr=subprocess.STDOUT)
        finally:
            for name in reversed(names[1:]):
                subprocess.run(["docker", "rm", "-f", name], capture_output=True)
            subprocess.run(["docker", "network", "rm", names[0]], capture_output=True)
    result["verification_s"] = round(time.monotonic() - attempt, 2)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--js-build", required=True, type=Path)
    parser.add_argument("--network", required=True)
    parser.add_argument("--mode", choices=("styled", "generic"), default="styled")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        result = replay(args)
    except (OSError, subprocess.SubprocessError) as exc:
        result = {"started": False, "failure": type(exc).__name__}
    (args.run / "map-verification.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))
    sys.exit(0 if len(result.get("views", [])) == 2 and all(v["outcome"] == "pass" for v in result["views"]) else 1)
