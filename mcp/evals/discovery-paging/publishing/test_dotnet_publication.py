import json
from pathlib import Path
import tarfile
import tempfile
from unittest import TestCase

from direct import DOTNET_REVISION, DOTNET_VERSION, check_publication, verify_dotnet_program


class DotnetPublicationTests(TestCase):
    def test_requires_the_compiled_bundle_returned_by_the_build(self):
        with tempfile.TemporaryDirectory() as state:
            root = Path(state) / "publish"
            root.mkdir()
            program = root / "PublishLayer"
            program.write_bytes(b"test apphost")
            program.chmod(0o700)
            for name in ("PublishLayer.dll", "Honua.Sdk.Admin.dll", "PublishLayer.runtimeconfig.json"):
                (root / name).write_bytes(name.encode())
            deps = {"libraries": {f"Honua.Sdk.Admin/{DOTNET_VERSION}": {}}}
            program.with_suffix(".deps.json").write_text(json.dumps(deps))
            with tarfile.open(root.parent / "publish.tar.gz", "w:gz") as archive:
                archive.add(root, arcname=".")
            self.assertIn("Honua.Sdk.Admin.dll", verify_dotnet_program(program))
            (root / "Honua.Sdk.Admin.dll").write_bytes(b"stale assembly")
            with self.assertRaisesRegex(ValueError, "differs from the remote build"):
                verify_dotnet_program(program)

    def test_requires_an_exact_read_a_matching_receipt_and_the_pinned_sdk(self):
        pinned = f"{DOTNET_VERSION}+{DOTNET_REVISION}"
        for version, matches, exact, passed in (
            (pinned, True, True, True), (pinned, False, True, False),
            (pinned, True, False, False), (None, True, True, False),
            (DOTNET_VERSION, True, True, False),
            (f"{DOTNET_VERSION}+another-revision", True, True, False),
        ):
            with self.subTest(version=version, matches=matches, exact=exact):
                receipt = {"matches": matches, "versions": {"Honua.Sdk.Admin": version}}
                self.assertEqual(check_publication("dotnet", receipt, {"exact": exact})[1], passed)
