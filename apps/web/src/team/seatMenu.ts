// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Das Menü einer Agenten-Karte im Squad: alles, was man auch ziehen kann (Tastatur, Finger, Vorlesehilfen).
import { MAIN_AGENT_ID } from "@based/brain";
import type { BasedMenuItem } from "@based/ui/astryx";
import type { Seats, SeatTarget } from "./squadSeats.js";

export function seatMenu(seats: Seats, id: string, move: (to: SeatTarget) => void, edit?: () => void): BasedMenuItem[] {
  const at = seats.memberIDs.indexOf(id), last = seats.memberIDs.length - 1;
  const alone = id === MAIN_AGENT_ID && seats.leaderID === id && last < 0;
  return [
    ...(edit ? [{ label: "Edit", onSelect: edit }, {}] : []),
    ...(at >= 0 ? [
      { label: "Make lead", onSelect: () => move({ at: "lead" }) },
      ...(at > 0 ? [{ label: "Move left", onSelect: () => move({ at: "member", index: at - 1 }) }] : []),
      ...(at < last ? [{ label: "Move right", onSelect: () => move({ at: "member", index: at + 2 }) }] : []),
      {},
    ] : []),
    { label: "Remove from squad", disabled: alone, onSelect: () => move({ at: "out" }), ...(alone ? { description: "Choose another lead first." } : {}) },
  ];
}
