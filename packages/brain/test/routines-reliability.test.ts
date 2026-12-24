// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zuverlässigkeit von Routinen (docs/architecture/automation-reliability.md): Zeitzonen und Sommerzeit, Doppel-Läufe
// über Geräte, Neustart, gelöschte Agenten, Schleifen zwischen Routinen.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentRunner, AgentStore, eventRunsLastHour, fromMs, getRecord, MAIN_AGENT_ID, nextFire, parseSchedule, ROUTINE_MAX_EVENT_RUNS_PER_HOUR, routineRunID, SCHEDULE_TYPE,
  scheduleRunID, toMs, zonedTime, type AgentRunBackend, type ScheduleData,
} from "../src/index.js";

const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 16));

function open(persistence = new MemoryPersistence(), start = Date.UTC(2026, 11, 12, 5)) {
  let now = start;
  let t = fromMs(start);
  const store = new WorkspaceStore({ node: "n" + Math.random().toString(36).slice(2, 6), persistence, now: () => (t = Math.max(t + 0.001, fromMs(now))) });
  const agents = new AgentStore(store, () => now);
  return { store, agents, persistence, now: () => now, set: (ms: number) => { now = ms; } };
}

describe("Zeitzonen und Sommerzeit", () => {
  it("Uhrzeit gilt in der Zone der Routine, nicht in der des Rechners", () => {
    const daily = parseSchedule("daily 07:00")!;
    expect(iso(nextFire(daily, Date.UTC(2026, 11, 12, 0), "Europe/Berlin"))).toBe("2026-12-12T06:00");
    expect(iso(nextFire(daily, Date.UTC(2026, 6, 1, 0), "Europe/Berlin"))).toBe("2026-07-01T05:00");
    expect(iso(nextFire(daily, Date.UTC(2026, 11, 12, 6, 30), "Europe/Berlin"))).toBe("2026-12-13T06:00");
    expect(iso(nextFire(parseSchedule("weekly mon 09:00")!, Date.UTC(2026, 11, 12), "America/New_York"))).toBe("2026-12-14T14:00");
    expect(iso(nextFire(parseSchedule("monthly 31 08:00")!, Date.UTC(2026, 10, 1), "Europe/Berlin"))).toBe("2026-12-31T07:00");
    // Tag in der Zone: 23:30 UTC ist in Tokio schon der nächste Tag
    expect(iso(nextFire(parseSchedule("weekdays 08:00")!, Date.UTC(2026, 11, 11, 23, 30), "Asia/Tokyo"))).toBe("2026-12-13T23:00");
  });

  it("Sommerzeit: Lücke eine Stunde später, doppelte Stunde einmal; über die Umstellung hinweg 07:00 bleibt 07:00", () => {
    expect(iso(zonedTime(2026, 2, 29, 2, 30, "Europe/Berlin"))).toBe("2026-03-29T01:30"); // 03:30 MESZ
    expect(iso(zonedTime(2026, 9, 25, 2, 30, "Europe/Berlin"))).toBe("2026-10-25T00:30"); // erstes 02:30 (MESZ)
    const d = parseSchedule("daily 07:00")!;
    expect(iso(nextFire(d, Date.UTC(2026, 2, 28, 7), "Europe/Berlin"))).toBe("2026-03-29T05:00");
    expect(iso(nextFire(d, Date.UTC(2026, 9, 24, 7), "Europe/Berlin"))).toBe("2026-10-25T06:00");
    expect(iso(parseSchedule("2026-03-29 02:30", "Europe/Berlin")!.rule.kind === "once" ? (parseSchedule("2026-03-29 02:30", "Europe/Berlin")!.rule as { at: number }).at : undefined)).toBe("2026-03-29T01:30");
    expect(parseSchedule("2026-02-30 09:00", "Europe/Berlin")).toBeUndefined();
    // unbekannte Zone: wie bisher die des Geräts
    expect(nextFire(d, Date.UTC(2026, 11, 12), "Mars/Base")).toBe(nextFire(d, Date.UTC(2026, 11, 12)));
  });

  // 24.12.2026: weit weg von Greenwich lief eine Routine am Tag der Umstellung eine Stunde zu früh oder zu spät.
  it("Tag der Umstellung in jeder Zone: jede Uhrzeit, die es gibt, wird getroffen", () => {
    for (const [tz, days] of [["America/Los_Angeles", [[2, 8], [10, 1]]], ["America/New_York", [[2, 8], [10, 1]]], ["Australia/Sydney", [[3, 5], [9, 4]]],
      ["Pacific/Auckland", [[3, 5], [8, 27]]], ["Europe/Berlin", [[2, 29], [9, 25]]]] as const) {
      const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", day: "numeric", hour: "numeric" });
      const off: string[] = [];
      for (const [mo, d] of days) for (let h = -24; h < 48; h++) {
        const wall = new Date(Date.UTC(2026, mo, d, h));
        const p = Object.fromEntries(clock.formatToParts(zonedTime(2026, wall.getUTCMonth(), wall.getUTCDate(), wall.getUTCHours(), 0, tz)).map((x) => [x.type, Number(x.value)]));
        if (p.hour !== wall.getUTCHours() || p.day !== wall.getUTCDate()) off.push(`${tz} ${wall.toISOString().slice(0, 13)}`);
      }
      expect(off, tz).toHaveLength(1); // nur 02:00 im Frühjahr, das es nicht gibt
    }
    expect(iso(nextFire(parseSchedule("daily 06:00")!, Date.UTC(2026, 2, 7, 20), "America/Los_Angeles"))).toBe("2026-03-08T13:00");
  });

  it("neue Routine hält ihre Zone fest; ein anderes Gerät übernimmt mit derselben Zone", () => {
    const s = open();
    const r = s.agents.createSchedule("Brief", "daily 07:00", "Brief me", { timeZone: "Europe/Berlin" });
    expect(r.data.timeZone).toBe("Europe/Berlin");
    expect(iso(toMs(r.data.nextAt!))).toBe("2026-12-12T06:00");
    s.set(Date.UTC(2026, 11, 12, 6, 1));
    expect(s.agents.fireDueSchedule(r.id)).toBeDefined();
    expect(iso(toMs(getRecord<ScheduleData>(s.store, SCHEDULE_TYPE, r.id)!.data.nextAt!))).toBe("2026-12-13T06:00");
  });

  it("alte Routine ohne Zone: andere Änderungen schreiben keine Zone dazu", () => {
    const s = open();
    const r = s.agents.createSchedule("Old", "daily 07:00", "x");
    s.store.transact("Old", (tx) => tx.update(r.id, (b) => { delete (b.props as { schedule: Record<string, unknown> }).schedule.timeZone; }), { undoable: false });
    s.agents.updateSchedule(r.id, { prompt: "y" });
    expect(getRecord<ScheduleData>(s.store, SCHEDULE_TYPE, r.id)!.data.timeZone).toBeUndefined();
    s.agents.updateSchedule(r.id, { when: "daily 08:00", timeZone: "Europe/Berlin" });
    expect(getRecord<ScheduleData>(s.store, SCHEDULE_TYPE, r.id)!.data.timeZone).toBe("Europe/Berlin");
  });
});

describe("Doppel-Läufe, Neustart, Parallelität", () => {
  it("zwei Geräte übernehmen denselben Termin: dieselbe Lauf-ID", () => {
    const a = open(), b = open();
    const r = a.agents.createSchedule("Brief", "daily 07:00", "Brief me", { timeZone: "Europe/Berlin" });
    b.store.transact("Sync", (tx) => tx.put({ kind: "block", data: structuredClone(a.store.blocks.get(r.id)!) }), { undoable: false });
    a.set(Date.UTC(2026, 11, 12, 6, 5));
    b.set(Date.UTC(2026, 11, 12, 6, 6));
    const ra = a.agents.fireDueSchedule(r.id)!, rb = b.agents.fireDueSchedule(r.id)!;
    expect(ra.id).toBe(rb.id);
    expect(ra.id).toBe(scheduleRunID(r.id, r.data.nextAt!));
    // im selben Store kein zweiter
    expect(a.agents.fireDueSchedule(r.id)).toBeUndefined();
  });

  it("Neustart: ein verpasster Termin läuft einmal nach, danach nicht noch einmal", () => {
    const persistence = new MemoryPersistence();
    const s = open(persistence);
    const r = s.agents.createSchedule("Brief", "daily 07:00", "Brief me", { timeZone: "Europe/Berlin" });
    const later = Date.UTC(2026, 11, 15, 12);
    const s2 = open(persistence, later);
    expect(s2.agents.fireDueSchedule(r.id)).toBeDefined();
    expect(s2.agents.runs().filter((x) => x.data.scheduleID === r.id)).toHaveLength(1);
    const s3 = open(persistence, later + 60_000);
    expect(s3.agents.fireDueSchedule(r.id)).toBeUndefined();
    expect(iso(toMs(getRecord<ScheduleData>(s3.store, SCHEDULE_TYPE, r.id)!.data.nextAt!))).toBe("2026-12-16T06:00");
  });

  it("AgentRunner nimmt fireDueSchedule, wenn der Host es anbietet", async () => {
    const s = open();
    const r = s.agents.createSchedule("Brief", "every 10m", "x");
    s.set(s.now() + 11 * 60_000);
    let claimed = 0;
    const w = <T,>(f: () => T) => Promise.resolve().then(f);
    const backend: AgentRunBackend = {
      runs: () => w(() => s.agents.runs()), claimRun: async () => false, updateRun: (id, p) => w(() => s.agents.updateRun(id, p)), createRun: (d) => w(() => s.agents.createRun(d)),
      main: () => w(() => s.agents.main()), projects: () => w(() => s.agents.projects()), schedules: () => w(() => s.agents.schedules()),
      claimSchedule: async () => { claimed += 1; return false; }, fireDueSchedule: (id, n) => w(() => s.agents.fireDueSchedule(id, n)),
      chatCreate: async () => ({ id: "c" }), chatSave: async () => undefined,
    };
    const runner = new AgentRunner({ backend, engine: () => undefined, now: () => s.now() } as never);
    expect(await runner.fireSchedules()).toBe(1);
    expect(claimed).toBe(0);
    expect(s.agents.runs()[0]!.data.scheduleID).toBe(r.id);
  });

  it("ein Ereignis zweimal (auch auf zwei Geräten): ein Lauf mit fester ID", () => {
    const s = open();
    const r = s.agents.createSchedule("On new page", "", "Summarise", { trigger: { kind: "event", event: "page.created" } });
    const cause = { kind: "event" as const, event: "page.created", subjectID: "p1", key: "page.created:p1" };
    const first = s.agents.fireRoutine(r.id, cause)!;
    expect(first.id).toBe(routineRunID(r.id, cause.key));
    expect(s.agents.fireRoutine(r.id, cause)).toBeUndefined();
  });
});

describe("Gelöschte Agenten und Rechte", () => {
  it("Agent fehlt (Abgleich steht aus): abgebrochener Lauf mit Grund, nie still als Hauptagent", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Helper" });
    const clock = s.agents.createSchedule("Clock", "every 10m", "x", { agentID: a.id });
    const ev = s.agents.createSchedule("Event", "", "x", { trigger: { kind: "event", event: "page.created" }, agentID: a.id });
    // Agent auf einem anderen Gerät gelöscht; die Routinen hier kennen ihn noch
    s.store.transact("Remote", (tx) => tx.update(a.id, (b) => { b.trashedAt = s.store.now(); }), { undoable: false });
    s.set(s.now() + 11 * 60_000);
    const c = s.agents.fireDueSchedule(clock.id)!;
    expect(c.data).toMatchObject({ status: "cancelled", agentID: a.id, result: "Skipped: the agent of this routine no longer exists." });
    const e = s.agents.fireRoutine(ev.id, { kind: "event", event: "page.created", subjectID: "p", key: "k" })!;
    expect(e.data).toMatchObject({ status: "cancelled", agentID: a.id });
    expect(() => s.agents.fireRoutine(ev.id, { kind: "manual" })).toThrow("no longer exists");
    expect(s.agents.runs().some((r) => r.data.agentID === MAIN_AGENT_ID)).toBe(false);
  });
});

describe("Schleifen zwischen Routinen", () => {
  it("alle Ereignis-Läufe zusammen sind je Stunde begrenzt; danach ein Vermerk je Routine", () => {
    const s = open();
    const routines = Array.from({ length: 4 }, (_, i) => s.agents.createSchedule(`R${i}`, "", "x", { trigger: { kind: "event", event: "page.created", by: "anyone" } }));
    let n = 0;
    for (let i = 0; i < ROUTINE_MAX_EVENT_RUNS_PER_HOUR; i++) {
      const r = routines[i % 4]!;
      if (s.agents.fireRoutine(r.id, { kind: "event", event: "page.created", subjectID: `p${i}`, key: `k${i}` })?.data.status === "queued") n += 1;
    }
    expect(n).toBe(ROUTINE_MAX_EVENT_RUNS_PER_HOUR);
    const note = s.agents.fireRoutine(routines[0]!.id, { kind: "event", event: "page.created", subjectID: "x", key: "kx" })!;
    expect(note.data).toMatchObject({ status: "cancelled", loopGuard: true });
    expect(s.agents.fireRoutine(routines[0]!.id, { kind: "event", event: "page.created", subjectID: "y", key: "ky" })).toBeUndefined();
    expect(eventRunsLastHour(s.agents.runs(), s.now())).toBe(ROUTINE_MAX_EVENT_RUNS_PER_HOUR);
    // eine Stunde später geht es weiter
    s.set(s.now() + 61 * 60_000);
    expect(s.agents.fireRoutine(routines[1]!.id, { kind: "event", event: "page.created", subjectID: "z", key: "kz" })!.data.status).toBe("queued");
  });
});

it("commits a due slot and the run together and honors a deleted event run", () => {
  const s = open();
  const clock = s.agents.createSchedule("Clock", "every 10m", "First");
  s.set(s.now() + 11 * 60_000);
  s.agents.updateSchedule(clock.id, { prompt: "Edited" });
  expect(s.agents.schedules()[0]!.data.nextAt).toBe(clock.data.nextAt);
  const changes: string[][] = [];
  s.store.observe((c) => changes.push(c.keys));
  const run = s.agents.fireDueSchedule(clock.id)!;
  expect(changes).toHaveLength(1);
  expect(changes[0]).toEqual(expect.arrayContaining(["block:" + run.id, "block:" + clock.id]));
  const event = s.agents.createSchedule("Event", "", "Sort", { trigger: { kind: "event", event: "mail.received" } });
  const cause = { kind: "event" as const, event: "mail.received", key: "mail:1" };
  const first = s.agents.fireRoutine(event.id, cause)!;
  s.store.transact("Delete", (tx) => tx.remove(`block:${first.id}`));
  const reboot = open(s.persistence);
  expect(reboot.agents.fireRoutine(event.id, cause)).toBeUndefined();
});

it("does not let a consumed overdue slot hide the next missed run", () => {
  const s = open();
  const clock = s.agents.createSchedule("Clock", "every 10m", "Check");
  const slot = clock.data.nextAt!;
  s.agents.createRun({ kind: "schedule", status: "done", title: "Clock", agentID: MAIN_AGENT_ID, scheduleID: clock.id }, scheduleRunID(clock.id, slot));
  s.set(s.now() + 31 * 60_000);
  const run = s.agents.fireDueSchedule(clock.id);
  expect(run?.data.trigger).toMatchObject({ dueAt: slot + 600, missed: 1 });
  expect(s.agents.fireDueSchedule(clock.id)).toBeUndefined();
});

it("recognises coalesced slots even when the device delivers its run before nextAt", () => {
  const a = open(), b = open();
  const clock = a.agents.createSchedule("Clock", "every 10m", "Check");
  b.store.applyRemote(a.store.allRecords());
  a.set(a.now() + 31 * 60_000);
  b.set(a.now() - 12 * 60_000);
  const run = a.agents.fireDueSchedule(clock.id)!;
  b.store.applyRemote([{ kind: "block", data: structuredClone(a.store.blocks.get(run.id)!) }]);
  expect(b.agents.fireDueSchedule(clock.id)).toBeUndefined();
  expect(b.agents.schedules()[0]?.data.nextAt).toEqual(a.agents.schedules()[0]?.data.nextAt);
});
