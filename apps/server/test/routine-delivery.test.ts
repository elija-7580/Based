// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { scheduleActivity, AgentStore, WorkspaceTools, causeOf, fromMs, saveQuickCapture, ScriptedEngine, toMs } from "@based/brain";
import { homeModel } from "@based/brain/home";
import { runNotifications } from "@based/brain/inbox";
import { changeWorkspaceEvent } from "@based/brain/calendar";
import { addRow, createTaskTracker, derivedID, WorkspaceStore, MemoryPersistence } from "@based/core";
import { auth, startApp } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); vi.restoreAllMocks(); });

/** Mehr als genug: Die Warteschlange braucht je zwei Läufe einen Durchgang. */
const MAX_TURNS = 50;

/**
 * Wartet in Durchgängen der Ereignisschleife statt in Millisekunden. Hält die Maschine den Prozess an (langsame Platte,
 * volle CPU), lief sonst die Frist von `vi.waitFor` ab, bevor der schon gestellte Anstoß (`setImmediate`) drankam. Ein
 * verlorener Anstoß fällt weiter auf: Der nächste Takt kommt hier erst nach einer Stunde.
 */
async function eventLoopUntil(reached: () => boolean): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS && !reached(); turn++) await new Promise<void>((resolve) => { setImmediate(resolve); });
}

it("delivers clock, row, calendar, capture and mail across a restart during settling", async () => {
  let now = Date.UTC(2026, 11, 17, 5);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const db = join(mkdtempSync(join(tmpdir(), "routine-")), "workspace.sqlite");
  const model = new ScriptedEngine({ script: [{ text: "Completed" }] });
  const start = () => startApp({ db, nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => model });
  const before = await start();
  const store = before.sync.store;
  const agents = new AgentStore(store, () => now);
  const tracker = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Original");
  agents.createSchedule("Clock", "every 10m", "Catch up", { budgetEUR: 0.25 });
  agents.createSchedule("Capture", "", "File", { trigger: { kind: "event", event: "capture.received" } });
  agents.createSchedule("Mail", "", "Sort", { trigger: { kind: "event", event: "mail.received", fromContains: "anna" } });
  agents.createSchedule("Row", "", "Review", { trigger: { kind: "event", event: "row.changed", databaseID: tracker.databaseID } });
  agents.createSchedule("Calendar", "", "Prepare", { trigger: { kind: "event", event: "calendar.event", leadMinutes: 15, serverCalendar: true } });
  changeWorkspaceEvent(store, { kind: "create", fields: { title: "Review", startMs: now + 30 * 60_000, endMs: now + 50 * 60_000, zone: "Europe/Berlin", allDay: false } });
  store.setText(row, "Changed");
  const capture = { id: "watch-1", source: "watch" as const, at: now, text: "A new idea" };
  saveQuickCapture(store, capture);
  expect(model.requests).toHaveLength(0);
  await before.close();
  now += 21 * 60_000;
  const after = await start();
  apps.push(after);
  const current = new AgentStore(after.sync.store, () => now);
  saveQuickCapture(after.sync.store, capture);
  const mail = { account: "work", messageId: "message", subject: "News", from: { address: "anna@example.org" } };
  expect(after.scheduler.mailReceived({ ...mail, from: { address: "ben@example.org" } })).toBe(0);
  expect(after.scheduler.mailReceived(mail)).toBe(1);
  expect(after.scheduler.mailReceived(mail)).toBe(0);
  await after.scheduler.cycle();
  const done = () => current.runs().filter((r) => r.data.status === "done");
  await eventLoopUntil(() => done().length === 5);
  expect(done()).toHaveLength(5);
  expect(current.runs().map((r) => causeOf(r.data)?.event ?? "clock").sort()).toEqual(["calendar.event", "capture.received", "clock", "mail.received", "row.changed"]);
  expect(current.runs().find((r) => r.name === "Clock")?.data).toMatchObject({ budgetEUR: 0.25, trigger: { missed: 1 } });
  expect(current.runs().every((r) => typeof r.data.budgetEUR === "number")).toBe(true);
  await after.scheduler.cycle();
  expect(model.requests).toHaveLength(5);
});

it("requires explicit MCP rights, validates time zones and reports the budget and legacy zone", async () => {
  const app = await startApp({ scheduleEvery: false });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  const client = new Client({ name: "outside", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const args = { when: "daily 07:00", prompt: "Prepare", timeZone: "Europe/Berlin", budget_eur: 0.4 };
  try {
    expect(JSON.stringify((await call("create_schedule", args)).content)).toContain("Asked");
    expect(agents.schedules()).toHaveLength(0);
    const project = agents.createProject("Finance");
    expect(JSON.stringify((await call("create_schedule", { ...args, project: project.name })).content)).toContain("Asked");
    expect(agents.runs().some((r) => JSON.stringify(r.data.approval?.arguments).includes(project.id))).toBe(true);
    agents.saveMain((d) => { d.permissions.rules = "allow based.create_schedule\nallow based.update_schedule"; });
    expect((await call("create_schedule", { ...args, timeZone: "Bad/Zone" })).isError).toBe(true);
    expect((await call("create_schedule", args)).isError).not.toBe(true);
    const [schedule] = agents.schedules();
    expect(schedule!.data).toMatchObject({ timeZone: "Europe/Berlin", budgetEUR: 0.4 });
    expect(new Date(toMs(schedule!.data.nextAt!)).toLocaleTimeString("en-GB", { timeZone: args.timeZone })).toBe("07:00:00");
    expect(JSON.stringify((await call("list_schedules", {})).content)).toContain("Europe/Berlin");
    agents.store.transact("legacy", (tx) => tx.update(schedule!.id, (b) => { delete (b.props as { schedule: Record<string, unknown> }).schedule.timeZone; }));
    expect(JSON.stringify((await call("list_schedules", {})).content)).toContain("no saved time zone");
    expect((await call("update_schedule", { id: schedule!.id, timeZone: "Europe/Vienna" })).isError).not.toBe(true);
    expect(agents.schedules()[0]!.data.timeZone).toBe("Europe/Vienna");
    expect((await call("create_schedule", { trigger: { event: "capture.received" }, prompt: "File", budget_eur: 0 })).isError).not.toBe(true);
    const receipt = agents.schedules().find((s) => s.name === "File")!;
    expect(receipt.data.trigger).toMatchObject({ event: "capture.received" });
    const blocked = agents.fireRoutine(receipt.id, { kind: "event", event: "capture.received", key: "1" });
    expect(blocked?.data).toMatchObject({ status: "cancelled", result: "Skipped: routine budget is zero" });
    expect(JSON.stringify((await call("inbox", {})).content)).toContain("routine budget is zero");
    expect((await call("create_schedule", { ...args, agentID: "other" })).isError).toBe(true);
    expect(JSON.stringify((await call("update_schedule", { id: schedule!.id, delete: true })).content)).toContain("Asked");
    expect(agents.schedules()).toHaveLength(2);
    expect((await call("update_schedule", { id: receipt.id, timeZone: "Europe/Berlin" })).isError).toBe(true);
    const helper = agents.createAgent({ name: "Another" });
    const owned = agents.createSchedule("Private", "daily 07:00", "Internal", { agentID: helper.id });
    expect(JSON.stringify((await call("update_schedule", { id: owned.id, prompt: "Changed" })).content)).toContain("Asked");
    expect(agents.schedules().find((s) => s.id === owned.id)?.data.prompt).toBe("Internal");
    agents.saveMain((d) => { d.permissions.rules = "deny based.create_schedule"; });
    expect((await call("create_schedule", args)).isError).toBe(true);
  } finally { await client.close(); }
});

it.each([true, false])("reports missed meetings and finishes orphaned runs that had written nothing (checked before shutdown %s)", async (checked) => {
  let now = Date.UTC(2026, 11, 17, 6);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const db = join(mkdtempSync(join(tmpdir(), "calendar-")), "calendar.sqlite");
  const model = new ScriptedEngine({ script: [{ text: "Done" }] });
  const start = () => startApp({ db, nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => model });
  const before = await start();
  const agents = new AgentStore(before.sync.store, () => now);
  const schedule = agents.createSchedule("Calendar", "", "Prepare", { trigger: { kind: "event", event: "calendar.event", leadMinutes: 0, serverCalendar: true } });
  changeWorkspaceEvent(agents.store, { kind: "create", fields: { title: "Meeting", startMs: now + 300_000, endMs: now + 600_000, allDay: false } });
  if (checked) before.scheduler.tick();
  const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
  expect(agents.claimRun(run.id, "server:old", 300)).toBe(true);
  await before.close();
  now += 900_000;
  const after = await start();
  apps.push(after);
  const current = new AgentStore(after.sync.store, () => now);
  current.updateSchedule(schedule.id, { prompt: "Updated" });
  await after.scheduler.cycle();
  await after.scheduler.cycle();
  await vi.waitFor(() => expect(current.run(run.id)?.data.status).toBe("done"));
  const snapshot = current.snapshot();
  expect(snapshot.runs).toHaveLength(2);
  expect(scheduleActivity(schedule, current.runs()).missed).toBe(1);
  expect(homeModel({ snapshot, frame: "today", nowMs: now, approvals: [] }).done).toEqual(expect.arrayContaining([
    expect.objectContaining({ state: "failed", detail: expect.stringContaining("Skipped:") }),
  ]));
  expect(runNotifications({ runs: snapshot.runs, agentName: () => "Agent" }, now).filter((n) => n.data.kind === "routineFailed")).toHaveLength(1);
  expect(model.requests).toHaveLength(1);
});

it("only runs new capture receipts from sync and isolates a failed delivery from the next one", async () => {
  let now = Date.now();
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => undefined });
  apps.push(app);
  const store = app.sync.store;
  const agents = new AgentStore(store);
  const phone = new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() });
  const old = { id: "previous", at: now, source: "watch" as const, text: "Before" };
  saveQuickCapture(store, old);
  const trigger = { kind: "event" as const, event: "capture.received" };
  const first = agents.createSchedule("First", "", "First", { trigger });
  const second = agents.createSchedule("Second", "", "Second", { trigger });
  store.transact("Read", (tx) => tx.update(derivedID("capture-inbox-v1", old.source, old.id), (b) => {
    (b.props as { notification: { state: string } }).notification.state = "read";
  }));
  expect(app.scheduler.routines.waiting).toBe(0);
  const archive = new WorkspaceStore({ node: "offline", persistence: new MemoryPersistence(), now: () => fromMs(now - 86_400_000) });
  saveQuickCapture(archive, { ...old, id: "historical", at: now - 86_400_000 });
  store.applyRemote(archive.allRecords());
  expect(app.scheduler.routines.waiting).toBe(0);
  saveQuickCapture(phone, { ...old, id: "new", text: "From the phone" });
  const records = phone.allRecords();
  store.applyRemote(records.filter((r) => r.kind === "block" && r.data.type === "notification"));
  app.scheduler.tick();
  now += 31 * 60_000;
  expect(app.scheduler.tick()).toBe(0);
  expect(app.scheduler.routines.waiting).toBe(2);
  store.applyRemote(records);
  expect(app.scheduler.routines.waiting).toBe(2);
  vi.spyOn(AgentStore.prototype, "fireRoutine").mockImplementationOnce(() => { throw new Error("Fixture"); });
  expect(app.scheduler.tick()).toBe(1);
  expect(app.scheduler.routines.waiting).toBe(1);
  now += 5001;
  expect(app.scheduler.tick()).toBe(1);
  expect(agents.runs().map((r) => r.data.scheduleID).sort()).toEqual([first.id, second.id].sort());
  agents.updateSchedule(first.id, { enabled: false });
  saveQuickCapture(store, { ...old, id: "pause" });
  expect(app.scheduler.routines.waiting).toBe(1);
  agents.updateSchedule(second.id, { enabled: false });
  expect(app.scheduler.routines.waiting).toBe(0);
});

it("an agent cannot silently create a recurring main-agent job even with a broad allow rule", async () => {
  const app = await startApp({
    scheduleEvery: 3_600_000,
    agentEngine: (store) => ({ policy }) => new ScriptedEngine({ tools: new WorkspaceTools(store), policy, script: [
      { tool: "create_schedule", input: { when: "daily 07:00", prompt: "Delegated" } }, { text: "Done" },
    ] }),
  });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  const agent = agents.createAgent({ name: "Helper" });
  const run = agents.createRun({ kind: "subagent", status: "queued", agentID: agent.id, title: "Delegate" });
  await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("needsYou"));
  expect(agents.run(run.id)?.data.approval?.server).toBeTruthy();
  expect(agents.schedules()).toHaveLength(0);
});

it("keeps processing calendar rules and reports persistent event errors", async () => {
  let now = Date.now();
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => undefined });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  const trigger = { kind: "event" as const, event: "calendar.event", serverCalendar: true, leadMinutes: 10 };
  agents.createSchedule("Calendar", "", "Check", { trigger });
  agents.createSchedule("Next", "", "Prepare", { trigger });
  changeWorkspaceEvent(agents.store, { kind: "create", fields: { title: "Meeting", startMs: now + 300_000, endMs: now + 600_000, allDay: false } });
  const fail = () => { throw new Error("Fixture"); };
  const mock = vi.spyOn(AgentStore.prototype, "fireRoutine").mockImplementationOnce(fail);
  expect(app.scheduler.tick()).toBe(1);
  expect(app.scheduler.tick()).toBe(1);
  agents.createSchedule("Ideas", "", "File", { trigger: { kind: "event", event: "capture.received" } });
  saveQuickCapture(agents.store, { id: "idea", at: now, source: "watch", text: "Inbox" });
  agents.createSchedule("Broken calendar", "", "Prepare", { trigger });
  mock.mockImplementation(fail);
  for (let attempt = 0; attempt < 3; attempt++) {
    app.scheduler.tick();
    now += 60_000;
  }
  expect(app.scheduler.routines.waiting).toBe(0);
  expect(agents.runs().find((r) => r.name === "Broken calendar")?.data.status).toBe("failed");
  expect(agents.runs().find((r) => r.name === "Ideas")?.data).toMatchObject({ status: "failed", result: expect.stringContaining("retry") });
});

it("stops a priced routine at its own limit before continuing", async () => {
  const model = new ScriptedEngine({ script: [
    { event: { type: "usage", inputTokens: 1, outputTokens: 1, costUSD: 0.1 } },
    { wait: 5 }, { text: "Never continue" },
  ] });
  const app = await startApp({ scheduleEvery: 3_600_000, agentEngine: () => () => model });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  agents.saveMain((d) => { d.eurPerUSD = 1; });
  const s = agents.createSchedule("Limited", "", "File", { trigger: { kind: "event", event: "capture.received" }, budgetEUR: 0.1 });
  const run = agents.fireRoutine(s.id, { kind: "event", event: "capture.received", key: "price" })!;
  await vi.waitFor(() => expect(agents.run(run.id)?.data).toMatchObject({ status: "failed", result: "Stopped: run budget of 0.10 € reached" }));
});
