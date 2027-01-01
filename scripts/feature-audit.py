# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Build a local evidence index with optional read-only GitHub comparison."""
import argparse
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs/features"
SOURCES = {".ts", ".tsx", ".mjs", ".js", ".kt", ".swift", ".rs", ".css", ".html"}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def inventory():
    for path in git("ls-files", "--", "apps", "packages").splitlines():
        if "/archive/" in path or path.startswith("apps/website/public/"):
            continue
        if Path(path).suffix not in SOURCES or not (ROOT / path).is_file():
            continue
        yield path


def entries(path, text):
    if re.search(r'/((androidT|t|UIT|T)ests?|e2e)/|\.(spec|test)\.|Tests?\.(swift|kt)', path):
        pattern = r'(?m)^\s*(?:test|it)(?:\.(?:skip|fixme|only))?\(\s*["\x27`]([^"\x27`\n]+)|(?:func|fun)\s+(test\w+)|@Test\s+(?:fun\s+)(\w+)'
        for match in re.finditer(pattern, text):
            yield "Prüffall", next(x for x in match.groups() if x)
        return
    patterns = []
    if path.startswith("packages/brain/src/"):
        patterns.append(("Werkzeug", r'\bspec:\s*\{\s*name:\s*"([^"]+)"'))
    if path.startswith("apps/web/src/"):
        patterns.append(("Einstellung", r'registerSettingsSection\(\{[^}]*?title:\s*"([^"]+)"'))
    if path.endswith(("/quickCommands.ts", "/sidebarNav.ts", "/slash.ts", "/tabs.ts", "/App.tsx")):
        patterns.append(("Bedienung", r'\blabel:\s*"([^"]+)"'))
    for kind, pattern in patterns:
        for match in re.finditer(pattern, text):
            yield kind, match.group(1)


def compare_github(backlog, expected):
    query = "repos/elija-7580/Based/issues?state=all&per_page=100"
    pages = json.loads(git_api(query))
    live = {str(i["number"]): i for page in pages for i in page if "pull_request" not in i}
    problems = []
    for number in sorted(set(live) | expected, key=int):
        if number not in expected:
            problems.append(f"Neu zuordnen: #{number} {live[number]['title']}")
        elif number not in live:
            problems.append(f"Auf GitHub nicht gefunden: #{number}")
        else:
            row = next(line for line in backlog.splitlines() if f"/issues/{number})" in line)
            if ("| Geschlossen |" in row) != (live[number]["state"] == "closed"):
                problems.append(f"Status aktualisieren: #{number}")
            if live[number]["title"].replace("|", "&#124;") not in row:
                problems.append(f"Titel aktualisieren: #{number}")
    if problems:
        raise SystemExit("\n".join(problems))
    print("GitHub-Titel, Status und Zuordnung stimmen überein.")


def git_api(query):
    return subprocess.check_output(
        ["gh", "api", "--paginate", "--slurp", query], cwd=ROOT, text=True
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Compare tracked paths with this Git revision")
    parser.add_argument("--index", type=Path, help="Local Markdown output outside the checkout")
    parser.add_argument("--github", action="store_true", help="Read current Based issue titles and states via gh")
    args = parser.parse_args()
    catalog = (DOC / "README.md").read_text()
    backlog = (DOC / "backlog.md").read_text()
    for path in re.findall(r'\]\((\.\./\.\./[^)]+)\)', catalog + backlog):
        if not (DOC / path).exists():
            raise SystemExit("Fehlender Beleg: " + path)
    for page in [catalog, backlog]:
        ids = re.findall(r'/issues/(\d+)\)', page)
        if not ids or len(ids) != len(set(ids)):
            raise SystemExit("Fehlende oder doppelte Issue-Zuordnung")
        if page == catalog:
            expected = set(ids)
        elif expected != set(ids):
            raise SystemExit("Zuordnung prüfen: " + str(sorted(expected ^ set(ids))))
    if args.github:
        compare_github(backlog, expected)
    paths = list(inventory())
    rows = []
    for path in paths:
        source = (ROOT / path).read_text(encoding="utf-8", errors="replace")
        rows.extend((kind, name, path) for kind, name in entries(path, source))
    print(f"{len(expected)} Issues, {len(paths)} Quelldateien, {len(rows)} statische Fundstellen")
    if args.base:
        base = git("rev-parse", "--verify", "--end-of-options", args.base + "^{commit}")
        changed = git("diff", "--name-only", base, "--", "apps", "packages").splitlines()
        new = git("ls-files", "--others", "--exclude-standard", "--", "apps", "packages").splitlines()
        for path in sorted(set(changed + new)):
            print("Abgleichen:", path)
    if args.index:
        output = args.index.resolve()
        if ROOT in output.parents or output.exists():
            raise SystemExit("Neue Ausgabedatei außerhalb des Repositories wählen")
        with output.open("x", encoding="utf-8") as file:
            print("# Based · Fundstellen bei", git("rev-parse", "--short", "HEAD"), file=file)
            print("\nArbeitskopie. Statische Treffer können bedingt, parametrisiert oder übersprungen sein. Keine Testergebnisse.", file=file)
            current = None
            for kind, name, path in sorted(rows):
                if current != kind:
                    print("\n##", kind, "\n", file=file)
                    current = kind
                print(f"- {name} · [{path}]({(ROOT / path).as_uri()})", file=file)
            print("\n## Dateien nach Modul\n", file=file)
            for path in paths:
                print(f"- [{path}]({(ROOT / path).as_uri()})", file=file)


if __name__ == "__main__":
    main()
