"""Controls for a count-preserving swap and a correction that preserves membership."""
import copy
import unittest

from field import expected_rows, readback
from grade import grade


class FieldCorrectionTests(unittest.TestCase):
    source = {21: None, 35: "inspected", 78: "", 88: None, 94: "inspected"}

    @staticmethod
    def features(notes):
        return [{"attributes": {"objectid": identifier, "inspection_note": note},
                 "geometry": {"x": -157 + (identifier % 50) / 1000,
                              "y": 21 + (identifier % 70) / 1000}}
                for identifier, note in notes.items()]

    def test_swap_with_unchanged_total(self):
        updated = {**self.source, 21: "Inspected at the pier", 35: None}
        self.assertEqual(expected_rows(self.source, 1), updated)
        expected = {35, 88}
        self.assertTrue(grade(expected, {"ids": [35, 88]})["pass"])
        for values in ([21, 88], [35, 35], [35]):
            with self.subTest(values=values):
                self.assertFalse(grade(expected, {"count": 2, "ids": values})["pass"])
        self.assertFalse(readback(updated, self.features(self.source))["pass"])

    def test_decision_preserving_correction_requires_readback(self):
        before = expected_rows(self.source, 1)
        after = expected_rows(self.source, 2)
        self.assertEqual(after, {**before, 78: "Checked by field crew"})
        self.assertEqual({i for i, v in before.items() if v is None},
                         {i for i, v in after.items() if v is None})
        self.assertFalse(readback(after, self.features(before))["pass"])
        rows = self.features(after)
        self.assertTrue(readback(after, rows)["pass"])
        for field, key, value in (("geometry", "x", 0), ("attributes", "inspection_note", "")):
            changed = copy.deepcopy(rows)
            changed[-1][field][key] = value
            self.assertFalse(readback(after, changed)["pass"])
        self.assertFalse(readback(after, rows[:-1])["pass"])
        self.assertFalse(readback(after, [*rows[:-1], rows[0]])["pass"])


if __name__ == "__main__":
    unittest.main()
