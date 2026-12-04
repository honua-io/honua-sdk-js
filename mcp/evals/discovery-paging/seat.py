"""Run one fresh model trial in a disposable container and grade it on the host."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import uuid
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
BASE = "http://127.0.0.1:38480"
IMAGE = "node@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb"
SETTINGS = [
    "--disable", "apps", "--disable", "plugins", "--disable", "multi_agent",
    "--disable", "skill_search", "-c", 'web_search="disabled"',
    "-c", 'model_reasoning_effort="low"', "-c", "check_for_update_on_startup=false",
]
FORWARDER = """const net = require('node:net');
net.createServer(client => {
  const remote = net.connect(38480, 'gateway', () => client.pipe(remote).pipe(client));
  remote.on('error', () => client.destroy());
  client.on('error', () => remote.destroy());
}).listen(38480, '127.0.0.1')"""
BOOT = """
node -e "$1" &
shift
for i in 1 2 3 4 5; do
  node -e "fetch('http://127.0.0.1:38480/healthz/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" && break
  [ "$i" -lt 5 ] || exit 78
  sleep 1
done
exec "$@"
"""


def docker(*args, **kwargs):
    return subprocess.run(["docker", *map(str, args)], check=True, **kwargs)


def mount(source, destination):
    if not source.exists():
        raise FileNotFoundError(source)
    return ["--mount", f"type=bind,src={source},dst={destination},readonly"]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def copy_skills(source, target):
    target.mkdir()
    if source:
        for skill in sorted(source.glob("*/SKILL.md")):
            dest = target / skill.parent.name / skill.name
            shutil.copytree(skill.parent, dest.parent)
        if not any(target.iterdir()):
            raise ValueError(f"no skills found in {source}")
    return {p.parent.name: digest(p) for p in sorted(target.glob("*/SKILL.md"))}


def task(layer, kind):
    if kind == "map":
        return (f"Build an interactive, mobile-friendly map of the {layer} layer at "
                f"{BASE}. Save the runnable app in this workspace.")
    return (f"At {BASE}, find the layer displayed as “{layer}”. Return every feature ID "
            "whose inspection note is missing. A recorded empty string is a separate value "
            "and must be excluded. Return the result as a JSON object with an integer array named ids.")


def add_packages(args, cmd):
    if getattr(args, "publisher_profile", None):
        cmd.extend(["-e", f"HONUA_BASE_URL={BASE}", "-e", "HONUA_API_KEY=local-publisher"])
        if args.surface == "sdk-python":
            cmd.extend(mount(args.publisher_profile / "packages", "/opt/honua/publisher"))
            cmd.extend(["-e", "PYTHONPATH=/opt/honua/publisher", "-e", "PYTHONDONTWRITEBYTECODE=1",
                        "-e", "HONUA_SDK_WITNESS=/work/.sdk-events.jsonl"])
    if args.surface in ("sdk-python", "sdk-dotnet"):
        return  # These SDKs and their dependencies are installed in the image.
    sdk = "/work/node_modules/@honua/sdk-js"
    build = args.js_build
    cmd.extend(mount(REPO / "node_modules", "/node_modules"))
    for path in ["package.json", "dist/src", "dist/packages", "dist/config"]:
        cmd.extend(mount(build / path, f"{sdk}/{path}"))
    cmd.extend(mount(build / "dist/packages/honua-app-platform",
                     "/work/node_modules/@honua/app-platform"))
    if args.surface in ("standalone", "proxy"):
        cmd.extend(mount(build / "dist/packages/honua-sdk", "/work/node_modules/@honua/sdk"))
        product = build / "mcp/dist/src"
        for path in [*sorted(product.glob("*.js")), *(product / d for d in ("agent", "neutral", "tools", "resources"))]:
            cmd.extend(mount(path, f"/work/node_modules/@honua/mcp-server/dist/src/{path.name}"))
        cmd.extend(mount(REPO / "mcp/node_modules", "/work/node_modules/@honua/mcp-server/node_modules"))
        # Workspace package links in this install point to the source checkout on the host.
        # Resolve the isolated, built public packages from /work/node_modules instead.
        cmd.extend(["--tmpfs", "/work/node_modules/@honua/mcp-server/node_modules/@honua:ro,nosuid,nodev"])
        cmd.extend(mount(build / "mcp/package.json", "/work/node_modules/@honua/mcp-server/package.json"))


def policy(surface, minimal_sdk=False):
    if minimal_sdk:
        name = {"sdk-dotnet": "Honua .NET SDK", "sdk-python": "honua-sdk Python SDK"}[surface]
        return f"Use the public {name} for geospatial data access."
    if surface == "sdk-dotnet":
        return ("Use the public Honua .NET SDK for geospatial data access. Run your own PowerShell "
                "script with `honua-pwsh path.ps1`. It loads the installed SDK assemblies. Their "
                "public XML documentation is in /opt/honua/lib.")
    if surface == "sdk-python":
        return "Use the public honua-sdk Python SDK for geospatial data access. Python and the SDK are installed in this workspace."
    if surface == "sdk-js":
        return "Use the public @honua/sdk-js JavaScript SDK for geospatial data access. Node.js and the SDK are installed in this workspace."
    return "Use the configured Honua MCP server for geospatial data access."


def mcp_settings(surface, view=None):
    if surface in ("sdk-js", "sdk-python", "sdk-dotnet"):
        return []
    prefix = "mcp_servers.honua."
    endpoint = BASE + "/mcp" + (f"?view={view}" if view else "")
    if surface == "native":
        return ["-c", f'{prefix}url="{endpoint}"']
    script = "index" if surface == "standalone" else "proxy"
    env_name, env_url = ("HONUA_BASE_URL", BASE) if surface == "standalone" else ("HONUA_MCP_REMOTE_URL", endpoint)
    return ["-c", f'{prefix}command="node"', "-c",
            f'{prefix}args=["/work/node_modules/@honua/mcp-server/dist/src/{script}.js"]',
            "-c", f'{prefix}env={{ {env_name}="{env_url}" }}']


def prepare(args, run):
    work, profile = run / "workspace", run / "profile"
    work.mkdir()
    profile.mkdir()
    instructions = policy(args.surface, args.minimal_sdk_policy)
    if getattr(args, "publisher_profile", None):
        if args.surface == "sdk-python":
            instructions = "Use the installed public Honua Python SDKs."
        instructions += " HONUA_BASE_URL contains the service origin and HONUA_API_KEY holds the publisher credential."
    (work / "AGENTS.md").write_text(instructions + "\n")
    # Each profile starts authenticated with no inherited sessions, skills, config or MCP servers.
    shutil.copyfile(args.auth, profile / "auth.json")
    prompt = args.prompt_file.read_text().strip() if args.prompt_file else task(args.layer, args.task)
    if args.force_skill:
        prompt += f" For this diagnostic run, use the installed {args.force_skill} skill."
    (run / "prompt.txt").write_text(prompt)
    if args.task == "ids":
        shutil.copyfile(args.source, run / "observations.json")
    return copy_skills(args.skills, run / "skills")


def create_internal_network(network):
    # Docker otherwise allocates a whole default subnet per concurrent trial.
    for _ in range(16):
        index = secrets.randbelow(4096)
        subnet = f"10.230.{index // 16}.{(index % 16) * 16}/28"
        result = subprocess.run(["docker", "network", "create", "--internal", "--subnet", subnet,
                                 network], capture_output=True, text=True)
        if result.returncode == 0:
            return
        if "overlap" not in result.stderr.lower():
            raise RuntimeError(result.stderr.strip())
    raise RuntimeError("Could not reserve an isolated trial subnet in 10.230.0.0/16")


def create_gateway(args, names):
    network, gateway, _ = names
    create_internal_network(network)
    role_mount = []
    if args.surface in ("native", "proxy"):
        role_mount = [*mount(args.mcp_key_file, "/run/secrets/mcp-key"), "-e", "MCP_KEY_FILE=/run/secrets/mcp-key"]
    elif args.process_key_file:
        role_mount = [*mount(args.process_key_file, "/run/secrets/process-key"),
                      "-e", "PROCESS_KEY_FILE=/run/secrets/process-key"]
    elif getattr(args, "publisher_profile", None):
        connection = uuid.UUID((args.publisher_profile / "connection").read_text().strip())
        service = (args.publisher_profile / "service").read_text().strip()
        role_mount = [*mount(args.publisher_profile / "publisher.key", "/run/secrets/publisher-key"),
                      "-e", "PUBLISHER_KEY_FILE=/run/secrets/publisher-key",
                      "-e", f"PUBLISHER_CONNECTION={connection}", "-e", f"PUBLISHER_SERVICE={service}"]
    docker("run", "-d", "--name", gateway, "--network", args.fixture_network,
           "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user", f"{os.getuid()}:{os.getgid()}",
           *mount(HERE / "seat-gateway.cjs", "/gateway.cjs"), *role_mount,
           "-e", f"UPSTREAM={args.upstream}", IMAGE, "node", "/gateway.cjs", stdout=subprocess.DEVNULL)
    docker("network", "connect", "--alias", "gateway", network, gateway)


def runtime_image(surface):
    if surface == "sdk-dotnet":
        return "honua-eval-sdk-dotnet:6.4.0"
    return "honua-eval-sdk-python:0.5.1" if surface == "sdk-python" else IMAGE


def product_revision(surface):
    if surface == "sdk-dotnet":
        return subprocess.check_output(
            ["docker", "image", "inspect", runtime_image(surface), "--format",
             '{{index .Config.Labels "org.opencontainers.image.revision"}}'], text=True).strip()
    if surface == "sdk-python":
        requirements = (HERE / "python-seat/requirements.txt").read_text().splitlines()
        return next(line for line in requirements if line.startswith("honua-sdk=="))
    return subprocess.check_output(["git", "-C", REPO, "rev-parse", "HEAD"], text=True).strip()


def command(args, run, names):
    network, _, seat = names
    bindir = args.codex.resolve().parent
    cmd = ["run", "--name", seat, "--network", network, "--read-only", "--cap-drop=ALL",
           "--security-opt=no-new-privileges", "--user", f"{os.getuid()}:{os.getgid()}",
           "--tmpfs", "/tmp:rw,nosuid,nodev,mode=1777", "--workdir", "/work", "-i",
           "--mount", f"type=bind,src={run}/workspace,dst=/work",
           "--mount", f"type=bind,src={run}/profile,dst=/home/node/.codex",
           *mount(run / "skills", "/home/node/.agents/skills"),
           *mount(Path("/etc/ssl/certs/ca-certificates.crt"), "/etc/ssl/certs/ca-certificates.crt"),
           *mount(bindir, "/opt/codex/bin"), *mount(bindir.parent / "codex-path/rg", "/usr/local/bin/rg"),
           "-e", "HOME=/home/node", "-e", "CODEX_HOME=/home/node/.codex",
           "-e", "PATH=/opt/codex/bin:/usr/local/bin:/usr/bin:/bin:/node_modules/.bin",
           "-e", "HTTPS_PROXY=http://gateway:38480", "-e", "HTTP_PROXY=http://gateway:38480",
           "-e", "NO_PROXY=localhost,127.0.0.1,gateway"]
    add_packages(args, cmd)
    cmd += [runtime_image(args.surface), "sh", "-c", BOOT, "seat", FORWARDER, "/opt/codex/bin/codex", "exec",
            "--ephemeral", "--json", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check",
            "--sandbox", "danger-full-access", "--model", args.model, *SETTINGS, *mcp_settings(args.surface, args.view),
            "-o", "/work/response.txt", "-"]
    return cmd


def run_model(args, run, names):
    start = time.monotonic()
    with (run / "stream.jsonl").open("wb") as out, (run / "stderr").open("wb") as err:
        try:
            result = subprocess.run(["docker", *command(args, run, names)], input=(run / "prompt.txt").read_bytes(),
                                    stdout=out, stderr=err, timeout=args.timeout)
            status = f"exit_{result.returncode}"
        except subprocess.TimeoutExpired:
            status = "timeout"
    return {"status": status, "wall_s": round(time.monotonic() - start, 3)}


def events(path, *, strict=False):
    if strict:
        with path.open(encoding="utf-8") as stream:
            for line in stream:
                yield json.loads(line)
        return
    if path.exists():
        for line in path.read_text(errors="replace").splitlines():
            try:
                yield json.loads(line)
            except ValueError:
                continue


def skill_read(item, skill_dir):
    """Count successful file reads with matching body text, ignoring catalog descriptions."""
    cmd, out = item.get("command", ""), item.get("aggregated_output", "")
    if not re.search(r'\b(cat|sed|head|tail|less|readFileSync|read_text|awk)\b', cmd):
        return []
    found = []
    for file in skill_dir.glob("*/SKILL.md"):
        name = file.parent.name
        body = file.read_text().split("---", 2)[-1]
        lines = [line.strip() for line in body.splitlines() if len(line.strip()) >= 20]
        if any(line in out for line in lines) and (name + "/SKILL.md" in cmd or "*/SKILL.md" in cmd):
            found.append(name)
    return sorted(found, key=lambda name: cmd.find(name + "/SKILL.md"))


def http_operation(url):
    parsed = urlsplit(url)
    route = parsed.path.lower().rstrip("/")
    if not route or route.endswith("rest/services"):
        return "catalog"
    if route.endswith("/query"):
        query = {k.lower(): v[0].lower() for k, v in parse_qs(parsed.query).items()}
        if query.get("returnidsonly") == "true":
            return "geoservices_ids"
        if query.get("returncountonly") == "true":
            return "geoservices_count"
        return "geoservices_page_offset" if "resultoffset" in query else "geoservices_query"
    if route.endswith("/describeservice"):
        return "grpc_metadata"
    if route.endswith("/queryfeaturesstream"):
        return "grpc_query_stream"
    if route.endswith("/queryfeatures"):
        return "grpc_query"
    if route.endswith("/featureserver"):
        return "service_metadata"
    if re.search(r"/featureserver/\d+$", route):
        return "layer_metadata"
    if route == "/healthz/ready":
        return "readiness"
    if route.endswith("/mcp"):
        return "mcp"
    if route.startswith("/ogc/processes/"):
        if route.endswith("/execution"):
            return "ogc_process_submit"
        if route.endswith("/results"):
            return "ogc_process_results"
        if "/jobs/" in route:
            return "ogc_process_status"
        return "ogc_process_catalog"
    if "/collections" in route:
        return "ogc_api"
    return "other"


def counters(run, skills):
    counts, failures = Counter(), Counter()
    reads, usage, error_events, reconnects = [], None, 0, 0
    for event in events(run / "stream.jsonl"):
        typ = event.get("type")
        if typ == "turn.completed":
            usage = event.get("usage")
        if typ in ("turn.failed", "error"):
            error_events += 1
            reconnects += str(event.get("message", "")).startswith("Reconnecting...")
        item = event.get("item", {})
        kind = item.get("type")
        if typ != "item.completed" or kind not in ("command_execution", "mcp_tool_call", "file_change", "web_search"):
            continue
        key = kind if kind != "mcp_tool_call" else f"{item.get('server')}.{item.get('tool')}"
        counts[key] += 1
        failed = item.get("exit_code") not in (0, None) or item.get("status") == "failed" or item.get("error")
        if failed:
            failures[key] += 1
        elif kind == "command_execution" and skills:
            matched = skill_read(item, run / "skills")
            if matched:
                reads.append(matched)
    calls, operations = Counter(), Counter()
    booted = False
    for event in events(run / "http.jsonl"):
        if "url" in event and not booted and urlsplit(event["url"]).path == "/healthz/ready":
            booted = event["status"] == 200
            continue
        if "url" in event:
            calls[f"{event['method']} {event['status']}"] += 1
            operations[http_operation(event["url"])] += 1
    return {"usage": usage, "tool_calls": counts, "failed_tools": failures, "session_errors": error_events,
            "transport_reconnects": reconnects, "skill_reads": sorted({s for group in reads for s in group}),
            "skill_read_events": reads, "http_calls": calls, "http_operations": operations}


def grade_response(run):
    response = run / "workspace/response.txt"
    raw = response.read_text().strip() if response.exists() else ""
    fenced = re.fullmatch(r"```(?:json)?\s*([\s\S]*?)\s*```", raw)
    try:
        answer = json.loads(fenced.group(1) if fenced else raw)
    except ValueError:
        answer = None
    path = run / "answer.json"
    path.write_text(json.dumps(answer))
    result = subprocess.run([sys.executable, HERE / "grade.py", run / "observations.json", "--answer", path],
                            stdout=subprocess.PIPE, check=False)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True, help="Private host directory, outside the repository")
    parser.add_argument("--case", required=True)
    parser.add_argument("--layer", required=True)
    parser.add_argument("--arm", choices=["none", "current", "candidate"], required=True)
    parser.add_argument("--task", default="ids")
    parser.add_argument("--surface", choices=["sdk-js", "sdk-python", "sdk-dotnet", "native", "standalone", "proxy"], default="sdk-js")
    parser.add_argument("--minimal-sdk-policy", action="store_true",
                        help="Identify only the Python or .NET SDK, omitting runtime and launcher guidance")
    parser.add_argument("--prompt-file", type=Path, help="Ordinary request for a workflow-specific external verifier")
    parser.add_argument("--view", choices=["setup", "configure", "folders", "operate", "analyze", "review", "metadata", "access", "exports", "full"])
    parser.add_argument("--role-label", help="Nonsecret role name for the managed credential used by the gateway")
    parser.add_argument("--skills", type=Path, help="Selected bundle directory containing skill directories")
    parser.add_argument("--force-skill", help="Name an installed skill in a diagnostic prompt")
    parser.add_argument("--mcp-key-file", type=Path, help="Gateway-only secret file for the native and proxy MCP roles")
    parser.add_argument("--process-key-file", type=Path, help="Gateway-only role key for SDK OGC Processes requests")
    parser.add_argument("--publisher-profile", type=Path, help="Private connection-scoped publisher role and any surface-specific packages")
    parser.add_argument("--js-build", type=Path, default=REPO, help="Root of a prepared public JS build snapshot")
    parser.add_argument("--source", type=Path, help="Private paired observations for the host verifier")
    parser.add_argument("--upstream", default="http://honua:8080")
    parser.add_argument("--fixture-network", default="honua-skill-paging_default")
    parser.add_argument("--model", default="gpt-6.1-sol")
    parser.add_argument("--codex", type=Path, default=Path(shutil.which("codex") or "codex"))
    parser.add_argument("--auth", type=Path, default=Path.home() / ".codex/auth.json")
    parser.add_argument("--timeout", type=int, default=600)
    args = parser.parse_args()
    if args.publisher_profile:
        args.publisher_profile = args.publisher_profile.resolve()
        required = ["connection", "service", "publisher.key"]
        if args.surface == "sdk-python":
            required.append("packages/sitecustomize.py")
        if (args.surface not in ("sdk-python", "sdk-dotnet") or not args.role_label or args.process_key_file
                or args.mcp_key_file or not all((args.publisher_profile / name).is_file() for name in required)):
            parser.error("--publisher-profile requires a supported SDK, --role-label and its prepared profile")
    if args.process_key_file:
        if not args.surface.startswith("sdk-") or not args.role_label or not args.process_key_file.is_file():
            parser.error("--process-key-file requires an SDK surface, existing key file and --role-label")
        args.process_key_file = args.process_key_file.resolve()
    if args.minimal_sdk_policy and args.surface not in ("sdk-python", "sdk-dotnet"):
        parser.error("--minimal-sdk-policy supports sdk-python and sdk-dotnet")
    if bool(args.skills) != (args.arm != "none") or (args.task == "ids" and not args.source):
        parser.error("supply --skills for installed arms and --source for ID trials")
    if args.task not in ("ids", "map") and not args.prompt_file:
        parser.error("supply --prompt-file for this workflow")
    if args.view and args.surface not in ("native", "proxy"):
        parser.error("--view requires native or proxy")
    args.state = args.state.resolve()
    if args.force_skill and (not args.skills or args.force_skill not in {p.parent.name for p in args.skills.glob("*/SKILL.md")}):
        parser.error("--force-skill must name an installed skill")
    if args.surface in ("native", "proxy"):
        args.mcp_key_file = (args.mcp_key_file or args.state / "mcp.key").resolve()
        if not args.mcp_key_file.is_file():
            parser.error("supply the gateway-only --mcp-key-file for native or proxy MCP")
    if args.state.is_relative_to(REPO):
        parser.error("private trial state must be outside the repository")
    os.umask(0o077)
    identifier = uuid.uuid4().hex
    run = args.state / "runs" / identifier
    run.mkdir(mode=0o700, parents=True)
    names = [f"paging-{identifier[:12]}-{part}" for part in ("net", "relay", "seat")]
    skills = {}
    gateway_attempted = False
    metrics = {"run": identifier, "surface": args.surface, "case": args.case, "task": args.task, "arm": args.arm,
               "model": args.model, "effort": "low", "human_interventions": 0, "skills_sha256": None,
               "forced_skill": args.force_skill, "role": args.role_label or ("admin-key" if args.surface in ("native", "proxy") else "anonymous"),
               "view": args.view or "default",
               "prompt_sha256": None, "image": None, "cli": None, "product_revision": None}
    print(f"Trial {identifier} started", file=sys.stderr, flush=True)
    start = time.monotonic()
    try:
        skills = prepare(args, run)
        metrics["skills_sha256"] = skills
        metrics["prompt_sha256"] = digest(run / "prompt.txt")
        metrics["image"] = subprocess.check_output(
            ["docker", "image", "inspect", runtime_image(args.surface), "--format", "{{.Id}}"], text=True).strip()
        metrics["cli"] = subprocess.check_output([args.codex, "--version"], text=True).strip()
        metrics["product_revision"] = product_revision(args.surface)
        gateway_attempted = True
        create_gateway(args, names)
        metrics.update(run_model(args, run, names))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        metrics.update(status="setup_error", error_kind=type(error).__name__, wall_s=round(time.monotonic() - start, 3))
        raise
    finally:
        (run / "profile/auth.json").unlink(missing_ok=True)
        if gateway_attempted:
            subprocess.run(["docker", "rm", "-f", names[2]], capture_output=True)
            with (run / "http.jsonl").open("wb") as out, (run / "relay-stderr").open("wb") as err:
                log_result = subprocess.run(["docker", "logs", names[1]], stdout=out, stderr=err)
                if args.task == "python-public-readback" or (args.surface == "sdk-dotnet" and args.publisher_profile):
                    metrics["gateway_log_complete"] = log_result.returncode == 0
            subprocess.run(["docker", "rm", "-f", names[1]], capture_output=True)
            subprocess.run(["docker", "network", "rm", names[0]], capture_output=True)
        metrics.update(counters(run, skills))
        if args.task == "ids":
            source = run / "observations.json"
            metrics["source_sha256"] = digest(source) if source.is_file() else None
            metrics["grade"] = grade_response(run) if source.is_file() else None
        (run / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
        print(json.dumps(metrics), flush=True)


if __name__ == "__main__":
    main()
