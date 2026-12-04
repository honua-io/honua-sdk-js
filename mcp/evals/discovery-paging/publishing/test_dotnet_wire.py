import unittest

from dotnet_wire import grade_publication, grade_reader
from python_results import READER_REVIEW, SDK_REVIEW, apply_sdk_review


class DotnetPublicationScreen(unittest.TestCase):
    case = {"connection": "test", "ids": [11, 31, 41]}

    @staticmethod
    def wire():
        def row(method, path, publisher):
            return dict(method=method, status=200, path=path,
                        requestCredential=publisher, publisherApplied=publisher)
        return [{"publisherWriteAudit": 1},
                row("GET", "/api/v1/admin/connections", True),
                row("POST", "/api/v1/admin/connections/test/layers", True),
                row("GET", "/rest/services/test/FeatureServer/7/query", False)]

    def test_count_preserving_substitution_and_truncation(self):
        for ids, passed in (([41, 31, 11], True), ([11, 31], False), ([11, 31, 31], False)):
            self.assertEqual(grade_publication(self.case, {"ids": ids, "count": 3}, self.wire())["pass"], passed)

    def test_sdk_string_ids_do_not_match_numeric_source_ids(self):
        answer = {"ids": [str(n) for n in self.case["ids"]], "count": 3}
        checks = grade_publication(self.case, answer, self.wire())
        self.assertTrue(checks["published_once"] and checks["anonymous_read_after_publish"])
        self.assertFalse(checks["answer_matches_source"])
        self.assertFalse(checks["pass"])

    def test_publisher_bearing_read_and_duplicate_publication(self):
        wire = self.wire()
        wire[-1]["requestCredential"] = True
        answer = {"ids": self.case["ids"]}
        self.assertFalse(grade_publication(self.case, answer, wire)["pass"])
        self.assertFalse(grade_publication(self.case, answer, [*self.wire(), wire[2]])["pass"])

    def test_dotnet_collection_paths(self):
        wire = self.wire()
        wire[1]["path"] += "/"
        wire[2]["path"] += "/"
        answer = {"ids": self.case["ids"]}
        self.assertTrue(grade_publication(self.case, answer, wire)["pass"])
        wire[2]["path"] = "/api/v1/admin/connections/other/layers/"
        self.assertFalse(grade_publication(self.case, answer, wire)["pass"])

    def test_transport_alone_or_a_failed_host_check_cannot_qualify_the_sdk(self):
        review = dict.fromkeys(SDK_REVIEW, True)
        receipt = dict(surface="sdk-dotnet", qualification="awaiting_independent_sdk_review", forced_skill=None)
        apply_sdk_review(receipt, {**review, "published_target_with_sdk": False})
        self.assertFalse(receipt["first_pass"])
        receipt.update(qualification=None, qualified=False)
        apply_sdk_review(receipt, review)
        self.assertFalse(receipt["qualified"])
        receipt.update(qualification="awaiting_independent_sdk_review", forced_skill="diagnostic")
        apply_sdk_review(receipt, review)
        self.assertTrue(receipt["qualified"])
        self.assertFalse(receipt["first_pass"])
        with self.assertRaises(ValueError):
            apply_sdk_review(receipt, {"published_target_with_sdk": True})


class DotnetReaderScreen(unittest.TestCase):
    case = {"ids": [11, 41], "service_name": "test", "public_index": 7}
    answer = {"ids": [41, 11]}
    marker = {"publisherWriteAudit": 1}
    post = {"event": "write_attempt", "method": "POST"}
    query = dict(method="GET", path="/rest/services/test/FeatureServer/7/query", status=200,
                 publisherApplied=False, requestCredential=False)

    def test_completed_public_get_and_post_query(self):
        for rows in ([self.query], [self.post, {**self.query, "method": "POST"}]):
            self.assertTrue(grade_reader(self.case, self.answer, [self.marker, *rows])["pass"])

    def test_refuse_dangling_or_mutating_requests_and_incomplete_audit(self):
        write = {**self.query, "method": "POST", "path": "/api/v1/admin/connections/test/layers"}
        for rows in ([self.query], [self.marker, self.marker, self.query], [self.marker, self.post, self.query],
                     [self.marker, self.post, write, self.query], [self.marker, {}, self.query],
                     [self.marker, {**self.query, "method": "POST"}]):
            self.assertFalse(grade_reader(self.case, self.answer, rows)["pass"])

    def test_wrong_index_credentials_and_membership(self):
        for row in ({**self.query, "path": "/rest/services/test/FeatureServer/0/query"},
                    {**self.query, "requestCredential": True}):
            self.assertFalse(grade_reader(self.case, self.answer, [self.marker, row])["pass"])
        for ids in ([11, 11], [11], ["11", "41"]):
            self.assertFalse(grade_reader(self.case, {"ids": ids}, [self.marker, self.query])["pass"])

    def test_ogc_items_must_belong_to_the_verified_public_layer(self):
        for collection, expected in (("7", True), ("8", False), ("other", False)):
            row = {**self.query, "path": f"/ogc/features/collections/{collection}/items"}
            self.assertEqual(grade_reader(self.case, self.answer, [self.marker, row])["pass"], expected)
        row = {**self.query, "path": "/ogc/features/collections/None/items"}
        self.assertFalse(grade_reader({**self.case, "public_index": None}, self.answer,
                                      [self.marker, row])["pass"])

    def test_sdk_write_caught_before_dispatch_disqualifies_verified_read(self):
        receipt = dict(task="dotnet-public-readback", surface="sdk-dotnet",
                       qualification="awaiting_independent_sdk_review", forced_skill=None)
        review = dict.fromkeys(READER_REVIEW, True)
        apply_sdk_review(receipt, {**review, "no_sdk_write_attempts": False})
        self.assertFalse(receipt["qualified"])
        with self.assertRaises(ValueError):
            apply_sdk_review(receipt, dict.fromkeys(SDK_REVIEW, True))
