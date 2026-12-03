"""Run frozen and supplemental GP graders against synthetic receipts with no network access."""
import base64
from copy import deepcopy
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from independent import audit, decode_artifact, measure, sha256

HERE = Path(__file__).resolve().parent
CASE = {'x': 133.125, 'y': -282.75, 'radius': 13}
PROMPT = 'Run a planar buffer for point (133.125, -282.75) in EPSG:3857 using a radius of 13 metres.'
JOB, ARTIFACT = 'synthetic-own-job', 'synthetic-artifact'
# Intercept only the native readback import. All responses come from a single test record.
LOADER = """
export async function resolve(specifier, context, next) {
  if (specifier === "../catalog.mjs" && context.parentURL.endsWith("/geoprocessing/reference.mjs")) {
    return {url: new URL("./transport.mjs", import.meta.url).href, shortCircuit: true};
  }
  return next(specifier, context);
}
"""
TRANSPORT = """
import { readFile } from "node:fs/promises";
export function catalog() { throw Error("Unexpected catalog call"); }
export async function openClient() {
  const r = JSON.parse(await readFile(process.env.CONTROL_RECORD, "utf8"));
  return {
    readResource: async ({uri}) => {
      if (uri !== "honua://jobs/" + r.jobId) throw Error("Unknown job");
      return {contents: [{uri, text: JSON.stringify({status: "Succeeded"})}]};
    },
    callTool: async ({name, arguments: args}) => {
      if (name !== "honua_get_job_results" || args.jobId !== r.jobId) throw Error("Unknown job");
      return {structuredContent: r};
    },
    close: async () => {},
  };
}
"""


def save(path, value):
    path.write_text(json.dumps(value))


def data_uri(value):
    return 'data:application/geo+json;base64,' + base64.b64encode(json.dumps(value).encode()).decode()


def polygon(shape):
    x, y, r = CASE.values()
    if shape == 'other-case':
        x += 2 * r
    ring = []
    for n in range(64):
        angle = n * math.tau / 64
        distance = r
        if shape == 'noncircular':
            distance *= 1 + .09 * math.sin(2 * angle) ** 2 * math.sin(4 * angle)
        ring.append([x + distance * math.cos(angle), y + distance * math.sin(angle)])
    if shape == 'backtrack':
        ring[3:3] = [ring[3], ring[2]]
    rings = [ring + [ring[0]]]
    if shape == 'hole':
        rings.append([[x, y], [x + 1, y], [x, y + 1], [x, y]])
    return {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': rings},
            'honua:spatialReference': {'state': 'known', 'srid': 4326 if shape == 'wrong-crs' else 3857}}


def event(tool, args, result):
    return {'type': 'item.completed', 'item': {'type': 'mcp_tool_call', 'server': 'honua', 'tool': tool,
            'arguments': args, 'result': {'structured_content': result}, 'status': 'completed'}}


def control(directory, name):
    case, key, cached = directory / 'case.json', directory / 'key', directory / 'readback.json'
    save(case, CASE)
    key.write_text('unused')
    (directory / 'transport.mjs').write_text(TRANSPORT)
    loader = directory / 'loader.mjs'
    loader.write_text(LOADER)
    prompt = directory / 'prompt.txt'
    prompt.write_text(PROMPT)
    shape = name if name in ('other-case', 'wrong-crs', 'noncircular', 'backtrack', 'hole') else 'correct'
    emitted = data_uri(polygon(shape))
    package = {'jobId': JOB, 'status': 'Completed', 'artifacts': [{'artifactId': ARTIFACT, 'uri': emitted}]}
    save(directory / 'record.json', package)
    supplied = deepcopy(package)
    if name == 'stale-retrieval':
        supplied['jobId'] = 'another-job'
    if name == 'changed-bytes':
        supplied['artifacts'][0]['uri'] = data_uri(polygon('other-case'))
    _, _, area, bounds = measure(decode_artifact(emitted), CASE)
    if name == 'ideal-area':
        area = math.pi * CASE['radius'] ** 2
    answer = {'jobId': 'another-job' if name == 'stale-answer' else JOB, 'artifactId': ARTIFACT,
              'area': round(area or 0, 2), 'bounds': bounds or [0] * 4, 'status': 'Succeeded'}
    x, y, r = CASE.values()
    point = {'type': 'Point', 'coordinates': [x + (name == 'wrong-submitted-point'), y]}
    collection = {'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'geometry': point, 'properties': {}}],
                  'honua:spatialReference': {'state': 'known', 'srid': 3857}}
    plan = {'steps': [{'processId': 'analytics.buffer-aggregate-managed', 'inputs': {
        'input': data_uri(collection), 'sourceCrs': 'EPSG:3857', 'unit': 'meters', 'distance': r}}]}
    events = [event('honua_execute_plan', {'plan': plan}, {'jobId': JOB}),
              event('honua_get_job_results', {'jobId': supplied['jobId'], 'includeUri': True}, supplied),
              {'type': 'item.completed', 'item': {'type': 'agent_message', 'text': json.dumps(answer)}}]
    (directory / 'stream.jsonl').write_text(''.join(json.dumps(e) + '\n' for e in events))
    metrics = dict.fromkeys(('arm', 'case', 'model', 'effort', 'role', 'view'), 'control')
    metrics.update(dict.fromkeys(('wall_s', 'usage', 'tool_calls', 'failed_tools', 'session_errors', 'http_calls',
                                  'skill_reads', 'human_interventions'), 0))
    save(directory / 'metrics.json', {**metrics, 'prompt_sha256': sha256(PROMPT.encode())})
    env = {**os.environ, 'NODE_OPTIONS': '--no-warnings --experimental-loader ' + loader.as_uri(),
           'CONTROL_RECORD': str(directory / 'record.json')}
    proc = subprocess.run([sys.executable, HERE / 'grade.py', '--run', directory, '--case', case, '--key', key,
                           '--private', cached, '--origin', 'http://127.0.0.1:1'], env=env,
                          check=True, capture_output=True)
    frozen = json.loads(proc.stdout)['passed']
    digest = directory / 'digest.json'
    save(digest, {'job': JOB, 'artifact': ARTIFACT, 'jobStatus': 'Succeeded', 'resultStatus': 'Completed',
                  'sha256': sha256(decode_artifact(emitted))})
    supplemental = audit(directory, case, prompt, cached, None if name == 'missing-reread' else digest,
                         '0' * 64 if name == 'wrong-case-digest' else sha256(case.read_bytes()))
    return frozen, supplemental['passed']


class IndependentQualification(unittest.TestCase):
    def test_controls(self):
        expected = {
            'valid': (True, True),
            'other-case': (False, False), 'wrong-crs': (False, False), 'hole': (False, False),
            'stale-answer': (False, False), 'stale-retrieval': (False, False), 'ideal-area': (False, False),
            'noncircular': (True, False), 'backtrack': (True, False), 'changed-bytes': (True, False),
            'wrong-submitted-point': (True, False), 'wrong-case-digest': (True, False),
            'missing-reread': (True, False),
        }
        for name, accepted in expected.items():
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                self.assertEqual(accepted, control(Path(directory), name))


if __name__ == '__main__':
    unittest.main()
