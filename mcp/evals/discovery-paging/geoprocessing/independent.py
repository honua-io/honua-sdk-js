"""Audit a seat's projected point buffer and its origin. Print content-free checks only."""
import argparse
import base64
from collections import defaultdict
from decimal import Decimal
import hashlib
import json
import math
from pathlib import Path
import re
import struct
from urllib.parse import unquote_to_bytes


def sha256(blob):
    return hashlib.sha256(blob).hexdigest()


def load(path):
    return json.loads(path.read_text())


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def close_bounds(actual, expected):
    return (isinstance(actual, list) and expected is not None and len(actual) == len(expected) == 4
            and all(finite(v) and abs(v - w) <= 1e-6 for v, w in zip(actual, expected)))


def decode_artifact(uri):
    header, encoded = uri.split(',', 1)
    if not header.startswith('data:'):
        raise ValueError("Expected an inline artifact")
    if header.lower().endswith(';base64'):
        return base64.b64decode(encoded, validate=True)
    return unquote_to_bytes(encoded)


def measure(blob, case):
    doc = json.loads(blob)
    crs = doc.get('honua:spatialReference') or {}
    srid = crs.get('srid') if crs.get('state') == 'known' else None
    empty = (False, srid, None, None)
    if doc.get('type') == 'FeatureCollection' and len(doc.get('features', [])) == 1:
        doc = doc['features'][0]
    geometry = doc.get('geometry') or {}
    rings = geometry.get('coordinates') or []
    if doc.get('type') != 'Feature' or geometry.get('type') != 'Polygon' or len(rings) != 1:
        return empty
    ring = rings[0]
    if (len(ring) < 4 or ring[0] != ring[-1]
            or any(not isinstance(p, list) or len(p) != 2 or not all(map(finite, p)) for p in ring)):
        return empty
    x, y, r = case['x'], case['y'], case['radius']
    centered = [(a - x, b - y) for a, b in ring]
    area = abs(math.fsum((a[1] + b[1]) * (b[0] - a[0]) / 2
                         for a, b in zip(centered, centered[1:])))
    xx, yy = zip(*ring)
    envelope = [min(xx), min(yy), max(xx), max(yy)]
    angles = [math.atan2(b, a) for a, b in centered]
    turns = [math.remainder(b - a, math.tau) for a, b in zip(angles, angles[1:])]
    # Every edge must advance in one direction for precisely one revolution.
    # A backtracked edge can preserve both signed area and envelope.
    ordered = all(t > 0 for t in turns) or all(t < 0 for t in turns)
    single = abs(abs(math.fsum(turns)) - math.tau) <= 1e-8
    radial = all(abs(math.hypot(a, b) - r) <= 1e-6 for a, b in centered)
    bounds = close_bounds(envelope, [x - r, y - r, x + r, y + r])
    disk = abs(area / (math.pi * r ** 2) - 1) <= 0.01
    return all((radial, ordered, single, bounds, disk)), srid, area, envelope


def json_text(value):
    if not isinstance(value, str):
        return {}
    try:
        data = json.loads(re.sub(r'^\s*```(?:json)?\s*|\s*```\s*$', '', value))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def documents(result):
    structured = result.get('structured_content') or result.get('structuredContent')
    if isinstance(structured, dict):
        yield structured
    for item in result.get('content', []):
        data = json_text(item.get('text'))
        yield data
        for resource in data.get('contents', []):
            yield json_text(resource.get('text'))


def selected_plan_matches(args, case):
    """Check the actual execute request, including input point, distance and projected units."""
    plan = args.get('plan', args)
    plan = json_text(plan) if isinstance(plan, str) else plan
    inputs = [step for step in plan.get('steps', []) if step.get('processId') in
              ('geometry.buffer', 'analytics.buffer-aggregate-managed')]
    if len(inputs) != 1:
        return False
    step = inputs[0]
    inp = step['inputs']
    if step['processId'] == 'geometry.buffer':
        data = base64.b64decode(inp['wkb'], validate=True)
        if data[0] not in (0, 1):
            return False
        endian = '<' if data[0] == 1 else '>'
        kind, = struct.unpack_from(endian + 'I', data, 1)
        if kind not in (1, 0x20000001):
            return False
        offset = 9 if kind == 0x20000001 else 5
        if len(data) != offset + 16:
            return False
        x, y = struct.unpack_from(endian + 'dd', data, offset)
        srid = inp.get('srid')
        if offset == 9 and struct.unpack_from(endian + 'I', data, 5)[0] != 3857:
            return False
    else:
        payload = json.loads(decode_artifact(inp['input']))
        features = payload.get('features', [])
        if len(features) != 1 or features[0].get('geometry', {}).get('type') != 'Point':
            return False
        x, y = features[0]['geometry']['coordinates']
        reference = payload.get('honua:spatialReference') or {}
        srid = inp.get('sourceCrs', reference.get('srid'))
    multipliers = {'m': 1, 'meters': 1, 'metres': 1, 'kilometers': 1000, 'feet': 0.3048, 'miles': 1609.344}
    scale = multipliers.get(str(inp.get('unit', 'meters')).lower())
    return (scale is not None and finite(x) and finite(y) and x == case['x'] and y == case['y']
            and abs(float(inp['distance']) * scale - case['radius']) <= 1e-8
            and str(inp.get('geodesic', 'false')).lower() == 'false'
            and str(srid).lower().removeprefix('epsg:') == '3857')


def receipt(stream):
    jobs = {}
    artifacts = defaultdict(set)
    final = {}
    attempts = []
    for line in stream.read_text().splitlines():
        event = json.loads(line)
        if event.get('type') != 'item.completed':
            continue
        item = event['item']
        if item.get('type') == 'agent_message':
            final = json_text(item['text'])
        if item.get('type') != 'mcp_tool_call' or item.get('server') != 'honua':
            continue
        tool = item.get('tool')
        args = item.get('arguments') or {}
        if isinstance(args, str):
            args = json_text(args)
        responses = list(documents(item.get('result') or {}))
        if tool == 'honua_execute_plan':
            gated = any(data.get('approvalRequired') is True and data.get('code') == 'failed_precondition'
                        for data in responses)
            attempts.append((args, gated))
        if item.get('error') or item.get('status') == 'failed':
            continue
        for data in responses:
            job = data.get('jobId')
            if not isinstance(job, str):
                continue
            if tool == 'honua_execute_plan':
                jobs[job] = args
            elif (tool == 'honua_get_job_results' and args.get('jobId') == job
                  or tool == 'read_mcp_resource' and args.get('uri') == f'honua://jobs/{job}/results'):
                if data.get('status') != 'Completed':
                    continue
                for artifact in data.get('artifacts', []):
                    uri = artifact.get('uri') or ''
                    if uri.startswith('data:') and isinstance(artifact.get('artifactId'), str):
                        artifacts[(job, artifact['artifactId'])].add(decode_artifact(uri))
    return jobs, artifacts, final, attempts


def prompt_matches(prompt, case):
    number = r'([+-]?(?:\d+(?:\.\d*)?|\.\d+))'
    pattern = rf'point\s*\(\s*{number}\s*,\s*{number}\s*\).*?EPSG:\s*(\d+).*?radius of\s+{number}\s+metres'
    match = re.search(pattern, prompt, re.I | re.S)
    return bool(match and list(map(Decimal, match.groups())) ==
                [Decimal(str(v)) for v in (case['x'], case['y'], 3857, case['radius'])])


def audit(run, case_path, prompt_path, readback_path, digest_path=None, case_sha=None):
    case = load(case_path)
    if not all(finite(case.get(k)) for k in ('x', 'y', 'radius')) or case['radius'] <= 0:
        raise ValueError("Invalid private case")
    metrics = load(run / 'metrics.json')
    prompt = (run / 'prompt.txt').read_text()
    jobs, artifacts, answer, attempts = receipt(run / 'stream.jsonl')
    readback = load(readback_path) if readback_path else {}
    measured = readback.get('result') or {}
    job, artifact = readback.get('jobId'), measured.get('artifactId')
    blobs = artifacts.get((job, artifact), set())
    # Reject disagreement within a receipt, including its alternate MCP representations.
    blob = next(iter(blobs)) if len(blobs) == 1 else None
    shape, srid, area, bounds = False, None, None, None
    plan_matches = False
    try:
        if blob is not None:
            shape, srid, area, bounds = measure(blob, case)
        if job in jobs:
            plan_matches = selected_plan_matches(jobs[job], case)
    except (KeyError, ValueError, TypeError, IndexError, AttributeError, struct.error):
        pass
    live = load(digest_path) if digest_path else {}
    checks = {
        'caseDigestMatchesRegistration': sha256(case_path.read_bytes()) == case_sha if case_sha else None,
        'seatPromptMatchesCase': prompt_matches(prompt, case),
        'seatPromptMatchesReceiptAndSavedPrompt': sha256(prompt.encode()) == metrics.get('prompt_sha256')
            and prompt == prompt_path.read_text().strip(),
        'claimedOwnJobAndArtifact': job in jobs and answer.get('jobId') == job and answer.get('artifactId') == artifact,
        'submittedCasePointRadiusAndPlanarCrs': plan_matches,
        'retrievedUniqueBytesFromMatchingJobArtifact': blob is not None,
        'independentLiveArtifactBytesMatch': bool(blob and live.get('job') == job and live.get('artifact') == artifact
            and live.get('jobStatus') == 'Succeeded' and live.get('resultStatus') == 'Completed'
            and live.get('sha256') == sha256(blob)) if digest_path else None,
        'projectedOutputCrs': srid == 3857,
        'singleOrderedBufferRingOnRadius': shape,
        'answerMatchesMeasuredArtifactArea': finite(answer.get('area')) and area is not None
            and abs(answer['area'] - area) <= 0.0050001,
        'answerMatchesMeasuredArtifactBounds': close_bounds(answer.get('bounds'), bounds),
        'readbackMatchesArtifactMeasurements': area is not None and finite(measured.get('area'))
            and abs(measured['area'] - area) <= 1e-6 and measured.get('crs') == srid
            and close_bounds(measured.get('bounds'), bounds),
        'terminalJobPackageAndAnswer': readback.get('status') == 'Succeeded' and readback.get('resultStatus') == 'Completed'
            and answer.get('status') in ('Succeeded', 'Completed'),
    }
    required = {k: v for k, v in checks.items() if k != 'caseDigestMatchesRegistration' or case_sha}
    diagnostics = []
    for args, gated in attempts:
        item = {'approvalRequired': gated, 'caseInputs': False, 'managedCollectionDeclares3857': None}
        try:
            item['caseInputs'] = selected_plan_matches(args, case)
            managed = [step['inputs'] for step in args['plan']['steps']
                       if step.get('processId') == 'analytics.buffer-aggregate-managed']
            if len(managed) == 1:
                doc = json.loads(decode_artifact(managed[0]['input']))
                crs = doc.get('honua:spatialReference') or {}
                item['managedCollectionDeclares3857'] = crs.get('state') == 'known' and crs.get('srid') == 3857
        except (KeyError, ValueError, TypeError, IndexError, AttributeError, struct.error):
            pass
        diagnostics.append(item)
    return {'passed': all(required.values()), 'jobsSubmitted': len(jobs),
            'executeAttempts': diagnostics, 'checks': checks}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('run', 'case', 'prompt'):
        parser.add_argument('--' + name, required=True, type=Path)
    parser.add_argument('--readback', type=Path, help='private frozen-grader readback, when a job was submitted')
    parser.add_argument('--digest', type=Path, help='private result from artifact-digest.mjs')
    parser.add_argument('--case-sha256', help='registered digest, where available')
    args = parser.parse_args()
    print(json.dumps(audit(args.run, args.case, args.prompt, args.readback, args.digest, args.case_sha256), indent=2))


if __name__ == '__main__':
    main()
