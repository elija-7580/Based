// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wer wo in einem Squad sitzt und was ein Zug daran ändert (Elija 25.12.2026: „grafisch herumschieben“). Reine
// Rechnung, dieselbe für den Editor (Entwurf) und die Squads-Seite (sofort gespeichert) und für Maus und Menü.
import { MAIN_AGENT_ID, SQUAD_MEMBERS_MAX } from "@based/brain";

export interface Seats { leaderID: string; memberIDs: readonly string[] }
export type SeatTarget = { at: "lead" } | { at: "member"; index?: number | undefined } | { at: "out" };

const without = (ids: readonly string[], id: string) => ids.filter((m) => m !== id);
/** Wer übernimmt, wenn die Leitung geht: der Hauptagent, und wenn er selbst geht, das erste Mitglied. */
const heir = (s: Seats) => (s.leaderID === MAIN_AGENT_ID ? s.memberIDs[0] : MAIN_AGENT_ID);

export const seated = (s: Seats, id: string) => s.leaderID === id || s.memberIDs.includes(id);
export const isFull = (s: Seats) => s.memberIDs.length >= SQUAD_MEMBERS_MAX;

/**
 * Der neue Stand; dasselbe Objekt, wenn der Zug nichts ändert. `index` zählt in der Reihe vor dem Zug.
 * `standIn`: im neuen Squad sitzt der Hauptagent nur als Platzhalter auf der Leitung und tritt ab, sobald sie jemand übernimmt.
 */
export function moveSeat(s: Seats, id: string, to: SeatTarget, standIn = false): Seats {
  const from = s.memberIDs.indexOf(id);
  if (to.at === "lead") {
    if (s.leaderID === id) return s;
    const rest = without(s.memberIDs, id);
    // Wer die Leitung abgibt, bleibt Mitglied, auch der Hauptagent (Astra, 26.12.2026, Befund 15).
    if (standIn && s.leaderID === MAIN_AGENT_ID) return { leaderID: id, memberIDs: rest };
    if (from < 0 && isFull(s)) return s;
    rest.splice(Math.max(0, from), 0, s.leaderID);
    return { leaderID: id, memberIDs: rest };
  }
  if (to.at === "out") {
    if (from >= 0) return { ...s, memberIDs: without(s.memberIDs, id) };
    const next = s.leaderID === id ? heir(s) : undefined;
    return next === undefined ? s : { leaderID: next, memberIDs: without(s.memberIDs, next) };
  }
  let base: Seats = s;
  if (s.leaderID === id) {
    const next = heir(s);
    if (next === undefined) return s;
    base = { leaderID: next, memberIDs: without(s.memberIDs, next) };
    // Kam die neue Leitung nicht aus der Reihe, wäre die alte dort eine zu viel (Astra Runde 2, E5-029).
    if (isFull(base)) return s;
  } else if (from < 0 && isFull(s)) return s;
  let index = to.index ?? s.memberIDs.length;
  if (from >= 0 && from < index) index--;
  if (from >= 0 && from === index) return s;
  const members = without(base.memberIDs, id);
  members.splice(Math.min(index, members.length), 0, id);
  return { leaderID: base.leaderID, memberIDs: members };
}

export interface Move { id: string; from?: string | undefined; to: SeatTarget; squad?: string | undefined }

/**
 * Ein Zug auf der Squads-Seite: welche Squads sich ändern. Von Squad zu Squad zieht der Agent um; aus der Liste der
 * Agenten kommt er dazu und bleibt überall, wo er schon ist.
 */
export function planMove(squads: ReadonlyMap<string, Seats>, m: Move): Map<string, Seats> {
  const out = new Map<string, Seats>();
  const put = (id: string, to: SeatTarget) => {
    const cur = squads.get(id);
    if (!cur) return false;
    const next = moveSeat(cur, m.id, to);
    if (next === cur) return false;
    out.set(id, next);
    return true;
  };
  if (m.to.at === "out") {
    if (m.from) put(m.from, m.to);
    return out;
  }
  if (!m.squad) return out;
  const moving = m.from !== undefined && m.from !== m.squad;
  if (moving && seated(squads.get(m.squad) ?? { leaderID: "", memberIDs: [] }, m.id)) return out;
  if (put(m.squad, m.to) && moving) put(m.from!, { at: "out" });
  return out;
}
