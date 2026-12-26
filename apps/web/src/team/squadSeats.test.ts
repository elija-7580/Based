// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID as MAIN, SQUAD_MEMBERS_MAX } from "@based/brain";
import { expect, it } from "vitest";
import { moveSeat, planMove, type Seats } from "./squadSeats.js";

const s: Seats = { leaderID: "l", memberIDs: ["a", "b", "c"] };

it("sortiert Mitglieder um; an derselben Stelle ändert sich nichts", () => {
  expect(moveSeat(s, "a", { at: "member", index: 3 }).memberIDs).toEqual(["b", "c", "a"]);
  expect(moveSeat(s, "c", { at: "member", index: 0 }).memberIDs).toEqual(["c", "a", "b"]);
  expect(moveSeat(s, "a", { at: "member", index: 0 })).toBe(s);
  expect(moveSeat(s, "a", { at: "member", index: 1 })).toBe(s);
  expect(moveSeat(s, "x", { at: "member" }).memberIDs).toEqual(["a", "b", "c", "x"]);
});
it("Leitung: tauscht mit dem Mitglied; der Hauptagent bleibt dabei, außer als Platzhalter im neuen Squad", () => {
  expect(moveSeat(s, "b", { at: "lead" })).toEqual({ leaderID: "b", memberIDs: ["a", "l", "c"] });
  expect(moveSeat(s, "x", { at: "lead" })).toEqual({ leaderID: "x", memberIDs: ["l", "a", "b", "c"] });
  expect(moveSeat({ leaderID: MAIN, memberIDs: ["a"] }, "x", { at: "lead" })).toEqual({ leaderID: "x", memberIDs: [MAIN, "a"] });
  expect(moveSeat({ leaderID: MAIN, memberIDs: ["a", "b"] }, "b", { at: "lead" })).toEqual({ leaderID: "b", memberIDs: ["a", MAIN] });
  expect(moveSeat({ leaderID: MAIN, memberIDs: ["a"] }, "x", { at: "lead" }, true)).toEqual({ leaderID: "x", memberIDs: ["a"] });
});
it("geht die Leitung, übernimmt der Hauptagent; geht er, das erste Mitglied", () => {
  expect(moveSeat(s, "l", { at: "out" })).toEqual({ leaderID: MAIN, memberIDs: ["a", "b", "c"] });
  expect(moveSeat({ leaderID: "l", memberIDs: ["a", MAIN] }, "l", { at: "out" })).toEqual({ leaderID: MAIN, memberIDs: ["a"] });
  expect(moveSeat({ leaderID: MAIN, memberIDs: ["a", "b"] }, MAIN, { at: "member", index: 2 })).toEqual({ leaderID: "a", memberIDs: ["b", MAIN] });
  const alone = { leaderID: MAIN, memberIDs: [] };
  expect(moveSeat(alone, MAIN, { at: "out" })).toBe(alone);
});
it("ein voller Squad nimmt niemanden mehr auf und verliert niemanden", () => {
  const full: Seats = { leaderID: "l", memberIDs: Array.from({ length: SQUAD_MEMBERS_MAX }, (_, i) => "m" + i) };
  expect(moveSeat(full, "x", { at: "member", index: 0 })).toBe(full);
  expect(moveSeat(full, "x", { at: "lead" })).toBe(full);
  expect(moveSeat(full, "m3", { at: "lead" }).memberIDs).toHaveLength(SQUAD_MEMBERS_MAX);
});
it("Zug zwischen Squads zieht um, aus der Liste kommt der Agent dazu", () => {
  const q = new Map<string, Seats>([["1", s], ["2", { leaderID: MAIN, memberIDs: ["c"] }]]);
  expect([...planMove(q, { id: "a", from: "1", squad: "2", to: { at: "member", index: 0 } })]).toEqual([
    ["2", { leaderID: MAIN, memberIDs: ["a", "c"] }], ["1", { leaderID: "l", memberIDs: ["b", "c"] }]]);
  expect(planMove(q, { id: "a", squad: "2", to: { at: "member" } }).size).toBe(1);
  // Ist er im Ziel schon dabei, geht er nicht verloren.
  expect(planMove(q, { id: "c", from: "1", squad: "2", to: { at: "member" } }).size).toBe(0);
  expect([...planMove(q, { id: "a", from: "1", to: { at: "out" } }).keys()]).toEqual(["1"]);
  expect(planMove(q, { id: "a", to: { at: "out" } }).size).toBe(0);
});
