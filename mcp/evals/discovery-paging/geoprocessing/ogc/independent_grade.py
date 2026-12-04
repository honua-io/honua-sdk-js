"""Grade a projected buffer using a trusted per-seat gateway receipt and fresh REST GETs.

Case: {x, y, radius} in EPSG:3857 metres. Answer: {jobId, outputId, status,
crs, area, bounds}, with polygon area rounded to two decimals. Receipt:
JSONL records with method, path and numerical
status, plus jobId on accepted executions and responseSha256 on results GETs.
Use an operator-controlled --receipt and --case. The upstream --origin is the
disposable server, independent of the gateway used by the seat.
"""
import argparse
from decimal import Decimal, ROUND_HALF_UP
import http.client
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.parse import urljoin, urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from independent import close_bounds, decode_artifact, finite, measure, sha256


ROOT = "/ogc/processes"
ID = re.compile(r"[A-Za-z0-9_-]{1,160}\Z")
EXECUTION = re.compile(
    re.escape(ROOT) + r"/processes/(geometry\.buffer|analytics\.buffer-aggregate-managed)/execution\Z"
)
RESULT_RELS = {"results", "http://www.opengis.net/def/rel/ogc/1.0/results"}
PENDING = {"accepted", "running"}
CHECKS = (
    "caseDigestMatchesRegistration",
    "answerClaimsOwnSubmittedJob",
    "liveJobMatchesSubmittedProcessAndId",
    "successfulLiveJobAndReportedStatus",
    "liveJobLinksOwnResults",
    "gatewayReadMatchesIndependentResults",
    "claimedOutputMember",
    "retrievedGeoJson",
    "knownProjectedCrsAndReportedCrs",
    "singleOrderedBufferRingOnRadius",
    "reportedBoundsMatchMeasuredBounds",
    "reportedAreaMatchesMeasuredArea",
)


def unique_object(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise ValueError("Duplicate JSON member")
        result[name] = value
    return result


def parse(blob):
    return json.loads(blob, object_pairs_hook=unique_object)


def private_directory(path):
    path = path.expanduser().resolve()
    repo = Path(__file__).resolve().parents[5]
    if path == repo or repo in path.parents:
        raise ValueError("Private evidence must be outside the repository")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_mode & 0o077 or any(path.iterdir()):
        raise ValueError("Evidence directory must be private and empty")
    return path


def save(path, data):
    with path.open("xb") as stream:
        stream.write(data)


def case_submission(events, claimed_job):
    submissions = []
    for index, event in enumerate(events):
        match = EXECUTION.fullmatch(event.get("path", "").partition("?")[0])
        job = event.get("jobId")
        if (match and event.get("method") == "POST" and event.get("status") in (200, 201, 202)
                and isinstance(job, str) and ID.fullmatch(job)):
            submissions.append((index, job, match.group(1)))
    matching = [item for item in submissions if item[1] == claimed_job]
    if len(matching) == 1:
        return matching[0], True
    return (submissions[-1] if submissions else None), False


def observed_read(events, path, digest):
    hashes = {e.get("responseSha256") for e in events
              if e.get("method") == "GET" and e.get("path", "").partition("?")[0] == path
              and e.get("status") == 200}
    return hashes == {digest}


class Readback:
    def __init__(self, origin, auth_headers):
        value = urlsplit(origin)
        if (value.scheme != "http" or value.hostname != "127.0.0.1" or not value.port
                or value.username or value.password or value.query or value.fragment
                or value.path not in ("", "/")):
            raise ValueError("Use the disposable loopback upstream origin")
        self.origin = f"http://127.0.0.1:{value.port}"
        self.port = value.port
        self.auth_headers = auth_headers

    def target(self, href, base_path):
        value = urlsplit(urljoin(self.origin + base_path, href))
        if (value.scheme + "://" + value.netloc != self.origin or value.fragment
                or not value.path.startswith("/") or value.path.startswith("//")):
            raise ValueError("Unexpected link origin or target")
        return value.path + ("?" + value.query if value.query else "")

    def get(self, path):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.request("GET", path, headers={**self.auth_headers, "Accept-Encoding": "identity"})
            response = connection.getresponse()
            body = response.read(8 * 1024 * 1024 + 1)
            if len(body) > 8 * 1024 * 1024:
                raise ValueError("Oversized response")
            return response.status, body
        finally:
            connection.close()


def extract_member(member, reader, results_path, events):
    media = member.get("mediaType", member.get("type", "")).split(";")[0].strip().lower()
    if media not in ("application/geo+json", "application/json"):
        raise ValueError("Unexpected output format")
    if ("value" in member) == ("href" in member):
        raise ValueError("Ambiguous output representation")
    if "value" in member:
        return json.dumps(member["value"], ensure_ascii=False, allow_nan=False).encode()
    href = member["href"]
    if href.startswith("data:"):
        return decode_artifact(href)
    path = reader.target(href, results_path)
    status, blob = reader.get(path)
    if status != 200 or not observed_read(events, path.partition("?")[0], sha256(blob)):
        raise ValueError("Unverified referenced output")
    return blob


def area_matches(reported, measured):
    if not finite(reported) or not finite(measured):
        return False
    value = Decimal(str(reported))
    polygon = Decimal(str(measured))
    return value == polygon.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def audit(case, answer, events, reader, private, case_digest_match, poll_seconds=45):
    checks = dict.fromkeys(CHECKS, False)
    checks["caseDigestMatchesRegistration"] = case_digest_match
    observation = {}
    stage = "submission"
    try:
        submission, checks["answerClaimsOwnSubmittedJob"] = case_submission(events, answer.get("jobId"))
        if submission is None:
            raise ValueError("No accepted buffer job")
        index, job, process = submission
        observation.update(jobId=job, processId=process)
        events = events[index + 1:]
        status_path = f"{ROOT}/jobs/{job}"
        results_path = status_path + "/results"
        stage = "job"
        deadline = time.monotonic() + poll_seconds
        while True:
            code, body = reader.get(status_path)
            if code != 200:
                save(private / "job.response", body)
                raise ValueError("Job unavailable")
            status = parse(body)
            if status.get("status") not in PENDING or time.monotonic() >= deadline:
                break
            time.sleep(0.5)
        save(private / "job.json", body)
        observation["status"] = status.get("status")
        checks["liveJobMatchesSubmittedProcessAndId"] = status.get("jobID") == job and status.get("processID") == process
        checks["successfulLiveJobAndReportedStatus"] = status.get("status") == answer.get("status") == "successful"
        links = [reader.target(link["href"], status_path) for link in status.get("links", [])
                 if link.get("rel") in RESULT_RELS]
        checks["liveJobLinksOwnResults"] = set(links) == {results_path}
        if not checks["liveJobLinksOwnResults"]:
            raise ValueError("Missing matching results link")
        stage = "results"
        code, body = reader.get(links[0])
        save(private / "results.response", body)
        if code != 200:
            raise ValueError("Results unavailable")
        digest = sha256(body)
        observation["resultsSha256"] = digest
        checks["gatewayReadMatchesIndependentResults"] = observed_read(events, results_path, digest)
        members = parse(body)
        output = "outputFeatureLayer"
        member = members[output]
        checks["claimedOutputMember"] = answer.get("outputId") == output
        stage = "artifact"
        blob = extract_member(member, reader, results_path, events)
        save(private / "artifact.geojson", blob)
        parse(blob)
        checks["retrievedGeoJson"] = True
        shape, srid, area, bounds = measure(blob, case)
        observation.update(outputId=output, artifactSha256=sha256(blob), crs=srid, area=area, bounds=bounds)
        if finite(area):
            observation["areaToTwoDecimals"] = str(Decimal(str(area)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        checks["knownProjectedCrsAndReportedCrs"] = srid == answer.get("crs") == 3857
        checks["singleOrderedBufferRingOnRadius"] = shape
        checks["reportedBoundsMatchMeasuredBounds"] = close_bounds(answer.get("bounds"), bounds)
        checks["reportedAreaMatchesMeasuredArea"] = area_matches(answer.get("area"), area)
        stage = "complete"
    except (OSError, http.client.HTTPException, KeyError, IndexError, TypeError, AttributeError, ArithmeticError, ValueError) as exc:
        observation["failureType"] = type(exc).__name__
    passed = all(value is True for name, value in checks.items()
                 if name != "caseDigestMatchesRegistration" or case_digest_match is not None)
    report = {"passed": passed, "stage": stage, "checks": checks}
    save(private / "readback.json", json.dumps({**report, **observation}, indent=2, allow_nan=False).encode())
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    for name in ("key", "case", "answer", "receipt", "private"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--case-sha256", help="SHA-256 of the registered private case file")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        private = private_directory(args.private)
        case_bytes = args.case.read_bytes()
        case = parse(case_bytes)
        if not all(finite(case.get(k)) for k in ("x", "y", "radius")) or case["radius"] <= 0:
            raise ValueError("Invalid case")
        digest_ok = sha256(case_bytes) == args.case_sha256 if args.case_sha256 is not None else None
        answer = parse(args.answer.read_bytes()) if args.answer.is_file() else {}
        events = [parse(line) for line in args.receipt.read_bytes().splitlines() if line.strip()]
        reader = Readback(args.origin, {"X-API-Key": args.key.read_text().strip()})
        report = audit(case, answer, events, reader, private, digest_ok)
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        report = {"passed": False, "stage": "configuration", "errorType": type(exc).__name__}
    print(json.dumps(report, sort_keys=True))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
