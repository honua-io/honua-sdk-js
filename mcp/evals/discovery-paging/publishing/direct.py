"""Exercise public admin publication and independent anonymous readback on a new fixture."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import time

from python_publication import fresh_read, verify_python_packages
from standard_fixture import disposable_source
from trial import CASES, HERE, fixture, readback


DOTNET_REVISION = "5060d82321fa7a6e5cb96403b681bb6c47805e78"
DOTNET_VERSION = "6.4.0"


def verify_dotnet_program(program):
    if program is None or program.name != "PublishLayer" or not os.access(program, os.X_OK):
        raise ValueError("Supply the compiled PublishLayer executable from the remote build")
    archive = program.resolve().parent.parent / "publish.tar.gz"
    required = {"PublishLayer", "PublishLayer.dll", "Honua.Sdk.Admin.dll",
                "PublishLayer.runtimeconfig.json", "PublishLayer.deps.json"}
    hashes = {}
    with tarfile.open(archive, "r:gz") as build:
        for entry in build.getmembers():
            if not entry.isfile():
                continue
            path = Path(entry.name)
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("Unexpected build archive path")
            digest = hashlib.sha256(build.extractfile(entry).read()).hexdigest()
            if hashlib.sha256((program.parent / path).read_bytes()).hexdigest() != digest:
                raise ValueError(f"Installed {path} differs from the remote build")
            hashes[str(path)] = digest
    if not required.issubset(hashes):
        raise ValueError("The remote build is missing the publisher or its dependencies")
    deps = json.loads(program.with_suffix(".deps.json").read_text())
    if f"Honua.Sdk.Admin/{DOTNET_VERSION}" not in deps["libraries"]:
        raise ValueError("Unexpected Honua.Sdk.Admin dependency version")
    return {name: hashes[name] for name in sorted(required)}


def check_publication(sdk, receipt, after):
    if sdk in ("python", "dotnet"):
        matches = receipt.get("matches") is True
        name = "publish_layer" if sdk == "python" else "PublishLayerAsync"
        details = {"sdk_operation": name, "receipt_matches": matches,
                   "sdk_versions": receipt.get("versions")}
        if sdk == "dotnet":
            version = (details["sdk_versions"] or {}).get("Honua.Sdk.Admin")
            if version != f"{DOTNET_VERSION}+{DOTNET_REVISION}":
                return details, False
        return details, matches and after["exact"]
    status = receipt.get("status")
    return {"sdk_operation": "publishLayer", "storage_mode": "source", "http_status": status}, status in (200, 201)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES)
    parser.add_argument("--slot", type=int, required=True, choices=range(20))
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--server-repo", type=Path, required=True)
    parser.add_argument("--sdk", choices=("javascript", "python", "dotnet"), default="javascript")
    parser.add_argument("--program", type=Path, help="Compiled .NET publication example")
    parser.add_argument("--build", choices=("baseline", "comparison"), default="baseline")
    args = parser.parse_args()
    artifacts = {}
    if args.sdk == "dotnet":
        artifacts["build_artifact_sha256"] = verify_dotnet_program(args.program)
        command = [args.program.resolve()]
    elif args.sdk == "python":
        verify_python_packages()
        command = [sys.executable, "-B", HERE / "python_publication.py", "publish"]
    else:
        command = ["node", HERE / "direct.mjs"]
    public_read = readback if args.sdk == "javascript" else fresh_read
    if args.state.resolve().is_relative_to(HERE.parents[3]):
        parser.error("Use a private state directory outside this checkout")
    os.umask(0o077)
    table, title, _, value, rows = CASES[args.case]
    with disposable_source(args, public_read) as source:
        before, private = source.before, source.private
        with source.credential() as key:
            start = time.monotonic()
            info = {"baseUrl": source.origin, "key": key, "connectionId": source.connection,
                    "table": table, "title": title}
            call = subprocess.run(command, input=json.dumps(info), text=True,
                                  capture_output=True, timeout=90)
            (private / "publisher.stdout").write_text(call.stdout)
            (private / "publisher.stderr").write_text(call.stderr)
        after = public_read(source.origin, args.case)
        proposals = source.proposals()
        receipt = json.loads(call.stdout) if call.stdout else {}
        operation, verified = check_publication(args.sdk, receipt, after)
        passed = (call.returncode == 0 and verified and after["published"] and
                  after["matchingCount"] == rows.count(value) and after["controlCount"] == before["controlCount"]
                  and len(proposals) == 0)
        result = {"case": args.case, "kind": "standard", "server": fixture.REV, **operation, **artifacts,
                  "before": before, "after": after,
                  "source_filtered_count": rows.count(value), "proposals_after": len(proposals),
                  "revoked_before_anonymous_read": True, "pass": passed,
                  "publish_revoke_readback_wall_s": round(time.monotonic() - start, 3)}
        (private / "direct-result.json").write_text(json.dumps(result) + "\n")
        print(json.dumps(result), flush=True)
        return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
