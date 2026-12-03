"""Provision or revoke a limited key on the disposable loopback fixture, outside the seat."""
import argparse
import datetime
import json
import os
from pathlib import Path
import urllib.request
import uuid


def request(port, path, body, bootstrap):
    data = json.dumps(body).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/v1/admin/{path}", data=data,
        headers={"X-API-Key": bootstrap, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as res:
        return json.loads(res.read() or "{}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["issue", "revoke"])
    p.add_argument("--state", type=Path, required=True)
    p.add_argument("--stack", type=Path, required=True)
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--role", choices=["data-reader", "agent-reader"], required=True)
    args = p.parse_args()
    os.umask(0o077)
    args.state.mkdir(parents=True, exist_ok=True)
    bootstrap = next(line.split("=", 1)[1].strip() for line in (args.stack / "stack.env").read_text().splitlines()
                     if line.startswith("HONUA_ADMIN_PASSWORD="))
    metadata = args.state / (args.role + ".id")
    credential = args.state / (args.role + ".key")
    if args.action == "issue":
        if metadata.exists() or credential.exists():
            p.error("revoke the previous test credential first")
        expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)
        body = {"permissions": ["read:*"] + (["admin:read"] if args.role == "agent-reader" else []),
                "kind": "agent", "name": "skill-qualification-" + str(uuid.uuid4()), "expiresAt": expires.isoformat()}
        issued = request(args.port, "api-keys", body, bootstrap)["data"]
        metadata.write_text(issued["apiKey"]["id"])
        credential.write_text(issued["key"])
    else:
        request(args.port, f"api-keys/{metadata.read_text()}/revoke", {}, bootstrap)
        credential.unlink()
        metadata.unlink()
