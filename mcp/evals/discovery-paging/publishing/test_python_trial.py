from contextlib import contextmanager
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import python_trial as trial
from python_results import public_attempt


class CleanupReceipts(unittest.TestCase):
    def exercise(self, failure):
        state = Path(self.enterContext(TemporaryDirectory()))
        private = state / "source"
        private.mkdir()
        usage = {"input_tokens": 73, "cached_input_tokens": 12, "output_tokens": 8}

        @contextmanager
        def credential():
            yield "test"
            if failure == "revoke":
                raise RuntimeError("synthetic revocation failure")

        @contextmanager
        def disposable(*args):
            yield SimpleNamespace(private=private, origin="loopback", connection="test",
                                  project="test", before={"controlCount": 181},
                                  credential=credential, proposals=list)
            if failure == "teardown":
                raise RuntimeError("synthetic teardown failure")

        def seat(*args, **kwargs):
            run = private / "runs/test"
            run.mkdir(parents=True)
            (run / "metrics.json").write_text(json.dumps(
                {"run": "test", "status": "exit_0", "usage": usage}))
            return SimpleNamespace(returncode=0)

        argv = ["python_trial.py", "development", "none", "--state", str(state),
                "--server-repo", str(state), "--slot", "0"]
        self.enterContext(patch.object(trial.sys, "argv", argv))
        self.enterContext(patch.object(trial, "disposable_source", disposable))
        self.enterContext(patch.object(trial.subprocess, "run", seat))
        self.enterContext(patch.object(trial, "verify_python_packages"))
        self.enterContext(patch.object(trial, "prepare_packages"))
        self.enterContext(patch.object(trial, "fresh_read", return_value={
            "published": True, "exact": True, "controlCount": 181, "public_index": 1}))
        self.enterContext(patch.object(trial, "grade_witness", return_value={"pass": True}))
        self.enterContext(patch.object(trial.os, "umask"))
        with self.assertRaisesRegex(RuntimeError, "synthetic .* failure"):
            trial.main()
        receipt_file, = state.glob("attempt-*.json")
        receipt = public_attempt(json.loads(receipt_file.read_bytes()))
        self.assertEqual(receipt["usage"], usage)
        self.assertEqual(receipt["seat_status"], "exit_0")
        self.assertEqual(receipt["status"], "host_error")
        self.assertFalse(receipt["qualified"])
        self.assertFalse(receipt["first_pass"])
        return receipt

    def test_revocation_preserves_finished_seat_usage(self):
        self.assertIsNone(self.exercise("revoke")["public_checks"])

    def test_teardown_invalidates_provisional_success(self):
        receipt = self.exercise("teardown")
        self.assertTrue(all(receipt["public_checks"].values()))
        self.assertTrue(receipt["sdk_checks"]["pass"])
