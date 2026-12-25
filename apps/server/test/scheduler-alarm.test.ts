// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Termine starten zu ihrer Zeit statt beim nächsten Takt; große Mengen halten den Server nicht an (25.12.2026).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentStore, fromMs, putRecord, SCHEDULE_TYPE, type ScheduleData } from "@based/brain";
import { changeWorkspaceEvent } from "@based/brain/calendar";
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { routineJournal } from "../src/routine-journal.js";
import { Scheduler } from "../src/scheduler.js";

const T0 = Date.UTC(2026, 11, 17, 5);
const open: Scheduler[] = [];
beforeEach(() => { vi.useFakeTimers({ now: T0 }); });
afterEach(async () => { for (const s of open.splice(0)) await s.stop(); vi.useRealTimers(); });

function setup() {
  const db = openNodeDatabase(":memory:");
  let commits = 0;
  const run = db.run.bind(db), exec = db.exec.bind(db);
  let batch = false;
  db.run = (sql, params) => { if (!batch) commits++; run(sql, params); };
  db.exec = (sql) => { if (sql.startsWith("SAVEPOINT")) batch = true; if (sql.startsWith("RELEASE")) { batch = false; commits++; } exec(sql); };
  const store = new WorkspaceStore({ node: "alarm", persistence: new MemoryPersistence(), now: () => fromMs(Date.now()) });
  const agents = new AgentStore(store);
  const start = () => {
    const s = new Scheduler(store, { engine: () => undefined, journal: routineJournal(db) });
    open.push(s);
    s.start();
    return s;
  };
  const clock = (id: string, dueMs: number) => store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, id, id, { v: 1, when: "every 2h", prompt: "x", agentID: "main", enabled: true, nextAt: fromMs(dueMs) } satisfies ScheduleData));
  const ran = (id: string) => agents.runs().filter((r) => r.data.scheduleID === id).length;
  return { store, agents, start, clock, ran, commits: () => { const n = commits; commits = 0; return n; } };
}

describe("Wecker des Schedulers", () => {
  it("Uhrzeit: genau zum Termin, nicht früher, einmal; auch nach dem Verschieben und Pausieren", async () => {
    const { store, agents, start, clock, ran } = setup();
    start();
    clock("one", T0 + 12_345);
    clock("moved", T0 + 5000);
    clock("paused", T0 + 6000);
    store.transact("s", (tx) => tx.update("moved", (b) => { (b.props as unknown as { schedule: ScheduleData }).schedule.nextAt = fromMs(T0 + 20_000); }));
    agents.updateSchedule("paused", { enabled: false });
    await vi.advanceTimersByTimeAsync(12_344);
    expect([ran("one"), ran("moved"), ran("paused")]).toEqual([0, 0, 0]);
    await vi.advanceTimersByTimeAsync(2);
    expect([ran("one"), ran("moved"), ran("paused")]).toEqual([1, 0, 0]);
    await vi.advanceTimersByTimeAsync(7655);
    expect([ran("one"), ran("moved"), ran("paused")]).toEqual([1, 1, 0]);
    // der Takt findet danach nichts mehr
    await vi.advanceTimersByTimeAsync(120_000);
    expect([ran("one"), ran("moved"), ran("paused")]).toEqual([1, 1, 0]);
  });

  it("beim Start schon Überfälliges wartet auf den Takt, damit der Abgleich mit der App zuerst ankommt", async () => {
    const { start, clock, ran } = setup();
    clock("overdue", T0 - 60_000);
    start();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(ran("overdue")).toBe(0);
    await vi.advanceTimersByTimeAsync(1100);
    expect(ran("overdue")).toBe(1);
  });

  it("Kalender: zur eingestellten Zeit vor dem Termin; ein abgesagter Termin startet nichts", async () => {
    const { store, agents, start, ran } = setup();
    const s = agents.createSchedule("Prep", "", "Prepare", { trigger: { kind: "event", event: "calendar.event", serverCalendar: true, leadMinutes: 1 } });
    const event = (title: string, startMs: number) => changeWorkspaceEvent(store, { kind: "create", fields: { title, startMs, endMs: startMs + 600_000, allDay: false } });
    event("Review", T0 + 105_000);
    const cancelled = event("Cancelled", T0 + 110_000);
    start();
    await vi.advanceTimersByTimeAsync(44_990);
    expect(ran(s.id)).toBe(0);
    expect(cancelled).toBeTruthy();
    for (const b of [...store.blocks.values()]) if (b.type === "calendarEvent" && JSON.stringify(b.props).includes("Cancelled")) store.transact("x", (tx) => tx.update(b.id, (x) => { x.trashedAt = store.now(); }));
    await vi.advanceTimersByTimeAsync(20);
    expect(ran(s.id)).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ran(s.id)).toBe(1);
  });

  it("nach dem Anhalten feuert nichts mehr", async () => {
    const { start, clock, ran } = setup();
    const s = start();
    clock("one", T0 + 5000);
    await s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ran("one")).toBe(0);
  });

  it("ein Takt ohne Arbeit schreibt das Journal aller Kalender-Routinen in einem Commit", () => {
    const { agents, start, commits } = setup();
    for (let i = 0; i < 20; i++) agents.createSchedule("C" + i, "", "p", { trigger: { kind: "event", event: "calendar.event", serverCalendar: true } });
    const s = start();
    expect(commits()).toBe(1);
    s.tick();
    expect(commits()).toBe(1);
  });

  it("100 Ereignisse auf einmal: je Durchgang höchstens zehn, dazwischen kommt anderes dran, am Ende jedes einmal", async () => {
    const { store, agents, start, ran } = setup();
    const s = agents.createSchedule("Pages", "", "Look", { trigger: { kind: "event", event: "page.created" } });
    const scheduler = start();
    for (let i = 0; i < 100; i++) createPage(store, { title: "Page " + i });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(ran(s.id)).toBe(0);
    vi.setSystemTime(Date.now() + 1500);
    expect(scheduler.tick()).toBe(10);
    expect(ran(s.id)).toBe(10);
    // Weitere Änderungen schieben den Rest nicht hinaus.
    for (let i = 0; i < 5; i++) { store.setText(createPage(store, { title: "Later" }), "Later " + i); }
    await vi.advanceTimersByTimeAsync(1);
    expect(ran(s.id)).toBeGreaterThan(10);
    expect(ran(s.id)).toBeLessThan(100);
    await vi.advanceTimersByTimeAsync(100);
    expect(ran(s.id)).toBe(100);
    expect(new Set(agents.runs().map((r) => (r.data.trigger as { subjectID: string }).subjectID)).size).toBe(100);
    expect(scheduler.routines.waiting).toBe(5);
  });
});

it("Journal: ein Fehler mitten im Schritt nimmt den ganzen Schritt zurück, auch in einer offenen Transaktion", () => {
  const db = openNodeDatabase(":memory:");
  const j = routineJournal(db);
  const e = { routineID: "r", event: "page.created" as const, subjectID: "p", dueAt: 1, since: 1 };
  expect(() => j.batch!(() => { j.put("a", e); throw new Error("disk full"); })).toThrow("disk full");
  expect(j.load()).toEqual([]);
  db.exec("BEGIN");
  j.batch!(() => { j.put("a", e); j.put("b", e); });
  db.exec("COMMIT");
  expect(j.load()).toHaveLength(2);
  db.close();
});
