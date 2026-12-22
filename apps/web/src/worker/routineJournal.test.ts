// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { PendingRoutineEvent } from "@based/brain";
import { expect, it } from "vitest";
import { hasMeta, ROUTINE_PENDING_KEY, routineJournal } from "./routineJournal.js";

const event = (id: string): PendingRoutineEvent => ({ routineID: "r", event: "page.created", subjectID: id, dueAt: 2, since: 1 });
function file(initial?: string) {
  const values = new Map(initial === undefined ? [] : [[ROUTINE_PENDING_KEY, initial]]);
  const f = { writes: 0, full: false, values, meta: (k: string) => values.get(k), setMeta: (k: string, v: string | undefined) => { if (f.full) throw new Error("disk full"); f.writes++; if (v === undefined) values.delete(k); else values.set(k, v); } };
  return f;
}
const written = () => new Promise<void>((r) => queueMicrotask(r));

it("schreibt viele Ereignisse eines Schritts einmal und räumt den Wert auf", async () => {
  const f = file(), j = routineJournal(f);
  for (let i = 0; i < 5000; i++) j.put("k" + i, event("p" + i));
  await written();
  expect(f.writes).toBe(1);
  expect(routineJournal(f).load()).toHaveLength(5000);
  for (let i = 0; i < 5000; i++) j.remove("k" + i);
  await written();
  expect(f.writes).toBe(2);
  expect(f.values.has(ROUTINE_PENDING_KEY)).toBe(false);
});

it("übersteht einen unlesbaren Wert und eine volle Platte", async () => {
  expect(routineJournal(file("{kaputt")).load()).toEqual([]);
  expect(routineJournal(file("null")).load()).toEqual([]);
  expect(routineJournal(file(JSON.stringify({ a: event("p"), b: { routineID: 1 }, c: null }))).load().map(([k]) => k)).toEqual(["a"]);
  const f = file(), j = routineJournal(f);
  f.full = true;
  j.put("a", event("a"));
  await written();
  f.full = false;
  j.put("b", event("b"));
  await written();
  expect(routineJournal(f).load().map(([k]) => k)).toEqual(["a", "b"]);
});

it("erkennt einen Speicher ohne meta", () => {
  expect(hasMeta(undefined)).toBe(false);
  expect(hasMeta({ write() {} })).toBe(false);
});
