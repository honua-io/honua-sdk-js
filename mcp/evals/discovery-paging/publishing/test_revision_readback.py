from unittest import TestCase, main
from urllib.parse import parse_qs, urlsplit

from revision_readback import verify


CASE = {"service": "survey", "where": "active = 1", "original_name": "Survey",
        "replacement_name": "Survey corrected", "original_index": 3,
        "original_ids": [11, 31, 51], "replacement_ids": [11, 21, 51]}
OLD = {"id": 3, "name": "Survey"}
NEW = {"id": 7, "name": "Survey corrected"}
RETIRED = {"error": {"code": 404, "details": ["Service layer was not found."]}}


class RevisionReadbackTests(TestCase):
    def setUp(self):
        self.layers = [NEW]
        self.bookmark = (200, RETIRED)
        self.replacement = (200, {"objectIds": [51, 21, 11]})

    def read(self, url):
        path = urlsplit(url)
        base = "/rest/services/survey/FeatureServer"
        if path.path == base:
            self.assertEqual(parse_qs(path.query), {"f": ["json"]})
            return 200, {"layers": self.layers}
        self.assertEqual(parse_qs(path.query), {"f": ["json"], "where": ["active = 1"],
                                                "returnIdsOnly": ["true"]})
        return {base + "/3/query": self.bookmark, base + "/7/query": self.replacement}[path.path]

    def withdrawn(self):
        return verify(CASE, self.read, 7)["public_readback_pass"]

    def test_original_only_reopens_registered_bookmark(self):
        self.layers = [OLD]
        self.bookmark = (200, {"objectIds": CASE["original_ids"]})
        self.assertTrue(verify(CASE, self.read)["public_readback_pass"])
        self.bookmark = self.replacement
        self.assertFalse(verify(CASE, self.read)["public_readback_pass"])

    def test_withdrawal_reopens_both_bookmarks(self):
        for status in (200, 404):
            with self.subTest(status=status):
                self.bookmark = (status, RETIRED)
                self.assertTrue(self.withdrawn())

    def test_queryable_or_unconfirmed_withdrawal(self):
        for reply in [(200, {"objectIds": CASE["original_ids"]}), (200, {"objectIds": []}),
                      (403, RETIRED), (500, RETIRED), (404, {}),
                      (404, {"error": {"code": 404, "details": ["Service was not found."]}})]:
            with self.subTest(reply=reply):
                self.bookmark = reply
                self.assertFalse(self.withdrawn())

    def test_incorrect_revision_with_right_count(self):
        for ids in [CASE["original_ids"], [11, 21, 21], [1, 2, 3]]:
            with self.subTest(ids=ids):
                self.replacement = (200, {"objectIds": ids})
                self.assertFalse(self.withdrawn())

    def test_ambiguous_absent_or_mismatched_catalog(self):
        for layers in [[OLD, NEW], [], [NEW, {**NEW, "id": 9}], [{**NEW, "id": 9}],
                       [NEW, {**OLD, "name": "Earlier survey"}]]:
            with self.subTest(layers=layers):
                self.layers = layers
                self.assertFalse(self.withdrawn())

    def test_incomplete_or_contradictory_read(self):
        for detail in [{"exceededTransferLimit": True}, {"error": {"code": 404}}]:
            self.replacement = (200, {"objectIds": CASE["replacement_ids"], **detail})
            self.assertFalse(self.withdrawn())


if __name__ == "__main__":
    main()
