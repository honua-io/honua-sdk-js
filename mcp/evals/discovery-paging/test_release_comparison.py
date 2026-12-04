"""Check release classification and reject false positives without a running service."""
import unittest
from copy import deepcopy

from grade import grade
from replay import CONTROLS, OWNERS, compare


def report(release):
    return {
        "schemaVersion": 1, "kind": "reference-replay", "workflow": "discovery-paging",
        "revision": release, "runningImageId": release, "case": "final",
        "clients": {"python": {"version": "fixture"}}, "sourceSha256": "shared fixture",
        "controls": dict(CONTROLS), "passed": True,
        "results": [
            {"surface": name, "role": "reader", "owner": owner, "passed": True,
             "exitCode": 0, "verifier": grade({4, 17}, {"ids": [4, 17]})}
            for name, owner in OWNERS.items()
        ],
    }


def lose_page(build):
    row = build["results"][0]
    row.update(passed=False, verifier=grade({4, 17}, {"count": 2, "ids": [4]}))
    build["passed"] = False


class ReleaseComparison(unittest.TestCase):
    def test_classifies_matched_paths_and_names_the_owner(self):
        before, after = report("baseline"), report("comparison")
        for old, new, label in [(True, True, "retained"), (True, False, "regression"),
                                (False, True, "newly passing"), (False, False, "gap")]:
            with self.subTest(label=label):
                left, right = deepcopy(before), deepcopy(after)
                if not old:
                    lose_page(left)
                if not new:
                    lose_page(right)
                rows = compare(left, right)["results"]
                self.assertEqual((rows[0]["owner"], rows[0]["outcome"]), ("honua-server", label))
                self.assertTrue(all(row["outcome"] == "retained" for row in rows[1:]))

    def test_refuses_unmatched_inputs(self):
        before = report("baseline")
        for field in ("case", "sourceSha256", "clients"):
            after = report("comparison")
            after[field] = "different"
            with self.subTest(field=field), self.assertRaises(ValueError):
                compare(before, after)
        for field in ("revision", "runningImageId"):
            after = report("comparison")
            after[field] = before[field]
            with self.subTest(field=field), self.assertRaises(ValueError):
                compare(before, after)
        after = report("comparison")
        after["results"][0]["role"] = "other role"
        with self.assertRaises(ValueError):
            compare(before, after)

    def test_rejects_incomplete_or_contradictory_evidence(self):
        before = report("baseline")
        for mutation in (
            lambda b: b["results"].pop(),
            lambda b: b["results"].append(b["results"][0]),
            lambda b: b["controls"].update(drop_last_page=True),
            lambda b: b["results"][0].update(exitCode=1),
            lambda b: b["results"][0]["verifier"].update(duplicates=1, missing=1),
            lambda b: b.update(passed=False),
        ):
            after = report("comparison")
            mutation(after)
            with self.assertRaises(ValueError):
                compare(before, after)


if __name__ == "__main__":
    unittest.main()
