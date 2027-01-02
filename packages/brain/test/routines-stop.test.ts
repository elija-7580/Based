// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Was abgeschaltet ist, startet nicht mehr, und nichts läuft mit fremden Rechten oder doppelt (25.12.2026, zweite
// Meinung zu PR 370, Befunde 1, 3, 5, 6 und 7).
import { formGuest, makeBlock, makeRecordID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentRunner, AgentStore, fromMs, getRecord, MAIN_AGENT_ID, removeRecord, SCHEDULE_TYPE, ScriptedEngine, toMs,
  type AgentRunBackend, type RunData, type ScheduleData,
} from "../src/index.js";

const MIN = 60_000;
const START = Date.UTC(2026, 11, 12, 9);

function open() {
  let now = START;
  let t = fromMs(START);
  const store = new WorkspaceStore({ node: "n" + Math.random().toString(36).slice(2, 6), persistence: new MemoryPersistence(), now: () => (t = Math.max(t + 0.001, fromMs(now))) });
  const agents = new AgentStore(store, () => now);
  const schedule = (id: string) => getRecord<ScheduleData>(store, SCHEDULE_TYPE, id)!;
  /** Record eines anderen Geräts übernehmen, wie beim Abgleich. */
  const take = (from: WorkspaceStore, id: string) => store.transact("Sync", (tx) => tx.put({ kind: "block", data: structuredClone(from.blocks.get(id)!) }), { undoable: false });
  return { store, agents, schedule, take, at: (ms: number) => { now = START + ms; }, now: () => now };
}

/** Runner auf dem Store; jeder Lauf wartet, bis `finish` ihn entlässt. */
function runner(s: ReturnType<typeof open>, concurrency = 2) {
  const started: string[] = [];
  const waiting = new Map<string, () => void>();
  let chats = 0;
  const a = s.agents;
  const backend: AgentRunBackend = {
    runs: async () => a.runs(), claimRun: async (id, o) => a.claimRun(id, o), updateRun: async (id, p) => a.updateRun(id, p), createRun: async (d) => a.createRun(d),
    main: async () => a.main(), projects: async () => a.projects(), schedules: async () => a.schedules(), claimSchedule: async (id, n) => a.claimSchedule(id, n),
    fireDueSchedule: async (id, n) => a.fireDueSchedule(id, n), chatCreate: async () => ({ id: `c${++chats}` }), chatSave: async () => undefined,
  };
  const r = new AgentRunner({
    backend, owner: "server:test", now: s.now, concurrency,
    engine: async (req) => {
      started.push(req.runID!);
      await new Promise<void>((done) => waiting.set(req.runID!, done));
      return new ScriptedEngine({ script: [{ text: "Done." }] });
    },
  });
  const settle = () => new Promise((done) => setTimeout(done, 20));
  return {
    started, tick: async () => { await r.tick(); await settle(); },
    finish: async (id: string) => { waiting.get(id)!(); await settle(); },
  };
}

describe("gelöschter Agent", () => {
  it("seine Routinen pausieren und gehen nicht an den Hauptagenten; wieder an erst mit neuer Wahl", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Reader", connections: [] });
    const r = s.agents.createSchedule("Digest", "every 2h", "Write the digest.", { agentID: a.id });
    const other = s.agents.createSchedule("Main", "every 2h", "x");
    const run = s.agents.fireRoutine(r.id, { kind: "event", key: "k" })!;
    s.agents.deleteAgent(a.id);
    expect(s.schedule(r.id).data).toMatchObject({ agentID: a.id, enabled: false });
    expect(s.schedule(other.id).data.enabled).toBe(true);
    expect(s.agents.run(run.id)!.data).toMatchObject({ status: "cancelled", result: "Skipped: the agent of this routine was removed." });
    s.at(24 * 60 * MIN);
    expect(s.agents.fireDueSchedule(r.id)).toBeUndefined();
    expect(() => s.agents.updateSchedule(r.id, { enabled: true })).toThrow("choose who runs it");
    // Der Dialog schickt den alten Agenten mit: umbenennen geht trotzdem.
    s.agents.updateSchedule(r.id, { name: "Daily digest", agentID: a.id });
    expect(s.schedule(r.id).name).toBe("Daily digest");
    s.agents.updateSchedule(r.id, { agentID: MAIN_AGENT_ID });
    s.agents.updateSchedule(r.id, { enabled: true });
    expect(s.schedule(r.id).data).toMatchObject({ agentID: MAIN_AGENT_ID, enabled: true });
  });

  it("ein schon wartender Auftrag startet nicht mehr mit den Rechten des Hauptagenten", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Reader", connections: [] });
    const run = s.agents.assign({ agentID: a.id }, "Read the page.");
    s.agents.deleteAgent(a.id);
    expect(s.agents.claimRun(run.id, "server:test")).toBe(false);
    expect(s.agents.run(run.id)!.data).toMatchObject({ status: "cancelled", result: "Skipped: the agent of this task was removed." });
  });

  it("kommt der Lauf vor seinem Agenten an, wartet er, statt zu verfallen", () => {
    const a = open(), b = open();
    const agent = a.agents.createAgent({ name: "Reader" });
    const run = a.agents.assign({ agentID: agent.id }, "Read the page.");
    b.take(a.store, run.id);
    expect(b.agents.claimRun(run.id, "server:test")).toBe(false);
    expect(b.agents.run(run.id)!.data.status).toBe("queued");
    b.take(a.store, agent.id);
    expect(b.agents.claimRun(run.id, "server:test")).toBe(true);
  });
});

describe("pausierte und gelöschte Routine", () => {
  for (const how of ["paused", "deleted"] as const) {
    it(`${how}: ein eingereihter Lauf endet sofort`, () => {
      const s = open();
      const r = s.agents.createSchedule("Digest", "every 2h", "x");
      s.at(120 * MIN);
      const run = s.agents.fireDueSchedule(r.id)!;
      expect(run.data.status).toBe("queued");
      if (how === "paused") s.agents.updateSchedule(r.id, { enabled: false });
      else s.agents.deleteSchedule(r.id);
      expect(s.agents.run(run.id)!.data).toMatchObject({ status: "cancelled", result: `Skipped: the routine was ${how} before this run started.` });
      expect(s.agents.claimRun(run.id, "server:test")).toBe(false);
    });

    it(`${how} auf einem anderen Gerät: geprüft wird beim Start noch einmal`, () => {
      const s = open();
      const r = s.agents.createSchedule("Digest", "every 2h", "x");
      s.at(120 * MIN);
      const run = s.agents.fireDueSchedule(r.id)!;
      s.store.transact("Sync", (tx) => {
        if (how === "paused") tx.update(r.id, (b) => { (b.props as unknown as { schedule: ScheduleData }).schedule.enabled = false; });
        else removeRecord(tx, r.id);
      }, { undoable: false });
      expect(s.agents.claimRun(run.id, "server:test")).toBe(false);
      expect(s.agents.run(run.id)!.data).toMatchObject({ status: "cancelled", result: `Skipped: the routine was ${how} before this run started.` });
    });
  }

  it("ausdrücklich gewollt bleibt gewollt: Run now, Retry und eine erteilte Freigabe", () => {
    const s = open();
    const r = s.agents.createSchedule("Digest", "every 2h", "x");
    const now = s.agents.fireRoutine(r.id, { kind: "manual" })!;
    const retry = s.agents.fireRoutine(r.id, { kind: "event", key: "a" })!;
    s.agents.updateRun(retry.id, { status: "failed" });
    s.agents.retryRun(retry.id);
    const allowed = s.agents.fireRoutine(r.id, { kind: "event", key: "b" })!;
    s.agents.updateRun(allowed.id, { resume: { callID: "c", name: "create_page", arguments: {}, ok: true } });
    s.agents.updateSchedule(r.id, { enabled: false });
    for (const id of [now.id, retry.id, allowed.id]) {
      expect(s.agents.claimRun(id, "server:test")).toBe(true);
      s.agents.updateRun(id, { status: "done", lease: null });
    }
  });

  it("eine einmalige Routine ohne weiteren Termin läuft", () => {
    const s = open();
    const r = s.agents.createSchedule("Once", "2026-12-12 10:00", "x", { timeZone: "UTC" });
    s.at(60 * MIN);
    const run = s.agents.fireDueSchedule(r.id)!;
    expect(s.schedule(r.id).data.nextAt).toBeUndefined();
    expect(s.agents.claimRun(run.id, "server:test")).toBe(true);
  });
});

describe("Routine umbenennen", () => {
  it("der Dialog schickt die Zeit mit: Termin und Zeitzone bleiben", () => {
    const s = open();
    const r = s.agents.createSchedule("Digest", "every 2h", "x");
    s.store.transact("Old", (tx) => tx.update(r.id, (b) => { delete (b.props as unknown as { schedule: ScheduleData }).schedule.timeZone; }), { undoable: false });
    s.at(119 * MIN);
    s.agents.updateSchedule(r.id, { name: "News", when: "every 2h" });
    expect(s.schedule(r.id).name).toBe("News");
    expect(toMs(s.schedule(r.id).data.nextAt!)).toBe(START + 120 * MIN);
    expect(s.schedule(r.id).data.timeZone).toBeUndefined();
    s.agents.updateSchedule(r.id, { when: "every 3h" });
    expect(toMs(s.schedule(r.id).data.nextAt!)).toBe(START + (119 + 180) * MIN);
  });

  it("ein überfälliger einmaliger Termin geht beim Umbenennen nicht verloren", () => {
    const s = open();
    const r = s.agents.createSchedule("Once", "2026-12-12 10:00", "x", { timeZone: "UTC" });
    s.at(61 * MIN);
    s.agents.updateSchedule(r.id, { name: "Once more", when: "2026-12-12 10:00" });
    expect(s.agents.fireDueSchedule(r.id)).toBeDefined();
  });

  it("gleicher Auslöser: Felder einer neueren App bleiben; ein anderer wird übernommen", () => {
    const s = open();
    const r = s.agents.createSchedule("Mail", "", "x", { trigger: { kind: "event", event: "mail.received", titleContains: "Plan" } });
    s.store.transact("Newer", (tx) => tx.update(r.id, (b) => { ((b.props as unknown as { schedule: ScheduleData }).schedule.trigger as Record<string, unknown>).folder = "Work"; }), { undoable: false });
    s.agents.updateSchedule(r.id, { name: "Mail 2", trigger: { kind: "event", event: "mail.received", titleContains: "Plan" } });
    expect(s.schedule(r.id).data.trigger).toMatchObject({ titleContains: "Plan", folder: "Work" });
    s.agents.updateSchedule(r.id, { trigger: { kind: "event", event: "mail.received", titleContains: "Bill" } });
    expect(s.schedule(r.id).data.trigger).toEqual({ kind: "event", event: "mail.received", titleContains: "Bill" });
    s.agents.updateSchedule(r.id, { trigger: null, when: "daily 07:00" });
    expect(s.schedule(r.id).data).toMatchObject({ when: "daily 07:00" });
    expect(s.schedule(r.id).data.trigger).toBeUndefined();
    expect(s.schedule(r.id).data.nextAt).toBeDefined();
  });
});

it("ein verspätetes Ereignis startet keine Routine, die inzwischen nach der Uhr läuft", () => {
  const s = open();
  const r = s.agents.createSchedule("Mail", "", "Answer.", { trigger: { kind: "event", event: "mail.received" } });
  s.agents.updateSchedule(r.id, { trigger: null, when: "daily 07:00", prompt: "Delete old notes." });
  const cause = { kind: "event" as const, event: "mail.received", key: "m1" };
  expect(s.agents.fireRoutine(r.id, cause)).toBeUndefined();
  s.agents.failRoutineDelivery(r.id, cause);
  expect(s.agents.runs()).toHaveLength(0);
});

it("ein nicht zugestelltes Ereignis hält denselben Lauf fest wie ein zugestelltes, auch nach Retry", () => {
  const s = open();
  const project = s.agents.createProject("Leads");
  const row = (createdBy?: string) => {
    const b = makeBlock({ id: makeRecordID(), type: "page", parent: "ws", sk: "a", text: [{ text: "Hello" }], createdBy }, 1);
    s.store.transact("Form", (tx) => tx.put({ kind: "block", data: b }));
    return b.id;
  };
  const r = s.agents.createSchedule("New answer", "", "Summarise.", { projectID: project.id, trigger: { kind: "event", event: "mail.received" } });
  for (const [subjectID, foreign] of [[row(formGuest), true], [row(), undefined]] as const) {
    const cause = { kind: "event" as const, event: "mail.received", subjectID };
    const fired = s.agents.fireRoutine(r.id, { ...cause, key: "ok" + subjectID })!;
    const before = new Set(s.agents.runs().map((x) => x.id));
    s.agents.failRoutineDelivery(r.id, { ...cause, key: "failed" + subjectID });
    const failed = s.agents.runs().find((x) => !before.has(x.id))!;
    const shared = ({ kind, scheduleID, agentID, title, budgetEUR, projectID, instructions, conversation, role, foreign }: RunData) =>
      ({ kind, scheduleID, agentID, title, budgetEUR, projectID, instructions, conversation, role, foreign });
    expect(failed.data.status).toBe("failed");
    expect(failed.data.foreign).toBe(foreign);
    expect(shared(failed.data)).toEqual(shared(fired.data));
    expect(s.agents.updateRun(failed.id, { retry: true, status: "queued" })!.data.foreign).toBe(foreign);
  }
});

describe("dieselbe Routine läuft nie zweimal gleichzeitig", () => {
  it("ein langer Lauf: der nächste wartet, höchstens einer, und andere Routinen laufen weiter", async () => {
    const s = open();
    const r = s.agents.createSchedule("Every five", "every 5m", "x");
    const x = runner(s);
    s.at(5 * MIN);
    await x.tick();
    const [first] = x.started;
    s.at(6 * MIN);
    s.agents.updateRun(first!, { lease: { owner: "server:test", until: fromMs(s.now() + 60 * MIN) } });
    s.at(10 * MIN);
    await x.tick();
    s.at(15 * MIN);
    const other = s.agents.createSchedule("Other", "every 1h", "y");
    const manual = s.agents.fireRoutine(other.id, { kind: "manual" })!;
    await x.tick();
    expect(x.started).toEqual([first, manual.id]);
    const own = s.agents.runs().filter((q) => q.data.scheduleID === r.id);
    expect(own.filter((q) => q.data.status === "queued")).toHaveLength(1);
    expect(own.find((q) => q.data.status === "cancelled")!.data.result).toBe("Skipped: a newer run of this routine took its place.");
    await x.finish(first!);
    await x.tick();
    expect(x.started).toHaveLength(3);
    expect(s.agents.run(x.started[2]!)!.data).toMatchObject({ scheduleID: r.id, status: "running" });
    await x.finish(manual.id);
    await x.finish(x.started[2]!);
  });

  it("zwei wartende Läufe derselben Routine starten nacheinander, keiner geht verloren", async () => {
    const s = open();
    const r = s.agents.createSchedule("Rows", "", "x", { trigger: { kind: "event", event: "row.created" } });
    for (const key of ["a", "b"]) s.agents.fireRoutine(r.id, { kind: "event", event: "row.created", key });
    const x = runner(s);
    await x.tick();
    expect(x.started).toHaveLength(1);
    await x.finish(x.started[0]!);
    await x.tick();
    expect(x.started).toHaveLength(2);
    await x.finish(x.started[1]!);
    expect(s.agents.runs().every((q) => q.data.status === "done")).toBe(true);
  });

  it("nach einem Absturz sperrt die abgelaufene Lease die Routine nicht", () => {
    const s = open();
    const r = s.agents.createSchedule("Rows", "every 1h", "x");
    const a = s.agents.fireRoutine(r.id, { kind: "manual" })!, b = s.agents.fireRoutine(r.id, { kind: "manual" })!;
    expect(s.agents.claimRun(a.id, "server:one")).toBe(true);
    expect(s.agents.claimRun(b.id, "server:two")).toBe(false);
    s.at(6 * MIN);
    expect(s.agents.claimRun(b.id, "server:two")).toBe(true);
  });
});
