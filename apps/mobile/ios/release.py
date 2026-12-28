#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Build and verify the components of Based (app, share, activity, watch app and complication). Upload only with the testflight action."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT_ID = "com.friedrich-ulrich.based.next"
GROUP = "group." + ROOT_ID
WATCH = "Watch/BasedWatch.app"
BUNDLES = {
    ".": "",
    "PlugIns/BasedShare.appex": ".share",
    WATCH: ".watchkitapp",
    WATCH + "/PlugIns/BasedWatchComplication.appex": ".watchkitapp.widget",
    # Live Activity of a running voice note. Last, so the profile numbers of the other targets stay as they were.
    "PlugIns/BasedActivity.appex": ".activity",
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def build_version():
    # A date and time valid as Apple's three-component CFBundleVersion (4.2.2).
    now = datetime.datetime.now(datetime.timezone.utc)
    day = (now.date() - datetime.date(2021, 1, 1)).days
    version = os.environ.get("BASED_IOS_BUILD", f"{day}.{now.hour}.{now.minute}")
    check(re.fullmatch(r"[1-9][0-9]{0,3}(?:\.[0-9]{1,2}){0,2}", version), "Invalid BASED_IOS_BUILD.")
    return version


def team_id():
    team = os.environ.get("APPLE_DEVELOPMENT_TEAM")
    if not team:
        identity = os.environ.get("APPLE_SIGNING_IDENTITY")
        if not identity:
            identity = subprocess.check_output(["security", "find-identity", "-v", "-p", "codesigning"], text=True)
        found = set(re.findall(r"Developer ID Application: [^\n]+?\(([A-Z0-9]{10})\)", identity))
        check(len(found) == 1, "Choose your Apple Developer Program team with APPLE_DEVELOPMENT_TEAM.")
        team = found.pop()
    check(re.fullmatch(r"[A-Z0-9]{10}", team), "Unexpected Apple team identifier.")
    return team


def authentication(temp):
    path = os.environ.get("APPLE_API_KEY_PATH")
    content = os.environ.pop("APPLE_API_KEY_P8", None)
    key = os.environ.get("APPLE_API_KEY")
    issuer = os.environ.get("APPLE_API_ISSUER")
    if not any([path, content, key, issuer]):
        check(not os.environ.get("GITHUB_ACTIONS"), "Missing App Store Connect credentials.")
        return []
    check(key and issuer and (path or content), "Incomplete App Store Connect credentials.")
    if content:
        path = temp / "distribution.p8"
        with path.open("x", encoding="ascii") as key_file:
            path.chmod(0o600)
            key_file.write(content.strip() + "\n")
    path = Path(path).expanduser().resolve()
    check(path.is_file(), "App Store Connect API key file is missing.")
    return ["-authenticationKeyPath", str(path), "-authenticationKeyID", key, "-authenticationKeyIssuerID", issuer]


def web_manifest(directory):
    files = {}
    for path in directory.rglob("*"):
        check(not path.is_symlink(), "The web build must not contain links.")
        if path.is_file() and path.name != ".DS_Store":
            files[path.relative_to(directory)] = hashlib.sha256(path.read_bytes()).digest()
    check(Path("index.html") in files and Path("based-sw.js") in files, "Missing web application.")
    return files


def verify(app, version, dist, team=None, distribution=False):
    check(team or not distribution, "Distribution checks require a signing team.")
    found = {str(p.relative_to(app)) for p in app.rglob("*") if p.suffix in (".app", ".appex") and p.is_dir()}
    check(found == set(BUNDLES) - {"."}, "Unexpected or missing embedded bundle.")
    for folder, suffix in BUNDLES.items():
        path = app / folder
        info = plistlib.loads((path / "Info.plist").read_bytes())
        identifier = ROOT_ID + suffix
        check(info.get("CFBundleIdentifier") == identifier, f"Wrong bundle ID in {folder}.")
        check(info.get("CFBundleVersion") == version and info.get("CFBundleShortVersionString") == "0.1.0",
              f"Version mismatch in {folder}.")
        platform = "WatchOS" if folder.startswith("Watch/") else "iPhoneOS"
        check(info.get("CFBundleSupportedPlatforms") == [platform], f"Unexpected platform in {folder}.")
        check((path / info["CFBundleExecutable"]).is_file(), f"Missing executable in {folder}.")
        if folder in (".", WATCH):
            check((path / "Assets.car").is_file(), f"Missing compiled assets in {folder}.")
            check(info.get("NSMicrophoneUsageDescription"), f"Missing microphone declaration in {folder}.")
            check((path / "PrivacyInfo.xcprivacy").exists(), f"Missing privacy manifest in {folder}.")
        if folder == WATCH:
            check(info.get("WKCompanionAppBundleIdentifier") == ROOT_ID and info.get("WKApplication"),
                  "Watch companion identifier mismatch.")
        if suffix in ("", ".share"):
            check(info.get("BasedAppGroup") == GROUP, f"Wrong App Group in {folder}.")
        if not team:
            continue
        signature = subprocess.run(["codesign", "--verify", "--strict", "--deep", str(path)], capture_output=True)
        check(signature.returncode == 0, f"Invalid signature in {folder}. Check the signing identity in Xcode.")
        raw = subprocess.run(["codesign", "-d", "--entitlements", "-", "--xml", str(path)], capture_output=True)
        check(raw.returncode == 0 and raw.stdout, f"Missing signed entitlements in {folder}.")
        ent = plistlib.loads(raw.stdout)
        check(ent.get("com.apple.developer.team-identifier") == team, f"Team mismatch in {folder}.")
        check(ent.get("application-identifier", "").split(".", 1)[-1] == identifier,
              f"Unexpected application identifier in {folder}.")
        if suffix in ("", ".share"):
            check(GROUP in ent.get("com.apple.security.application-groups", []),
                  f"Missing signed App Group in {folder}.")
        provision = subprocess.run(["security", "cms", "-D", "-i", str(path / "embedded.mobileprovision")],
                                   capture_output=True)
        check(provision.returncode == 0, f"Missing provisioning profile for {folder}.")
        profile = plistlib.loads(provision.stdout)
        check(team in profile.get("TeamIdentifier", []), f"Unexpected provisioning team in {folder}.")
        allowed = profile.get("Entitlements", {})
        # Xcode may pick the team's development wildcard for the Watch targets only.
        # Keep the signed bundle identifier exact and require explicit profiles for every IPA.
        watch_development = (not distribution and folder.startswith("Watch/")
                             and profile.get("ProvisionedDevices") and allowed.get("get-task-allow") is True
                             and allowed.get("application-identifier") == team + ".*"
                             and ent.get("application-identifier") == team + "." + identifier)
        check(watch_development or allowed.get("application-identifier") == ent.get("application-identifier"),
              f"Unexpected provisioning identifier in {folder}.")
        if suffix in ("", ".share"):
            check(GROUP in allowed.get("com.apple.security.application-groups", []),
                  f"Profile for {folder} is missing the App Group.")
        if distribution:
            check(not ent.get("get-task-allow") and not profile.get("ProvisionedDevices")
                  and not profile.get("ProvisionsAllDevices") and allowed.get("beta-reports-active"),
                  f"Missing App Store provisioning for {folder}.")
    check(web_manifest(app / "dist") == web_manifest(dist), "Bundled files do not match the reviewed web build.")
    print(f"Verified all {len(BUNDLES)} bundles for Based 0.1.0 ({version}).")


def manual_signing(profiles, identity, scratch):
    check(re.fullmatch("[A-F0-9]{40}", identity), "Unexpected distribution certificate.")
    check(set(profiles) == {ROOT_ID + suffix for suffix in BUNDLES.values()}, "Missing distribution profiles.")
    lines = ["CODE_SIGN_STYLE = Manual", "CODE_SIGN_IDENTITY = Apple Distribution",
             "PROVISIONING_PROFILE_SPECIFIER = $(BASED_PROFILE_$(TARGET_NAME))"]
    for folder, suffix in BUNDLES.items():
        target = "Based" if folder == "." else Path(folder).stem
        uuid = profiles[ROOT_ID + suffix]
        check(re.fullmatch("[A-Fa-f0-9-]{36}", uuid), "Invalid profile UUID.")
        lines.append(f"BASED_PROFILE_{target} = {uuid}")
    path = scratch / "distribution.xcconfig"
    path.write_text("\n".join(lines) + "\n")
    return ["-xcconfig", str(path)]


def options(team, upload, profiles=None, identity=None):
    # Never submit for review, change testers, create a store version or enable external distribution.
    result = {"method": "app-store-connect", "destination": "upload" if upload else "export",
              "signingStyle": "automatic", "teamID": team, "testFlightInternalTestingOnly": True,
              "manageAppVersionAndBuildNumber": False, "uploadSymbols": True}
    if profiles:
        result.update(signingStyle="manual", signingCertificate=identity, provisioningProfiles=profiles)
    return result


def build(action, output):
    check(action in ("unsigned", "export", "testflight"), "Unknown release action.")
    os.umask(0o077)
    signed = action != "unsigned"
    version = build_version()
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    dist = HERE / "dist" if (HERE / "dist").is_dir() else HERE.parent.parent / "web/dist"
    check((dist / "index.html").exists() and (HERE / "Based.xcodeproj").is_dir(),
          "First build the web app and generate the Xcode project.")
    archive = output / f"Based-{version}.xcarchive"
    check(not archive.exists(), "That build already exists. Choose another BASED_IOS_BUILD or wait one minute.")
    with tempfile.TemporaryDirectory(prefix="based-signing-") as tmp:
        scratch = Path(tmp)
        auth = authentication(scratch) if signed else []
        team = team_id() if signed else None
        access = ["-allowProvisioningUpdates", *auth] if signed else []
        signing = [f"DEVELOPMENT_TEAM={team}", "CODE_SIGN_STYLE=Automatic"] if team else [
            "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO"]

        profiles = json.loads(os.environ["IOS_PROFILES"]) if team and "IOS_PROFILES" in os.environ else None
        identity = os.environ.get("IOS_SIGN_IDENTITY", "")
        if profiles is not None:
            signing = [f"DEVELOPMENT_TEAM={team}", *manual_signing(profiles, identity, scratch)]
        elif team and os.environ.get("GITHUB_ACTIONS"):
            raise ValueError("Missing runner distribution profiles.")

        def xcode(phase, *args):
            # Build logs can include Apple account identifiers. Never stream them into Actions.
            log = output / f"{phase}-{version}.log"
            # Apple's rsync passes -E to a second rsync located via PATH. Homebrew's
            # rsync interprets that option differently and Xcode reports "Copy failed".
            env = os.environ.copy()
            env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:" + env.get("PATH", "")
            with log.open("xb") as stream:
                result = subprocess.run(["xcodebuild", "-quiet", *args], cwd=HERE,
                                        stdout=stream, stderr=subprocess.STDOUT, env=env)
            if result.returncode:
                detail = log.read_text(errors="replace")
                category = "Check Xcode and the project."
                for keyword, hint in [("No Accounts", "Xcode cannot access the developer account. Check Xcode Settings → Accounts and the keychain."),
                                      ("Invalid credentials", "Xcode cannot authenticate the selected developer account."),
                                      ("Invalid Signature", "App Store Connect rejected the signature."),
                                      ("doesn't include signing certificate", "Profile and certificate do not match."),
                                      ("doesn't support", "Provisioning profile does not support a required capability."),
                                      ("No signing certificate", "Distribution identity not found in the runner keychain."),
                                      ("No profiles for", "An explicit profile is missing."),
                                      ("requires a provisioning profile", "Missing profile assignment for one of the targets."),
                                      ("invalid entitlements", "Check distribution entitlements."),
                                      ("profile", "Check profiles, the App Group and all identifiers."),
                                      ("designated Requirement", "Check the distribution identity and certificate name encoding."),
                                      ("duplicate", "Choose a new BASED_IOS_BUILD.")]:
                    if keyword in detail:
                        category = hint
                        break
                # Only the compiler's own lines: the rest of the log can hold signing details and stays on the runner.
                for line in dict.fromkeys(re.findall(r"[^/\n]+\.swift:\d+:\d+: error: .*", detail)):
                    print(line, file=sys.stderr)
                raise ValueError(f"{phase} failed ({result.returncode}). {category} Log file: {log.name}")
        print(f"Archiving Based 0.1.0 ({version})…", flush=True)
        xcode("archive", "-project", "Based.xcodeproj", "-scheme", "Based", "-configuration", "Release",
              "-destination", "generic/platform=iOS", "-derivedDataPath", str(output / "DerivedData"),
              "-archivePath", str(archive), *([] if profiles else access), *signing, "COMPILER_INDEX_STORE_ENABLE=NO",
              f"CURRENT_PROJECT_VERSION={version}", "archive")
        app = archive / "Products/Applications/Based.app"
        verify(app, version, dist, team)
        if not signed:
            print("Unsigned archive only. No upload.")
            return
        for phase in (["export", "upload"] if action == "testflight" else ["export"]):
            plist = scratch / "options.plist"
            plist.write_bytes(plistlib.dumps(options(team, phase == "upload", profiles, identity)))
            destination = output / f"{phase}-{version}"
            xcode(phase, "-exportArchive", "-archivePath", str(archive), "-exportOptionsPlist", str(plist),
                  "-exportPath", str(destination), *([] if profiles and phase == "export" else access))
            if phase == "export":
                ipa, = destination.glob("*.ipa")
                subprocess.run(["ditto", "-xk", str(ipa), str(scratch / "ipa")], check=True)
                verify(scratch / "ipa/Payload/Based.app", version, dist, team, distribution=True)
                print("Verified local export, SHA-256 " + hashlib.sha256(ipa.read_bytes()).hexdigest(), flush=True)
            else:
                print(f"Upload to internal TestFlight completed for build {version}. Check processing in App Store Connect.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("unsigned", "export", "testflight"))
    parser.add_argument("--out", type=Path, default=HERE / ".build/release")
    args = parser.parse_args()
    try:
        build(args.action, args.out)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc) if not isinstance(exc, subprocess.CalledProcessError) else "Release tool failed.")
