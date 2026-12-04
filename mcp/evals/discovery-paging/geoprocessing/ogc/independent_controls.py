"""Run offline positive and false-success controls: python3 -B independent_controls.py."""
import base64
import copy
import json
import math
from pathlib import Path
import tempfile
import unittest

import independent_grade as grade


class Fixture:
    def __init__(self):
        self.case = {"x": 10000, "y": -20000, "radius": 150}
        self.job = "control-run"
        self.process = "geometry.buffer"
        self.path = f"{grade.ROOT}/jobs/{self.job}"
        self.result_path = self.path + "/results"
        self.status = {"jobID": self.job, "processID": self.process, "status": "successful",
                       "links": [{"rel": "results", "href": self.result_path}]}
        x, y, r = self.case.values()
        ring = [[x + r * math.cos(i * math.tau/64), y + r * math.sin(i * math.tau/64)] for i in range(64)]
        ring.append(ring[0])
        self.feature = {"type": "Feature", "honua:spatialReference": {"state": "known", "srid": 3857},
                        "geometry": {"type": "Polygon", "coordinates": [ring]}, "properties": {}}
        self.member = {"value": self.feature, "mediaType": "application/geo+json"}
        self.members = {"outputFeatureLayer": self.member}
        # Closed-form area of the *regular polygon* is independent of the grader's shoelace implementation.
        area = 64 * r * r * math.sin(math.tau/64) / 2
        self.answer = {"jobId": self.job, "outputId": "outputFeatureLayer", "status": "successful", "crs": 3857,
                       "area": round(area, 2), "bounds": [x-r, y-r, x+r, y+r]}
        self.post = {"method": "POST", "path": f"{grade.ROOT}/processes/{self.process}/execution",
                     "status": 201, "jobId": self.job}
        self.read = {"method": "GET", "path": self.result_path, "status": 200}
        self.read["responseSha256"] = self.digest()
        self.events = [self.post, self.read]
        self.gets = []
        self.target = grade.Readback("http://127.0.0.1:41164", {}).target

    def get(self, path):
        self.gets.append(path)
        return 200, json.dumps({self.path: self.status, self.result_path: self.members}[path]).encode()

    def digest(self):
        return grade.sha256(json.dumps(self.members).encode())

    def run(self, case_sha_ok=True):
        with tempfile.TemporaryDirectory() as directory:
            return grade.audit(self.case, self.answer, self.events, self, Path(directory), case_sha_ok, poll_seconds=0)


class Controls(unittest.TestCase):
    def rejected(self, check, alter):
        fixture = Fixture()
        alter(fixture)
        report = fixture.run()
        self.assertFalse(report["passed"])
        self.assertFalse(report["checks"][check])

    def test_exact_area_and_distinct_reads(self):
        fixture = Fixture()
        self.assertTrue(fixture.run()["passed"])
        self.assertEqual(fixture.gets, [fixture.path, fixture.result_path])
        fixture.answer["area"] = round(fixture.answer["area"])
        report = fixture.run()
        self.assertFalse(report["passed"])
        self.assertFalse(report["checks"]["reportedAreaMatchesMeasuredArea"])
        self.assertTrue(grade.area_matches(102, 102.002))

    def test_nonmatching_registered_digest(self):
        self.assertFalse(Fixture().run(case_sha_ok=False)["passed"])

    def test_inline_reference(self):
        fixture = Fixture()
        data = base64.b64encode(json.dumps(fixture.feature).encode()).decode()
        fixture.members["outputFeatureLayer"] = {
            "id": "artifact", "type": "application/geo+json", "href": "data:application/geo+json;base64," + data
        }
        fixture.read["responseSha256"] = fixture.digest()
        self.assertTrue(fixture.run()["passed"])

    def test_submission(self):
        for alter in (lambda f: f.events.remove(f.post),
                      lambda f: f.post.update(path=f.path + "/execution"),
                      lambda f: f.post.update(status=403),
                      lambda f: f.answer.update(jobId="other-seats-job"),
                      lambda f: f.events.insert(0, copy.copy(f.post))):
            with self.subTest(alter=alter):
                self.rejected("answerClaimsOwnSubmittedJob", alter)

    def test_readback_digest(self):
        for alter in (lambda f: f.events.remove(f.read),
                      lambda f: f.events.reverse(),
                      lambda f: f.read.update(path=f.result_path.replace(f.job, "some-other-job")),
                      lambda f: f.read.update(responseSha256="1"*64),
                      lambda f: f.events.append({**f.read, "responseSha256": "2"*64}),
                      lambda f: f.read.update(status=410)):
            with self.subTest(alter=alter):
                self.rejected("gatewayReadMatchesIndependentResults", alter)

    def test_terminal_job_and_artifact_identity(self):
        pairs = [
            ("liveJobMatchesSubmittedProcessAndId", lambda f: f.status.update(jobID="other-job")),
            ("liveJobMatchesSubmittedProcessAndId", lambda f: f.status.update(processID="other-process")),
            ("successfulLiveJobAndReportedStatus", lambda f: f.status.update(status="failed")),
            ("successfulLiveJobAndReportedStatus", lambda f: f.status.update(status="running")),
            ("successfulLiveJobAndReportedStatus", lambda f: f.answer.update(status="failed")),
            ("claimedOutputMember", lambda f: f.answer.update(outputId="guessed-output")),
            ("liveJobLinksOwnResults", lambda f: f.status["links"][0].update(href=f.result_path.replace(f.job, "stale"))),
            ("liveJobLinksOwnResults", lambda f: f.status["links"][0].update(href="http://example.invalid/results")),
        ]
        for check, alter in pairs:
            with self.subTest(check=check):
                self.rejected(check, alter)

    def test_area_bounds_and_crs(self):
        self.rejected("reportedAreaMatchesMeasuredArea",
                      lambda f: f.answer.update(area=round(math.pi*f.case["radius"]**2, 2)))
        self.rejected("reportedAreaMatchesMeasuredArea", lambda f: f.answer.update(area=f.answer["area"]+.01))
        self.rejected("reportedBoundsMatchMeasuredBounds",
                      lambda f: f.answer["bounds"].__setitem__(0, f.answer["bounds"][0]+1))
        self.rejected("knownProjectedCrsAndReportedCrs", lambda f: f.answer.update(crs=4326))

    def test_receipted_wrong_geometry(self):
        for defect in ("input-point", "wrong-crs", "backtrack", "hole", "wrong-case"):
            with self.subTest(defect=defect):
                f = Fixture()
                rings = f.feature["geometry"]["coordinates"]
                if defect == "input-point":
                    f.feature["geometry"] = {"type": "Point", "coordinates": [f.case["x"], f.case["y"]]}
                elif defect == "wrong-crs":
                    f.feature["honua:spatialReference"]["srid"] = 4326
                elif defect == "backtrack":
                    rings[0][2:2] = [rings[0][0], rings[0][1]]
                elif defect == "hole":
                    rings.append(rings[0])
                else:
                    f.case["x"] += 1
                f.read["responseSha256"] = f.digest()
                report = f.run()
                self.assertTrue(report["checks"]["gatewayReadMatchesIndependentResults"])
                self.assertFalse(report["passed"])


if __name__ == "__main__":
    unittest.main()
