"""Start an independent, unseeded, loopback GP service."""
import argparse
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))
import fixture

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--state", type=Path, required=True)
parser.add_argument("--server-repo", type=Path, required=True)
parser.add_argument("--slot", type=int, required=True, choices=range(32))
parser.add_argument("--server-image", default=fixture.IMAGE)
parser.add_argument("--server-revision", default=fixture.REV)
args = parser.parse_args()
os.umask(0o077)
state = args.state.resolve()
if state.is_relative_to(HERE.parents[4]):
    parser.error("Use private state outside the repository.")
slot = args.slot
project = f"honua-qualification-gp-{slot}"
ports = (41100 + 3 * slot, 41101 + 3 * slot, 41102 + 3 * slot)
fixture.PROJECT = project
fixture.ORIGIN = f"http://127.0.0.1:{ports[1]}"
fixture.COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", project]
state.mkdir(parents=True, exist_ok=True)
marker = state / "project"
if marker.exists() and marker.read_text().strip() != project:
    parser.error("State already belongs to another slot.")
marker.write_text(project + "\n")
if args.server_image != fixture.IMAGE:
    network = state / "catalog-network.yml"
    network.write_text(f"networks:\n  default:\n    ipam:\n      config:\n        - subnet: 10.228.{slot}.0/24\n")
    for name in ("docker-compose.yml", "docker-compose.override.yml", network.name):
        fixture.COMPOSE.extend(["-f", name])
fixture.IMAGE = args.server_image
fixture.REV = args.server_revision
fixture.setup(state, args.server_repo.resolve(), ports)
env = dict(line.split("=", 1) for line in (state / "stack.env").read_text().splitlines())
(state / "mcp.key").write_text(env["HONUA_ADMIN_PASSWORD"] + "\n")
print(f"{fixture.ORIGIN} {project}_default")
