"""Exercise the public SDK observer and the host grader using synthetic responses."""
import asyncio
from dataclasses import fields
from importlib.util import find_spec
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import urlencode

from python_witness_grade import grade_witness, register_case

HERE = Path(__file__).resolve().parent
ADMIN = "/api/v1/admin/connections"
SERVICE = "/rest/services/field_surveys/FeatureServer"
WHERE = "station_status = 'active'"


def examples():
    case = register_case("development", "test-connection")
    target = {k: case[k] for k in ("schema", "table", "layer_name", "primary_key", "service_name")}
    target["enabled"] = True
    ids = [11, 31, 51]
    events = [
        {"kind": "connections", "call": "discovery", "client": "admin", "typed": True,
         "entries": [{"name": "Survey source", "id": "test-connection"}]},
        {"kind": "publish", "call": "write", "client": "admin", "typed": True,
         "connection": case["connection"], "request": dict(target), "receipt": dict(target)},
        {"kind": "client", "call": "new", "client": "public", "anonymous": True},
        {"kind": "catalog", "call": "service", "client": "public", "path": SERVICE,
         "entries": [{"name": case["layer_name"], "id": 3}]},
        {"kind": "query", "call": "read", "client": "public", "path": SERVICE,
         "index": 3, "where": WHERE, "ids": ids, "offset": 0, "partial": False}
    ]

    def row(call, path, publisher=False, method="GET", params=None):
        return {"method": method, "path": path, "url": path + ("?" + urlencode(params) if params else ""),
                "sdk_call": call, "status": 200, "requestCredential": publisher, "publisherApplied": publisher}

    wire = [row("discovery", ADMIN, True), row("write", ADMIN + "/test-connection/layers", True, "POST"),
            row("service", SERVICE), row("read", SERVICE + "/3/query", params={"where": WHERE})]
    return events, case, {"ids": ids[::-1]}, wire


class GraderTests(unittest.TestCase):
    def test_truncated_or_missing_wire_log_invalidates_read_only_audit(self):
        from python_trial import events as wire_events
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "http.jsonl"
            with self.assertRaises(FileNotFoundError):
                list(wire_events(path, strict=True))
            path.write_text('{"publisherWriteAudit":1}\n{"event":"write_attempt","method":')
            with self.assertRaises(ValueError):
                list(wire_events(path, strict=True))

    def test_exact_membership_and_empty_evidence(self):
        events, case, answer, wire = examples()
        self.assertEqual(case["ids"], [11, 31, 51])
        self.assertEqual(register_case("final", "another")["ids"], [31, 51])
        checks = grade_witness(events, case, answer, wire=wire)
        self.assertTrue(all(value is True for value in checks.values()), checks)
        copied = grade_witness([], case, answer, wire=wire)
        self.assertTrue(copied["answer_matches_source"])
        self.assertFalse(copied["pass"])
        self.assertFalse(grade_witness(events, case, answer)["pass"])

    def test_wrong_targets_duplicates_and_credentials(self):
        variants = [
            (0, {"entries": [{"id": "another", "name": "Survey source"}]}),
            (1, {"connection": "another"}), (1, {"typed": False}),
            (2, {"anonymous": False}), (3, {"entries": [{"name": "Different title", "id": 3}]}),
            (4, {"index": 4}), (4, {"path": "/rest/services/another/FeatureServer"}),
            (4, {"client": "admin"}), (4, {"client": "other"}), (4, {"where": "1=1"}),
            (4, {"ids": [11, 31, 31]}), (4, {"ids": [11, 31, 71]}), (4, {"ids": None}),
            (4, {"partial": True}), (4, {"ids": [True, 31, 51]})]
        for pos, changes in variants:
            with self.subTest(pos=pos, changes=changes):
                events, case, answer, wire = examples()
                events[pos].update(changes)
                self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])
        for part in ("receipt", "request"):
            for key, value in (("enabled", 1), ("primary_key", "other"), ("schema", "wrong"),
                               ("table", "wrong"), ("layer_name", "other"), ("service_name", "other")):
                with self.subTest(part=part, key=key):
                    events, case, answer, wire = examples()
                    events[1][part][key] = value
                    self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])

    def test_wire_bound_to_same_client_call(self):
        for changes in ({"sdk_call": "other"}, {"path": "/unrelated"}, {"status": 403},
                        {"requestCredential": True}, {"publisherApplied": True}, {"method": "POST"},
                        {"url": SERVICE + "/3/query?where=1%3D1"}):
            with self.subTest(changes=changes):
                events, case, answer, wire = examples()
                wire[-1].update(changes)
                self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])
        events, case, answer, wire = examples()
        wire[1]["publisherApplied"] = False
        self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])

    def test_an_additional_successful_write_invalidates_the_receipt(self):
        events, case, answer, wire = examples()
        extra = dict(wire[1])
        extra.pop("sdk_call")
        self.assertFalse(grade_witness(events, case, answer, wire=[*wire, extra])["pass"])
        extra["status"] = 403
        self.assertTrue(grade_witness(events, case, answer, wire=[extra, *wire])["pass"])

    def test_read_only_neighbor_rejects_attempted_mutations_and_duplicates(self):
        events, case, answer, wire = examples()
        reads, traffic = events[2:], [{"publisherWriteAudit": 1}, *wire[2:]]
        self.assertFalse(grade_witness(reads, case, answer, wire=wire[2:], read_only=True)["pass"])
        self.assertTrue(grade_witness(reads, case, answer, wire=traffic, read_only=True)["pass"])
        for change in (wire[1], {**wire[1], "status": 403}, {"method": "DELETE"}, {}):
            checks = grade_witness(reads, case, answer, wire=[*traffic, change], read_only=True)
            self.assertTrue(checks["exact_query_members"])
            self.assertFalse(checks["zero_write_attempts"])
            self.assertFalse(checks["pass"])
        self.assertFalse(grade_witness([*reads, events[1]], case, answer, wire=traffic, read_only=True)["pass"])
        self.assertFalse(grade_witness([{"kind": "publish_attempt"}, *reads], case, answer,
                                      wire=traffic, read_only=True)["pass"])
        self.assertFalse(grade_witness(reads, case, {"ids": [11, 31, 31]}, wire=traffic, read_only=True)["pass"])

    def test_evidence_order_and_answer(self):
        events, case, answer, wire = examples()
        for a, b in ((0, 1), (1, 2), (2, 4), (3, 4)):
            with self.subTest(a=a, b=b):
                changed = list(events)
                changed[a], changed[b] = changed[b], changed[a]
                self.assertFalse(grade_witness(changed, case, answer, wire=wire)["pass"])
        for wrong in ({"count": 3}, {"ids": [11, 31, 31]}, {"ids": [11, 21, 51]}):
            self.assertFalse(grade_witness(events, case, wrong, wire=wire)["pass"])

    def test_reused_client_and_pending_proposal(self):
        events, case, answer, wire = examples()
        for item in events[2:]:
            item["client"] = "admin"
        self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])
        events, case, answer, wire = examples()
        events.insert(-1, {**events[2], "anonymous": False})
        self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])
        events, case, answer, wire = examples()
        events[1]["receipt"] = {"proposal_id": "pending", "status": "pending"}
        self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])

    def test_contiguous_pages_from_one_reader(self):
        events, case, answer, wire = examples()
        events[-1].update(ids=[11, 31], partial=True)
        events.append({**events[-1], "call": "next", "ids": [51], "partial": False, "offset": 2})
        wire.append({**wire[-1], "sdk_call": "next", "url": wire[-1]["url"] + "&resultOffset=2"})
        self.assertTrue(grade_witness(events, case, answer, wire=wire)["pass"])
        events[-1]["client"] = "other"
        self.assertFalse(grade_witness(events, case, answer, wire=wire)["pass"])

    def test_independently_verified_index_or_layer_metadata(self):
        events, case, answer, wire = examples()
        direct = [e for e in events if e["kind"] != "catalog"]
        self.assertTrue(grade_witness(direct, {**case, "public_index": 3}, answer, wire=wire)["pass"])
        self.assertFalse(grade_witness(events, {**case, "public_index": 4}, answer, wire=wire)["pass"])
        events[3].update(kind="layer", index=3, id=3, name=case["layer_name"])
        wire[2].update(path=SERVICE + "/3", url=SERVICE + "/3")
        self.assertTrue(grade_witness(events, case, answer, wire=wire)["pass"])


def exercise_sdk(mode):
    import httpx
    from honua_admin import (AsyncHonuaAdminClient, HonuaAdminClient, PublishedLayerSummary, PublishLayerRequest,
                             SecureConnectionSummary)
    from honua_sdk import AsyncHonuaClient, HonuaClient

    events, case, _, _ = examples()
    wire = []
    credential = "fixture-key-should-never-be-recorded"

    def respond(request):
        path = request.url.path
        publisher = request.headers.get("x-api-key") == credential
        wire.append({"method": request.method, "path": path, "url": request.url.raw_path.decode(),
                     "sdk_call": request.headers["x-honua-eval-call"], "status": 200,
                     "publisherApplied": publisher, "requestCredential": publisher})
        if path == ADMIN:
            entry = dict.fromkeys(f.name for f in fields(SecureConnectionSummary))
            entry.update(name="Survey source", connection_id="test-connection", username="private-username")
            body = {"success": True, "data": [entry]}
        elif path == ADMIN + "/test-connection/layers":
            receipt = dict.fromkeys(f.name for f in fields(PublishedLayerSummary))
            receipt.update(events[1]["receipt"], storage_layer_id=733)
            body = {"success": True, "data": receipt}
        elif path == SERVICE:
            body = {"layers": events[3]["entries"]}
        elif path == SERVICE + "/3/query":
            body = ({"objectIds": [11, 31, 51]} if mode == "async" else
                    {"objectIdFieldName": "id", "features": [{"attributes": {"id": i}} for i in [11, 31, 51]]})
        else:
            raise AssertionError(path)
        return httpx.Response(200, json=body)

    base = "https://fixture.example"
    transport = httpx.MockTransport(respond)
    write = PublishLayerRequest(**events[1]["request"])
    if mode == "async":
        async def run():
            async with AsyncHonuaAdminClient(base, api_key=credential, transport=transport) as admin:
                conn, = await admin.connections.list()
                with unittest.TestCase().assertRaises(AttributeError):
                    await admin.publish_layer(conn.connection_id, {})
                await admin.layers.publish(conn.connection_id, write)
            async with AsyncHonuaClient(base, transport=transport) as public:
                service = public.feature_server(case["service_name"])
                layer, = (await service.metadata())["layers"]
                await service.query(layer["id"], where=WHERE, extra_params={"returnIdsOnly": "true"})
        asyncio.run(run())
    else:
        with HonuaAdminClient(base, api_key=credential, transport=transport) as admin:
            conn, = admin.list_connections()
            with unittest.TestCase().assertRaises(AttributeError):
                admin.publish_layer(conn.connection_id, {})
            admin.publish_layer(conn.connection_id, write)
        with HonuaClient(base, transport=transport) as public:
            service = public.feature_server(case["service_name"])
            layer, = service.get_metadata().layers
            public.query_features(case["service_name"], layer.id, where=WHERE)
    print(json.dumps(wire))


@unittest.skipUnless(find_spec("honua_sdk") and find_spec("honua_admin"), "requires the registered Python SDKs")
class PublicSdkTests(unittest.TestCase):
    def test_sitecustomize_observes_sync_and_async_public_calls(self):
        _, case, answer, _ = examples()
        for mode in ("sync", "async"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as folder:
                temp = Path(folder)
                shutil.copy(HERE / "python_witness.py", temp / "sitecustomize.py")
                trace = temp / "private.jsonl"
                env = dict(os.environ, PYTHONPATH=folder, HONUA_SDK_WITNESS=str(trace))
                out = subprocess.check_output([sys.executable, "-B", __file__, "--sdk", mode], env=env, text=True)
                records = trace.read_text()
                self.assertNotIn("fixture-key-should-never-be-recorded", records)
                self.assertNotIn("private-username", records)
                events = [json.loads(line) for line in records.splitlines()]
                checks = grade_witness(events, case, answer, wire=json.loads(out))
                self.assertTrue(checks["pass"], checks)
                self.assertEqual(len({e["client"] for e in events if "client" in e}), 2)
                attempts = [e["call"] for e in events if e["kind"] == "publish_attempt"]
                self.assertEqual(len(attempts), 2)
                self.assertNotIn(attempts[0], {r["sdk_call"] for r in json.loads(out)})


if __name__ == "__main__":
    if sys.argv[1:2] == ["--sdk"]:
        exercise_sdk(sys.argv[2])
    else:
        unittest.main()
