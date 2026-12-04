"""Start the isolated, pinned Honua deployment and synthesize ONE evaluation case."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import re
import secrets
import subprocess
import time
from urllib.request import urlopen
from urllib.parse import urlencode

REV = "786dc6e3094dab77dd2a8c98d297524e97bd3980"
IMAGE = "ghcr.io/honua-io/honua-server@sha256:f3010ae672447e74061b66c2a6bbec9478d22e57507f50790657056f62e087f2"
CASES = {
    "development": ("Harbor gauges", 181, 82917),
    "selection": ("Estuary stations", 193, 817502),
    "final": ("Headwater monitors", 201, 343701),
    "reproduction": ("Inlet observation sites", 217, 958113),
}

def server_file(repo, path):
    return subprocess.check_output(["git", "-C", repo, "show", f"{REV}:{path}"])

def compose(state, *args, **kwargs):
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("COMPOSE_", "HONUA_", "POSTGRES_", "MINIO_", "OIDC_"))}
    env["HONUA_BIND_ADDRESS"] = "127.0.0.1"
    files = [] if "-f" in COMPOSE else ["-f", "docker-compose.yml", "-f", "docker-compose.override.yml"]
    return subprocess.run([*COMPOSE, *files, *args], env=env, cwd=state, check=True, **kwargs)

def check_running_image(stack, expected):
    container = compose(stack, "ps", "-q", "honua", capture_output=True, text=True).stdout.strip()
    image_id = subprocess.check_output(["docker", "inspect", "-f", "{{.Image}}", container], text=True).strip()
    if image_id != expected:
        raise RuntimeError("Running image differs from the registered build")


def check_slot_owner(state, project):
    containers = subprocess.check_output([
        "docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={project}"], text=True).split()
    if containers:
        owners = subprocess.check_output([
            "docker", "inspect", "--format", '{{index .Config.Labels "com.docker.compose.project.working_dir"}}',
            *containers], text=True).splitlines()
        if any(owner != str(state) for owner in owners):
            raise RuntimeError("This fixture slot is in use by another state directory.")
    elif not (state / "stack.env").exists():
        volumes = subprocess.check_output(["docker", "volume", "ls", "-q"], text=True).splitlines()
        slot_volumes = {f"{project}_{suffix}" for suffix in ("storage", "postgres_data", "minio_data")}
        if slot_volumes.intersection(volumes):
            raise RuntimeError("This fixture slot already has volumes. Use its original private state directory.")

def ready():
    for _ in range(120):
        try:
            with urlopen(ORIGIN + "/healthz/ready", timeout=2) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(1)
    raise RuntimeError("local server did not become ready")

def setup(state, repo, ports):
    db, http, grpc = ports
    for name in ["docker-compose.yml", "docker/init-db.sql", "src/Honua.Server/appsettings.Development.json",
                 "docker/proj-grids/Dockerfile", "docker/proj-grids/fetch-grids.sh", "docker/proj-grids/grids.txt"]:
        path = state / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(server_file(repo, name))
        path.chmod(0o644)  # Bind-mounted public configuration must be readable by the service UID.
    env = state / "stack.env"
    if not env.exists():
        env.write_text("".join(f"{k}={secrets.token_hex(24)}\n" for k in (
            "POSTGRES_PASSWORD", "HONUA_ADMIN_PASSWORD", "MINIO_ROOT_PASSWORD")))
        env.chmod(0o600)
    with env.open("a") as f:
        existing = env.read_text().splitlines()
        for entry in [f"HONUA_SERVER_IMAGE={IMAGE}", f"POSTGRES_PORT={db}", f"HONUA_HTTP_PORT={http}",
                      f"HONUA_GRPC_PORT={grpc}", "HONUA_DEV_GRANT_EDITION=Enterprise",
                      f"HONUA_PUBLIC_BASE_URL={ORIGIN}", f"HONUA_STORAGE_VOLUME_NAME={PROJECT}_storage"]:
            if entry not in existing:
                f.write(entry + "\n")
    (state / "docker-compose.override.yml").write_text(
        'services:\n  honua:\n    environment:\n      HONUA_APPROVE_CONTRACT_MIGRATIONS: "a054ffe7a505af9b"\n      Limits__Query__DefaultRecordCount: "100"\n'
        '      Limits__Query__MaxRecordCount: "100"\n')
    if subprocess.run(["docker", "image", "inspect", "honua-postgis-proj-grids:17-3.5-3.7.3"],
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        compose(state, "build", "postgres")
    compose(state, "up", "--no-build", "-d", "honua")
    ready()

def psql(state, sql):
    compose(state, "exec", "-T", "postgres", "sh", "-c",
            'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
            input=sql, stdout=subprocess.DEVNULL)

def seed(state, repo, case):
    name, count, seed_value = CASES[case]
    # The upstream compatibility bootstrap is ONLY for this disposable compose project.
    # The server sets the application schema first on the connection search path.
    # Raster must be installed beside PostGIS in the stock image's public schema.
    psql(state, b"CREATE EXTENSION IF NOT EXISTS postgis_raster WITH SCHEMA public;")
    psql(state, server_file(repo, "tests/seed/client-compat-v1.sql"))
    rng = random.Random(seed_value)
    ids = rng.sample(range(20_000, 99_999), count)
    notes = [None if i % 4 != 0 else ("inspected" if i % 8 else "") for i in range(count)]
    rng.shuffle(notes)
    source = list(zip(ids, notes))
    (state / "observations.json").write_text(json.dumps(source))
    sql = f"""
BEGIN;
INSERT INTO honua.services (service_name, description, srid, supported_formats, capabilities, service_extent)
VALUES ('field_surveys','Field Operations',4326,ARRAY['JSON','GeoJSON'],ARRAY['Query'],ST_MakeEnvelope(-157,21,-156.9,21.1,4326))
ON CONFLICT (service_name) DO UPDATE SET service_extent=excluded.service_extent;
INSERT INTO honua.layers (layer_id,layer_name,description,table_schema,table_name,geometry_type,srid,extent)
VALUES (87,'{name}','Current field observations','public','features','Point',4326,ST_MakeEnvelope(-157,21,-156.9,21.1,4326))
ON CONFLICT (layer_id) DO UPDATE SET layer_name=excluded.layer_name,extent=excluded.extent,
    table_schema=excluded.table_schema,table_name=excluded.table_name;
INSERT INTO honua.service_layers VALUES ('field_surveys',87,0) ON CONFLICT DO NOTHING;
INSERT INTO honua.layer_fields (layer_id,field_name,field_type,field_order,nullable)
VALUES (87,'objectid','Integer',0,false),(87,'inspection_note','String',1,true),
       (87,'shape','Geometry',2,true) ON CONFLICT DO NOTHING;
DELETE FROM public.features WHERE layer_id=87;
CREATE TEMP TABLE survey_input(id bigint, note_json jsonb);
COPY survey_input FROM STDIN;
"""
    sql += "".join(f"{i}\t{json.dumps(note)}\n" for i, note in source)
    sql += """\\.
INSERT INTO public.features(objectid,layer_id,geometry,attributes)
SELECT id,87,ST_SetSRID(ST_MakePoint(-157+(id%50)*0.001,21+(id%70)*0.001),4326),
       jsonb_build_object('inspection_note',note_json) FROM survey_input;
SELECT honua.seed_metadata_v2_compat_snapshot();
COMMIT;
"""
    psql(state, sql.encode())
    compose(state, "restart", "honua")
    ready()
    check_fixture(state)
    print(f"case={case} source_sha256={hashlib.sha256((state/'observations.json').read_bytes()).hexdigest()}")

def check_fixture(state):
    rows = json.loads((state / "observations.json").read_text())
    expected = {identifier for identifier, note in rows if note is None}
    query = urlencode({"f": "json", "where": "inspection_note IS NULL", "returnIdsOnly": "true"})
    with urlopen(f"{ORIGIN}/rest/services/field_surveys/FeatureServer/87/query?{query}", timeout=15) as response:
        returned = json.load(response).get("objectIds")
    if not isinstance(returned, list) or len(returned) != len(expected) or set(returned) != expected or len(expected) <= 100:
        raise RuntimeError("fixture live ID readback disagrees with private observations or fits on one page")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["up", "seed", "check", "down"])
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--server-repo", type=Path, required=True)
    parser.add_argument("--server-image", default=IMAGE, help="Server image pinned by repository digest")
    parser.add_argument("--server-revision", default=REV, help="Full server source commit for the fixture")
    parser.add_argument("--case", choices=CASES, default="development")
    parser.add_argument("--slot", choices=CASES, default="development",
                        help="Isolate the deployment by compose project, storage and host ports.")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.server_revision) or not re.fullmatch(
            r"[^\s@]+@sha256:[0-9a-f]{64}", args.server_image):
        parser.error("use a full source commit and immutable server image digest")
    requested = {"revision": args.server_revision, "image": args.server_image}
    default_build = {"revision": REV, "image": IMAGE}
    REV, IMAGE = requested["revision"], requested["image"]
    offset = list(CASES).index(args.slot) * 100
    ports = (38432 + offset, 38480 + offset, 38481 + offset)
    PROJECT = "honua-skill-paging" + ("" if args.slot == "development" else "-" + args.slot)
    ORIGIN = f"http://127.0.0.1:{ports[1]}"
    COMPOSE = ["docker", "compose", "--env-file", "stack.env", "-p", PROJECT]
    os.umask(0o077)
    state = args.state.resolve()
    if state.is_relative_to(Path(__file__).resolve().parents[3]):
        parser.error("use a private state directory outside the repository")
    check_slot_owner(state, PROJECT)
    if args.action == "up":
        state.mkdir(mode=0o700, parents=True, exist_ok=True)
    marker = state / "slot"
    if marker.exists() and marker.read_text().strip() != args.slot:
        parser.error("the specified state already belongs to another slot")
    if not marker.exists():
        if args.action != "up":
            parser.error("initialize this private state with up first")
        marker.write_text(args.slot + "\n")
    build = state / "build.json"
    existing = json.loads(build.read_text()) if build.exists() else (
        default_build if (state / "stack.env").exists() else requested)
    if args.action != "down" and requested != existing:
        parser.error("use a separate state directory for a different server build")
    if args.action == "up" and not build.exists():
        build.write_text(json.dumps(requested) + "\n")
    if args.action == "up":
        setup(state, args.server_repo.resolve(), ports)
    elif args.action == "seed":
        seed(state, args.server_repo.resolve(), args.case)
    elif args.action == "check":
        check_fixture(state)
    else:
        compose(state, "down", "--volumes")
