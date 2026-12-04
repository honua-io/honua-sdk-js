"""Disposable registered source and revocable standard publisher for SDK trials."""
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import uuid

from cases import control_case
from trial import HERE, fixture, get, request, seed_source


@dataclass
class PublicationFixture:
    private: Path
    origin: str
    port: int
    project: str
    connection: str
    bootstrap: str
    before: dict

    @contextmanager
    def credential(self):
        issued = request(self.port, "api-keys", {
            "name": self.project, "kind": "standard", "permissions": ["admin:read", "admin:write", "read:*"],
            "expiresAt": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
        }, self.bootstrap)["data"]
        try:
            yield issued["key"]
        finally:
            request(self.port, f"api-keys/{issued['apiKey']['id']}/revoke", {}, self.bootstrap)

    def proposals(self):
        return get(self.port, "proposals", self.bootstrap)["proposals"]


@contextmanager
def disposable_source(args, public_read):
    build = json.loads((HERE.parent / "evidence/paging-release-replay.json").read_text())["builds"][args.build]
    fixture.REV, fixture.IMAGE = build["revision"], build["image"]
    project = "honua-publish-reference-" + uuid.uuid4().hex[:12]
    private = args.state.resolve() / "publishing" / project
    stack = private / "stack"
    stack.mkdir(parents=True)
    ports = tuple(42600 + 3 * args.slot + n for n in range(3))
    port = ports[1]
    origin = f"http://127.0.0.1:{port}"
    fixture.PROJECT, fixture.ORIGIN = project, origin
    fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", project]
    try:
        fixture.setup(stack, args.server_repo, ports)
        fixture.check_running_image(stack, build["runningImageId"])
        control = control_case(args.case)
        fixture.seed(stack, args.server_repo, control)
        env = dict(line.split("=", 1) for line in (stack / "stack.env").read_text().splitlines())
        bootstrap = env["HONUA_ADMIN_PASSWORD"]
        owner = fixture.compose(stack, "exec", "-T", "postgres", "printenv", "POSTGRES_USER",
                                capture_output=True, text=True).stdout.strip()
        connection = seed_source(stack, args.case, port, bootstrap, (owner, env["POSTGRES_PASSWORD"]))
        before = public_read(origin, args.case)
        source = PublicationFixture(private, origin, port, project, connection, bootstrap, before)
        if before["published"] or before["controlCount"] != fixture.CASES[control][1] or source.proposals():
            raise RuntimeError("Fresh fixture precondition failed")
        yield source
    finally:
        if (stack / "stack.env").exists():
            fixture.compose(stack, "down", "--volumes")
