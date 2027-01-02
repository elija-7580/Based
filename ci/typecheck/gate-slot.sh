# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Ein Platz je Nutzer und Maschine für run-ts.sh und die Tests aus der obersten package.json.
# Der Platz ist eine Sperre des Kernels auf einer offenen Datei. Endet der Durchgang, auch durch Absturz, gibt der
# Kernel sie frei: niemand muss einen toten Halter erkennen oder seinen Platz wegräumen, also kann dabei auch niemand
# einem anderen den frischen Platz nehmen. Die Datei bleibt liegen, sie zu löschen würde die Sperre spalten.
# Kindprozesse erben die Sperre. Nach einem harten Abbruch bleibt sie belegt, solange dessen Tests noch rechnen.
#   BASED_GATE_WAIT=<s>      höchstens so lange warten (Standard 1800), danach Abbruch mit Status 75
gate_slot_file="${BASED_TOOLS_CACHE:-$HOME/.cache/based-tools}/gate-slot.lock"
gate_slot_busy=75

# flock(2) auf Deskriptor 9: $1 ist „take“ (nicht warten) oder „release“. Ist die Sperre belegt: Status $gate_slot_busy.
# macOS bringt das Programm flock nicht mit, aber Perl.
gate_slot_flock() {
  if command -v flock >/dev/null; then
    if [[ "$1" == take ]]; then flock -n -E "$gate_slot_busy" 9; else flock -u 9; fi
  else
    perl -e 'use Fcntl ":flock"; use Errno "EWOULDBLOCK"; open(my $f, ">&=", 9) or exit 1;
      exit 0 if flock($f, $ARGV[0] eq "take" ? LOCK_EX | LOCK_NB : LOCK_UN); exit($! == EWOULDBLOCK ? $ARGV[1] : 1)' "$1" "$gate_slot_busy"
  fi
}

gate_slot_take() {
  local limit="${BASED_GATE_WAIT:-1800}" waited=0 status
  if ! [[ "$limit" =~ ^(0|[1-9][0-9]{0,8})$ ]]; then
    echo "gate-slot: BASED_GATE_WAIT muss eine ganze Zahl in Sekunden sein" >&2
    return 2
  fi
  if ! { mkdir -p "$(dirname "$gate_slot_file")" && touch "$gate_slot_file"; } 2>/dev/null; then
    echo "gate-slot: kein Platz anlegbar, Abbruch" >&2
    return 1
  fi
  exec 9>>"$gate_slot_file"
  while true; do
    status=0
    gate_slot_flock take || status=$?
    (( status != 0 )) || break
    if (( status != gate_slot_busy )); then
      echo "gate-slot: Sperren geht hier nicht, Abbruch" >&2
      exec 9>&-
      return 1
    fi
    (( waited > 0 )) || echo "gate-slot: ein anderer Durchgang läuft (Prozess $(cat "$gate_slot_file")), warte höchstens $limit s" >&2
    if (( waited >= limit )); then
      echo "gate-slot: nach $waited s noch belegt, Abbruch. Tests im Entwurfs-PR laufen lassen." >&2
      exec 9>&-
      return "$gate_slot_busy"
    fi
    sleep 1
    waited=$(( waited + 1 ))
  done
  echo "$$" >"$gate_slot_file"
  export BASED_GATE_OWNER=$$
  # Vitest wertet die Umgebungsvariable nach der Konfiguration aus, auch bei Paket-Tests.
  case "${VITEST_MAX_WORKERS:-}" in
    1|2|3|4) ;;
    *) export VITEST_MAX_WORKERS=2 ;;
  esac
  (( waited == 0 )) || echo "gate-slot: frei nach $waited s" >&2
}

# Ausdrücklich freigeben: das gilt auch für Kindprozesse, die den Deskriptor geerbt haben und noch laufen.
gate_slot_release() {
  { : >&9; } 2>/dev/null || return 0
  gate_slot_flock release || true
  exec 9>&-
}

# pnpm schließt Dateideskriptoren. Nur die vom laufenden Durchgang aufgerufenen Tests
# benutzen seinen Platz mit, sonst würden sie auf sich selbst warten.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then exec "$@"; fi
  if [[ -n "${BASED_GATE_OWNER:-}" && -f "$gate_slot_file" && "$(<"$gate_slot_file")" == "$BASED_GATE_OWNER" ]] &&
     kill -0 "$BASED_GATE_OWNER" 2>/dev/null; then
    exec "$@"
  fi
  gate_slot_take
  trap gate_slot_release EXIT
  "$@"
fi
