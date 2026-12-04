from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from direct import check_publication
from python_publication import read_public, receipt_matches


class PythonPublicationTests(TestCase):
    def test_receipt_binds_the_source_and_key(self):
        fields = dict(enabled=True, service_name="surveys", table="marks", layer_name="Marks",
                      schema="public", primary_key="id")
        target = SimpleNamespace(**fields)
        self.assertTrue(receipt_matches(SimpleNamespace(**fields), target))
        for field, other in (("schema", "staging"), ("primary_key", "old_id")):
            with self.subTest(field=field):
                self.assertFalse(receipt_matches(SimpleNamespace(**{**fields, field: other}), target))

    def verdict(self, layers, ids, receipt_matches=True):
        replies = [(200, {"layers": layers}), (200, {"count": 181}), (200, {"objectIds": ids})]
        with patch("python_publication.PublicReader") as factory:
            reader = factory.return_value
            reader.get.side_effect = replies
            result = read_public("http://localhost", "development")
        _, passed = check_publication("python", {"matches": receipt_matches}, result)
        return passed

    def test_typed_receipt_and_exact_members(self):
        target = [{"id": 99, "name": "Transect marks"}]
        expected = [51, 31, 11]
        self.assertTrue(self.verdict(target, expected))
        self.assertFalse(self.verdict(target, expected, receipt_matches=False))
        self.assertFalse(self.verdict([], expected))
        for ids in ([11, 31], [11, 31, 31], [11, 31, 21]):
            with self.subTest(ids=ids):
                self.assertFalse(self.verdict(target, ids))
