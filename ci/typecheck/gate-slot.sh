# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Ein Platz je Nutzer und Maschine für die schweren Stufen von run-ts.sh (wird dort geladen, nicht selbst gestartet).
# Der Platz ist ein Verweis, dessen Ziel die Prozessnummer ist: `ln -s` legt ihn in einem Schritt an oder scheitert,
# auch unter macOS ohne flock. Lebt der Prozess nicht mehr, ist der Platz frei.
#   BASED_GATE_SLOT=off      nicht warten
#   BASED_GATE_WAIT=<s>      höchstens so lange warten (Standard 1800), danach trotzdem weiterlaufen
gate_slot_file="${BASED_TOOLS_CACHE:-$HOME/.cache/based-tools}/gate-slot"

gate_slot_take() {
  local limit="${BASED_GATE_WAIT:-1800}" waited=0 holder
  [[ "${BASED_GATE_SLOT:-}" != off ]] || return 0
  mkdir -p "$(dirname "$gate_slot_file")" 2>/dev/null || true
  until ln -s "$$" "$gate_slot_file" 2>/dev/null; do
    holder="$(readlink "$gate_slot_file" 2>/dev/null || true)"
    if [[ -z "$holder" ]]; then
      # Gerade frei geworden: gleich noch einmal. Lässt sich gar nichts anlegen, geht es ohne Platz weiter.
      (( waited > 0 )) || [[ -w "$(dirname "$gate_slot_file")" ]] || { echo "gate-slot: kein Platz anlegbar, weiter ohne" >&2; return 0; }
    elif ! ps -p "$holder" >/dev/null 2>&1; then
      rm -f "$gate_slot_file"
      continue
    elif (( waited == 0 )); then
      echo "gate-slot: ein anderer Durchgang läuft (Prozess $holder), warte höchstens $limit s" >&2
    fi
    (( waited < limit )) || { echo "gate-slot: nach $waited s weiter ohne Platz" >&2; return 0; }
    sleep 1
    waited=$(( waited + 1 ))
  done
  (( waited == 0 )) || echo "gate-slot: frei nach $waited s" >&2
}

gate_slot_release() {
  [[ "$(readlink "$gate_slot_file" 2>/dev/null || true)" != "$$" ]] || rm -f "$gate_slot_file"
}
