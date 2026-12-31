#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Package a relocatable Xcode project and the current, compiled web application."""
from pathlib import Path
from tempfile import TemporaryDirectory
import re
import shutil
import subprocess
import sys
import zipfile

HERE = Path(__file__).resolve().parent
APPS = HERE.parent.parent
WEB = APPS / "web/dist"
WATCH = APPS / "watch"
WEB_TYPES = {".css", ".html", ".js", ".mjs", ".svg", ".png", ".webmanifest", ".woff", ".woff2",
             ".ttf", ".otf", ".wasm", ".json", ".jpg", ".webp", ".ico", ".avif", ".gif", ".jpeg"}
NATIVE_TYPES = {".swift", ".plist", ".xcprivacy", ".entitlements", ".png", ".json"}
PRIVATE = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|(?:bdo_|bdp_)[A-Za-z0-9_-]{32,}")


def copy_folder(src: Path, target: Path, allowed: set[str]) -> None:
    for path in sorted(src.rglob("*")):
        relative = path.relative_to(src)
        if path.is_symlink():
            raise ValueError(f"Symlink not permitted: {relative}")
        if path.is_dir() or path.name == ".DS_Store":
            continue
        # Emitted at the web root by apps/web/scripts/third-party-licenses.ts.
        licenses = src == WEB and relative == Path("third-party-licenses.txt")
        if (path.suffix.lower() not in allowed and not licenses) or any(part.startswith(".") for part in relative.parts):
            raise ValueError(f"Unexpected file in release: {relative}")
        if PRIVATE.search(path.read_bytes()):
            raise ValueError(f"Potential private material in {relative}")
        dest = target / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)


def package(archive: Path) -> None:
    if not (WEB / "index.html").is_file():
        raise SystemExit("Build apps/web first.")
    subprocess.run(["./generate.sh"], cwd=HERE, check=True)
    with TemporaryDirectory() as temp:
        root = Path(temp) / "Based-iOS"
        copy_folder(HERE / "Migration", root / "Migration", {".js", ".html"})
        for folder in ("App", "Share", "Shared", "Activity", "Recording"):
            copy_folder(HERE / folder, root / folder, NATIVE_TYPES)
        for folder in ("App", "Shared", "Complication"):
            copy_folder(WATCH / folder, root / "Watch" / folder, NATIVE_TYPES)
        copy_folder(WEB, root / "dist", WEB_TYPES)
        shutil.copyfile(WATCH / "project.yml", root / "Watch/project.yml")
        shutil.copyfile(HERE / "README.md", root / "README.md")
        shutil.copyfile(HERE / "release.py", root / "release.py")
        shutil.copyfile(APPS.parent / "LICENSE", root / "LICENSE")
        shutil.copyfile(APPS.parent / "docs/transcript-exchange.md", root / "Transkripte.md")
        project = (HERE / "project.yml").read_text().replace("../../watch/", "Watch/").replace("../../web/dist", "dist")
        (root / "project.yml").write_text(project)
        subprocess.run(["xcodegen", "generate"], check=True, cwd=root)
        archive.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive, "w") as output:
            for path in sorted(root.rglob("*")):
                if path.is_file():
                    item = zipfile.ZipInfo(path.relative_to(temp).as_posix())
                    item.external_attr = 0o100644 << 16
                    output.writestr(item, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    print(f"Standalone Xcode project: {archive}")


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].endswith(".zip"):
        raise SystemExit("Usage: python3 ios/source.py /absolute/path/Based-iOS.zip")
    package(Path(sys.argv[1]).resolve())
