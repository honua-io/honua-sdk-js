import unittest

from dotnet_wire import grade_publication
from python_results import SDK_REVIEW, apply_sdk_review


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
