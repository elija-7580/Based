# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Synthetic bundles and keys only. These tests cannot contact Apple."""
import os
from pathlib import Path
import plistlib
from subprocess import CompletedProcess
import sys
import tempfile
import unittest
import zipfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release
import source

TEAM = "TESTTEAM01"


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.dist = self.base / "dist"
        self.app = self.base / "Based.app"
        for folder, suffix in release.BUNDLES.items():
            bundle = self.app / folder
            bundle.mkdir(parents=True, exist_ok=True)
            (bundle / "binary").touch()
            (bundle / "Assets.car").touch()
            (bundle / "PrivacyInfo.xcprivacy").touch()
            (bundle / "Info.plist").write_bytes(plistlib.dumps({
                "CFBundleIdentifier": release.ROOT_ID + suffix, "CFBundleExecutable": "binary",
                "CFBundleVersion": "15", "CFBundleShortVersionString": "0.1.0",
                "CFBundleSupportedPlatforms": ["WatchOS" if folder.startswith("Watch/") else "iPhoneOS"],
                "NSMicrophoneUsageDescription": "Record", "WKApplication": True,
                "WKCompanionAppBundleIdentifier": release.ROOT_ID, "BasedAppGroup": release.GROUP,
            }))
        for destination in (self.dist, self.app / "dist"):
            destination.mkdir()
            for file in ("index.html", "based-sw.js", "workspace.wasm"):
                (destination / file).write_text("example")

    def test_source_archive_includes_project_sources_and_web_licenses(self):
        licenses = self.dist / "third-party-licenses.txt"
        licenses.write_bytes(b"Example licenses")
        archive = self.base / "Based-iOS.zip"
        with patch.object(source, "WEB", self.dist), patch("source.subprocess.run"):
            source.package(archive)
            with zipfile.ZipFile(archive) as project:
                self.assertEqual(project.read("Based-iOS/dist/third-party-licenses.txt"), licenses.read_bytes())
                for path in ("Activity/RecordingLiveActivity.swift", "Recording/RecordingActivity.swift"):
                    self.assertEqual(project.read("Based-iOS/" + path), (source.HERE / path).read_bytes())
            (self.dist / "notes.txt").touch()
            with self.assertRaisesRegex(ValueError, "Unexpected file"):
                source.package(archive)

    def test_all_bundles_and_web_assets_required(self):
        release.verify(self.app, "15", self.dist)
        (self.dist / "workspace.wasm").write_text("changed")
        with self.assertRaisesRegex(ValueError, "Bundled files"):
            release.verify(self.app, "15", self.dist)
        (self.app / "extra.appex").mkdir()
        with self.assertRaisesRegex(ValueError, "embedded bundle"):
            release.verify(self.app, "15", self.dist)

    def test_watch_companion_must_match(self):
        path = self.app / release.WATCH / "Info.plist"
        data = plistlib.loads(path.read_bytes())
        data["WKCompanionAppBundleIdentifier"] = "org.another.app"
        path.write_bytes(plistlib.dumps(data))
        with self.assertRaisesRegex(ValueError, "companion"):
            release.verify(self.app, "15", self.dist)

    @patch("release.subprocess.run")
    def test_signature_and_profiles_checked(self, run):
        def signing(command, **kwargs):
            bundle = Path(command[-1])
            is_profile = command[0] == "security"
            if is_profile:
                bundle = bundle.parent
            suffix = release.BUNDLES[str(bundle.relative_to(self.app))]
            values = {
                "com.apple.developer.team-identifier": TEAM,
                "application-identifier": TEAM + "." + release.ROOT_ID + suffix,
                "com.apple.security.application-groups": [release.GROUP],
                "beta-reports-active": True,
            }
            if is_profile:
                if suffix == ".share" and omit_group:
                    del values["com.apple.security.application-groups"]
                values = {"TeamIdentifier": [TEAM], "Entitlements": values}
                if wildcard and suffix.startswith(".watchkitapp"):
                    values["Entitlements"]["application-identifier"] = wildcard
                    if development:
                        values["ProvisionedDevices"] = ["test-device"]
                        values["Entitlements"]["get-task-allow"] = True
            return CompletedProcess(command, 0, plistlib.dumps(values))

        run.side_effect = signing
        omit_group = False
        development = True
        wildcard = TEAM + ".*"
        release.verify(self.app, "15", self.dist, TEAM)
        with self.assertRaisesRegex(ValueError, "provisioning identifier"):
            release.verify(self.app, "15", self.dist, TEAM, distribution=True)
        development = False
        with self.assertRaisesRegex(ValueError, "provisioning identifier"):
            release.verify(self.app, "15", self.dist, TEAM)
        development = True
        wildcard = "OTHERTEAM1.*"
        with self.assertRaisesRegex(ValueError, "provisioning identifier"):
            release.verify(self.app, "15", self.dist, TEAM)
        wildcard = None
        release.verify(self.app, "15", self.dist, TEAM, distribution=True)
        omit_group = True
        with self.assertRaisesRegex(ValueError, "missing the App Group"):
            release.verify(self.app, "15", self.dist, TEAM, distribution=True)

    def test_manual_profiles_are_target_specific_and_internal(self):
        profiles = {release.ROOT_ID + suffix: f"00000000-0000-0000-0000-{index:012d}"
                    for index, suffix in enumerate(release.BUNDLES.values())}
        identity = "F" * 40
        _, config = release.manual_signing(profiles, identity, self.base)
        lines = Path(config).read_text().splitlines()
        for name, profile in zip(["Based", "BasedShare", "BasedWatch", "BasedWatchComplication", "BasedActivity"], profiles.values()):
            self.assertIn(f"BASED_PROFILE_{name} = {profile}", lines)
        for upload in (False, True):
            result = release.options(TEAM, upload, profiles, identity)
            self.assertEqual(result["provisioningProfiles"], profiles)
            self.assertEqual(result["signingStyle"], "manual")
            self.assertEqual(result["signingCertificate"], identity)
            self.assertTrue(result["testFlightInternalTestingOnly"])
        profiles.pop(release.ROOT_ID)
        with self.assertRaisesRegex(ValueError, "Missing distribution profiles"):
            release.manual_signing(profiles, identity, self.base)

    def test_exports_are_internal_and_upload_explicit(self):
        self.assertEqual(release.options(TEAM, False)["destination"], "export")
        upload = release.options(TEAM, True)
        self.assertEqual(upload["destination"], "upload")
        self.assertTrue(upload["testFlightInternalTestingOnly"])
        self.assertFalse(upload["manageAppVersionAndBuildNumber"])
        with self.assertRaises(ValueError):
            release.build("publish", self.base)

    @patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}, clear=True)
    def test_missing_key_and_wrong_versions_are_refused(self):
        with self.assertRaisesRegex(ValueError, "credentials"):
            release.authentication(self.base)
        os.environ["APPLE_API_KEY"] = "test"
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            release.authentication(self.base)
        os.environ["BASED_IOS_BUILD"] = "2000.13.7.2"
        with self.assertRaisesRegex(ValueError, "Invalid"):
            release.build_version()


if __name__ == "__main__":
    unittest.main()
