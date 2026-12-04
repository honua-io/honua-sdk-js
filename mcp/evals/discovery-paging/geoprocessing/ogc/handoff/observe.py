#!/usr/bin/env python3
"""Exercise two clean clients against a disposable fixture and record the actual upstream exchanges."""
import re
from contextlib import contextmanager
import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import subprocess
import threading
import time
import shutil


def save(path, obj):
    with path.open("x") as stream:
        json.dump(obj, stream, indent=2, allow_nan=False)


@contextmanager
def relay(upstream_port, auth_headers, evidence, lane):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def forward(self):
            if not re.fullmatch(r"/ogc/processes/(?:processes/geometry\.buffer/execution|jobs/[A-Za-z0-9_-]+(?:/results)?)", self.path):
                with (evidence / "traffic.jsonl").open("a") as stream:
                    stream.write(json.dumps(dict(lane=lane, method=self.command, path=self.path, status=404)) + "\n")
                self.send_error(404)
                return
            headers = {h: self.headers[h] for h in ("Accept", "Content-Type", "Prefer", "Idempotency-Key") if h in self.headers}
            headers.update(auth_headers)
            headers["Accept-Encoding"] = "identity"
            upstream = http.client.HTTPConnection("127.0.0.1", upstream_port, timeout=15)
            request = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            try:
                upstream.request(self.command, self.path, request or None, headers)
                response = upstream.getresponse()
                body = response.read()
                status = response.status
                relay_headers = {h: response.getheader(h) for h in ("Content-Type", "Location", "Preference-Applied")
                                 if response.getheader(h)}
            finally:
                upstream.close()
            row = dict(lane=lane, method=self.command, path=self.path, status=status,
                       responseSha256=hashlib.sha256(body).hexdigest())
            if self.command == "POST":
                row.update(prefer=headers.get("Prefer"), location=relay_headers.get("Location"))
                if not (evidence / "submission.request").exists():
                    (evidence / "submission.request").write_bytes(request)
                    (evidence / "submission.response").write_bytes(body)
                submission = json.loads(body) if status == 201 else {}
                row.update(jobId=submission.get("jobID"), acknowledgedStatus=submission.get("status"))
                if "Idempotency-Key" in headers:
                    row["operationKeySha256"] = hashlib.sha256(headers["Idempotency-Key"].encode()).hexdigest()
                row["requestSha256"] = hashlib.sha256(request).hexdigest()
                row["acknowledgementDropped"] = status == 201 and lane == "lost-ack"
            with (evidence/"traffic.jsonl").open("a") as stream:
                stream.write(json.dumps(row)+"\n")
            if row.get("acknowledgementDropped"):
                self.close_connection = True
                return
            self.send_response(status)
            for name, value in relay_headers.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = do_POST = forward

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


def execute(args, name, evidence):
    with (evidence/(name+".log")).open("xb") as log:
        started = time.monotonic_ns()
        with subprocess.Popen(args, cwd=evidence, stdin=subprocess.DEVNULL, stdout=log, stderr=log) as proc:
            try:
                code = proc.wait(timeout=75)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
        completed = time.monotonic_ns()
    save(evidence/(name+"-process.json"), dict(pid=proc.pid, exitCode=code, started=started, completed=completed))
    if code:
        raise RuntimeError(f"{name} failed with exit {code}")


def observe(args, case, evidence):
    evidence.mkdir(mode=0o700)
    helper = Path(__file__).resolve().parent
    shutil.copyfile(helper / "submit.mjs", evidence / "submit.mjs")
    (evidence / "node_modules").symlink_to(args.js_modules.resolve(), target_is_directory=True)
    auth_headers = {"X-API-Key": args.key.read_text().strip()}
    with relay(args.port, auth_headers, evidence, "javascript") as js, relay(args.port, auth_headers, evidence, "python") as py:
        execute(["node", "--preserve-symlinks", evidence / "submit.mjs", js, case.resolve(), evidence / "ack.json"],
                "javascript", evidence)
        job_id = json.loads((evidence / "ack.json").read_text())["jobId"]
        execute([args.python.absolute(), "-IB", helper / "resume.py", py, job_id,
                 evidence / "outputs.json", evidence / "answer.json"], "python", evidence)
