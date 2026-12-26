// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { availableSlots, choose, nextFree, NO_CHOICE, refit, type Choice, type Slot } from "./availability.js";

const from = new Date(2032, 1, 2).getTime();
const at = (h: number, m = 0, day = 0) => new Date(2032, 1, 2 + day, h, m).getTime();
const slots = (minutes: number, end = 17, days = 1, start = 9) => availableSlots([], from, minutes, start, end, days, from, true);
const on = (s: readonly Slot[], c: Choice) => s.filter((x) => !c.omit.has(x.startMs)).map((x) => x.startMs);
const pick = (s: Slot[], start: number) => choose(s, choose(s, NO_CHOICE, s, false), s.filter((x) => x.startMs === start), true);

it("30 auf 60 Minuten: die eine gewählte Zeit um 10:00 bleibt gewählt", () => {
  const half = slots(30), hour = slots(60), next = refit(half, hour, pick(half, at(10)));
  expect(on(hour, next)).toEqual([at(10)]);
  expect(next.lost).toBe(0);
});
it("passt die gewählte Zeit nicht mehr, sagt es die Zahl", () => {
  const half = slots(30), long = slots(45), next = refit(half, long, pick(half, at(10)));
  expect(on(long, next)).toEqual([]);
  expect(next.lost).toBe(1);
});
it("längerer Tag: von null aus Gewähltes bekommt nichts dazu", () => {
  const short = slots(30, 12), long = slots(30, 17), next = refit(short, long, pick(short, at(10)));
  expect(on(long, next)).toEqual([at(10)]);
});
it("herausgenommene Zeiten bleiben draußen, auch in längeren Vorschlägen und nach dem Kürzen des Tages", () => {
  const half = slots(30), out = choose(half, NO_CHOICE, half.filter((s) => s.startMs === at(16, 30)), false);
  expect(on(slots(60), refit(half, slots(60), out))).not.toContain(at(16));
  const short = refit(half, slots(30, 12), out);
  expect(on(half, refit(slots(30, 12), half, short))).not.toContain(at(16, 30));
});
it("jeder Tag für sich: nur der geleerte Tag beginnt bei null", () => {
  const half = slots(30, 17, 2), day2 = half.filter((s) => s.startMs >= at(0, 0, 1));
  const choice = choose(half, choose(half, NO_CHOICE, day2, false), day2.filter((s) => s.startMs === at(10, 0, 1)), true);
  const hour = slots(60, 17, 2);
  expect(on(hour, refit(half, hour, choice))).toEqual([...slots(60).map((s) => s.startMs), at(10, 0, 1)]);
});
it("nächste freie Zeit: hinter alles, was im Weg steht, aber nicht in den nächsten Tag", () => {
  const busy = [{ startMs: at(11), endMs: at(11, 30) }, { startMs: at(10), endMs: at(10, 45) }, { startMs: at(12), endMs: at(13), free: true }];
  expect(nextFree(busy, at(10), at(11), at(0, 0, 1))).toEqual({ startMs: at(11, 30), endMs: at(12, 30) });
  expect(nextFree([{ startMs: at(22), endMs: at(23, 30) }], at(22), at(23), at(0, 0, 1))).toBeUndefined();
});

it("Herausgenommenes gilt als Zeit: über andere Uhrzeiten und Längen hin und zurück", () => {
  const half = slots(30), out = choose(half, NO_CHOICE, half.filter((s) => s.startMs === at(16, 30)), false);
  const steps = [slots(30, 12), slots(60, 12), slots(60), half];
  let choice: Choice = out, before = half;
  for (const next of steps) { choice = refit(before, next, choice); before = next; }
  expect(half.filter((s) => choice.omit.has(s.startMs)).map((s) => s.startMs)).toEqual([at(16, 30)]);
  // Zwischendurch passt gar nichts mehr in den Tag.
  const early = choose(half, NO_CHOICE, half.filter((s) => s.startMs === at(9)), false), none = slots(90, 10);
  expect(none).toEqual([]);
  expect(on(half, refit(none, half, refit(half, none, early)))).not.toContain(at(9));
});
it("nächste Woche: wer die Auswahl geleert hat, gibt dort nichts frei; zurück steht die eigene Wahl wieder da", () => {
  const next = availableSlots([], at(0, 0, 7), 30, 9, 17, 5, from), week = availableSlots([], from, 30, 9, 17, 5, from);
  expect(on(next, refit(week, next, choose(week, NO_CHOICE, week, false)))).toEqual([]);
  const mine = pick(week, at(10)), away = refit(week, next, mine);
  expect(on(next, away)).toEqual([]);
  expect(on(week, refit(next, week, away))).toEqual([at(10)]);
  // Ohne eigene Wahl bleibt es beim Vorschlag: alles Freie.
  expect(on(next, refit(week, next, NO_CHOICE))).toHaveLength(next.length);
});
it("fällt ein Termin weg, kommt die frei gewordene Zeit an einem geleerten Tag nicht von selbst dazu", () => {
  const busy = availableSlots([{ startMs: at(11), endMs: at(12) }], from, 30, 9, 17, 1, from, true), free = slots(30);
  expect(on(free, refit(busy, free, pick(busy, at(10))))).toEqual([at(10)]);
});
