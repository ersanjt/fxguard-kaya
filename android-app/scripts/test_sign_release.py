"""Guard against accidentally replacing the incompatible legacy application."""
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("sign_release", ROOT / "scripts/sign-release.py")
SIGNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SIGNER)
IDENTITY = json.loads((ROOT / "release-identity.json").read_text())


class ReleaseIdentityTests(unittest.TestCase):
    def test_legacy_package_rejected_even_with_newer_version(self):
        with self.assertRaises(RuntimeError):
            SIGNER.validate_package({"applicationId": IDENTITY["legacyApplicationId"], "versionCode": 999}, IDENTITY)

    def test_unrelated_package_rejected(self):
        with self.assertRaises(RuntimeError):
            SIGNER.validate_package({"applicationId": "com.example.other", "versionCode": 999}, IDENTITY)

    def test_pre_migration_version_rejected(self):
        with self.assertRaises(RuntimeError):
            SIGNER.validate_package({"applicationId": IDENTITY["applicationId"], "versionCode": 2}, IDENTITY)

    def test_first_and_future_versions_keep_same_identity(self):
        for code in [3, 4, 100]:
            SIGNER.validate_package({"applicationId": IDENTITY["applicationId"], "versionCode": code}, IDENTITY)


if __name__ == "__main__":
    unittest.main()
