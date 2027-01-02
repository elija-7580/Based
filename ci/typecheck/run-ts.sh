#!/usr/bin/env bash
# BSD-147: Prüfungen für den TypeScript-Stack (ADR 0011). Läuft unter Linux ohne Mac.
#   usage: ci/typecheck/run-ts.sh [--fast [--e2e-area <muster>] | --e2e | --e2e-area <muster>]
#   (ohne Option)       typecheck, lint, Unit-Tests in beiden Datenformaten (inkl. Fixture-Runner)
#   --fast              wie der CI-Job ts-fast (BSD-322): dazu Playwright-Smoke (@smoke, nur Chromium) und der
#                       Beta-Build-Durchgang (e2e/beta-*, BASED_CHANNEL=beta, BSD-612) – der Merge-Check
#   --e2e-area <muster> dazu nur die Playwright-Specs, deren Dateiname auf <muster> passt (sonst: Titel per --grep),
#                       beide Browser, z. B. --e2e-area editor  oder  --e2e-area "database-(views|create)"
#   --e2e               dazu der volle Playwright-Lauf (WebKit + Chromium, inkl. @perf mit den lokalen Schwellen)
#   Browser vorher mit `pnpm --filter @based/web exec playwright install --with-deps chromium webkit` holen.
#   Mehrere Arbeitsordner auf einer Maschine: BASED_E2E_PORT=<port> setzen (höchstens 38000). Unit- und
#   Browser-Tests warten, bis der Durchgang eines anderen Ordners fertig ist (BASED_GATE_SLOT=off schaltet das ab).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
# Browser-Tests leiten eigene Server-Ports ab, bis zu BASED_E2E_PORT + 27 506. Über 65 535 startet kein Server, und der
# Test meldet nur eine abgelaufene Frist. Deshalb hier gleich abbrechen.
E2E_PORT_MAX=38000
if [[ -n "${BASED_E2E_PORT:-}" ]] && ! { [[ "$BASED_E2E_PORT" =~ ^[1-9][0-9]{3,4}$ ]] && (( BASED_E2E_PORT <= E2E_PORT_MAX )); }; then
  echo "BASED_E2E_PORT=$BASED_E2E_PORT geht nicht: eine Zahl von 1000 bis $E2E_PORT_MAX wählen" >&2
  exit 2
fi
mode="${1:-}"
area=""
case "$mode" in
  ""|--e2e) ;;
  --fast)
    if (( $# > 1 )); then
      [[ "$2" == --e2e-area && $# == 3 ]] || { echo "usage: --fast [--e2e-area <muster>]" >&2; exit 2; }
      area="${3:?--e2e-area braucht ein Muster}"
    fi ;;
  --e2e-area) area="${2:?--e2e-area braucht ein Muster}" ;;
  *) echo "unbekannte Option: $mode (erlaubt: --fast, --e2e, --e2e-area <muster>)" >&2; exit 2 ;;
esac
# pnpm und Node 22 wie in der CI, auch wenn die Maschine beides nicht hat. Mit neuerem Node scheitern Web- und Website-Tests.
tool_env="$(scripts/pnpm.sh --env)"
eval "$tool_env"
node --test ci/pnpm-sh.test.mjs
pnpm install --frozen-lockfile
# Die Update- und Release-Tests führen Linux-Skripte aus (u. a. stat -c, date -d und flock).
# Unter macOS die Homebrew-Werkzeuge nur für diese Testphase vorziehen.
test_path="$PATH"
if [[ "$OSTYPE" == darwin* ]] && brew_prefix="$(brew --prefix 2>/dev/null)"; then
  test_path="$brew_prefix/opt/coreutils/libexec/gnubin:$brew_prefix/opt/flock/bin:$brew_prefix/opt/curl/bin:$PATH"
fi
source ci/typecheck/gate-slot.sh
# Typen und die übrigen schnellen Prüfungen laufen in zwei Spuren nebeneinander. Beide laufen zu Ende: ein Durchgang
# nennt alle Fehler dieser Stufe, nicht nur den ersten.
types() { pnpm -r --no-sort --no-bail --workspace-concurrency=4 typecheck; }
guards() {
  local failed=0
  pnpm lint || failed=1
  # BSD-348: Design-Wächter (kein neues <button>, kein direkter Astryx-Import, keine festen px; Bestand darf nur schrumpfen)
  PATH="$test_path" node --test ci/design-guard.test.mjs ci/language-guard.test.mjs ci/ci-template.test.mjs ci/deps-audit.test.mjs ci/update-scripts.test.mjs ci/release.test.mjs ci/server-package.test.mjs ci/css-speed.test.mjs ci/e2e-shard.test.mjs ci/e2e-theme-split.test.mjs ci/gate-slot.test.mjs scripts/handwriting/score.test.mjs || failed=1
  node ci/design-guard.mjs --base origin/main || failed=1
  return "$failed"
}
types_log="$(mktemp "${TMPDIR:-/tmp}/based-types.XXXXXX")"
types >"$types_log" 2>&1 & types_pid=$!
trap 'kill "$types_pid" 2>/dev/null || true; rm -f "$types_log"; gate_slot_release' EXIT
static_failed=0
guards || { echo "FEHLER: Lint, CI-Skripte oder Design-Wächter (siehe oben)" >&2; static_failed=1; }
types_failed=0
wait "$types_pid" || types_failed=1
cat "$types_log"
(( types_failed == 0 )) || { echo "FEHLER: typecheck (siehe oben)" >&2; static_failed=1; }
(( static_failed == 0 )) || exit 1
# Ab hier wird es schwer. Je Maschine ein Durchgang: mehrere Arbeitsordner zugleich bremsen sich sonst gegenseitig aus.
gate_slot_take
# Wie in der CI ein gemeinsamer Vorrat an Prozessen für alle Pakete. Die Hälfte der Kerne lässt Platz für parallele
# Arbeitsordner; VITEST_MAX_WORKERS geht vor.
if [[ -z "${VITEST_MAX_WORKERS:-}" ]]; then
  cores="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"
  export VITEST_MAX_WORKERS=$(( cores > 5 ? cores / 2 : 2 ))
fi
# Mehr Platz für kurzlebige Objekte in großen Fixtures. Explizite V8-Optionen gehen vor.
if [[ "${NODE_OPTIONS:-}" != *max-semi-space-size* ]]; then
  export NODE_OPTIONS="${NODE_OPTIONS:-} --max-semi-space-size=64"
fi
# test:unit sind alle Vitest-Pakete, test:node die Tests mit node --test (Desktop, Mobile, Website).
pnpm test:unit
pnpm test:node
# BSD-30: dieselben Tests noch einmal im neuen Format (Spalten als eigene Records).
BASED_PROPERTY_RECORDS=1 pnpm test:unit
BASED_PROPERTY_RECORDS=1 pnpm test:node
# ADR 0017 Stufe B: Kern, Sync, Web-Worker und Server noch einmal mit Laden nach Bedarf (Gerüst im Speicher, Inhalt aus der Datei).
BASED_LAZY_STORE=1 pnpm test:unit --project @based/core --project @based/sync --project @based/web --project @based/server
pw() { CI=1 pnpm --filter @based/web exec playwright test --trace off "$@"; }
case "$mode" in
  --fast)
    pw --project=chromium --grep @smoke
    # BSD-612: Durchgang im Beta-Build (e2e/beta-*), eigener Build auf eigenem Port (Smoke-Port + 6)
    BASED_CHANNEL=beta BASED_E2E_PORT=$(( ${BASED_E2E_PORT:-4173} + 6 )) pw --project=chromium e2e/beta- ;;
  --e2e) CI=1 pnpm --filter @based/web e2e ;;
esac
# In Kombination mit --fast alle Browserprüfungen anschließen. Nur den gemeinsamen
# Vorlauf aus Installation, Typen, Lint und allen Testvarianten einmal ausführen.
if [[ -n "$area" ]]; then
  if ls apps/web/e2e | grep -E -- "$area" >/dev/null; then pw "$area"; else pw --grep "$area"; fi
fi
echo "ts OK"
