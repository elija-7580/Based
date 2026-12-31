// BSD-243: Zeitpläne laufen auch bei geschlossener App – der Server legt fällige Läufe als Run-Records an.
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { AgentRunner, AgentStore, ChatStore, fromMs, MAIN_AGENT_ID, scheduleRunID, putRecord, RUN_TYPE, SCHEDULE_TYPE, listRecords, ScriptedEngine, WorkspaceTools, type RunData, type ScheduleData } from "@based/brain";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import { createPage, MemoryPersistence, plainText, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { anthropicAgentEngine, serverModelFor } from "../src/agent-engine.js";
import { Scheduler, storeRunBackend } from "../src/scheduler.js";
import { startApp, TOKEN } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

describe("Server-Scheduler (BSD-243)", () => {
  it("fälliger Zeitplan eines eigenen Agenten → genau ein Lauf, auch nach langer Pause; deaktiviert → keiner", async () => {
    let now = Date.UTC(2026, 10, 11, 8, 0);
    const app = await startApp({ nowMillis: () => now, scheduleEvery: false });
    apps.push(app);
    const store = app.sync.store;
    const agent = new AgentStore(store, () => now).createAgent({ name: "Digest" }).id;
    const sched = (id: string, enabled: boolean) => ({ v: 1, when: "every 2h", prompt: "Summarise the inbox", agentID: agent, enabled, nextAt: fromMs(now - 60_000) }) satisfies ScheduleData;
    store.transact("s", (tx) => {
      putRecord(store, tx, SCHEDULE_TYPE, "11111111-1111-4111-8111-111111111111", "Inbox digest", sched("1", true));
      putRecord(store, tx, SCHEDULE_TYPE, "22222222-2222-4222-8222-222222222222", "Paused", sched("2", false));
    });
    expect(app.scheduler.tick()).toBe(1);
    const runs = listRecords<RunData>(store, RUN_TYPE);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe(scheduleRunID("11111111-1111-4111-8111-111111111111", fromMs(now - 60_000)));
    expect(runs[0]!.data).toMatchObject({ kind: "schedule", status: "queued", agentID: agent, instructions: "Summarise the inbox", scheduleID: "11111111-1111-4111-8111-111111111111" });
    // Gleich noch einmal: nichts (Termin ist weitergeschoben)
    expect(app.scheduler.tick()).toBe(0);
    // Server war 10 h aus: höchstens ein Nachhol-Lauf
    now += 10 * 3_600_000;
    expect(app.scheduler.tick()).toBe(1);
    expect(listRecords<RunData>(store, RUN_TYPE)).toHaveLength(2);
    const s = new AgentStore(store, () => now).schedules().find((x) => x.name === "Inbox digest")!;
    expect(s.data.nextAt! * 1000 + 978_307_200_000).toBeGreaterThan(now);
  });

  it("does not execute an orphaned routine as the main agent, even after a sync delay", async () => {
    let now = Date.UTC(2026, 10, 11, 8, 0);
    const store = new WorkspaceStore({ node: "offline", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store, () => now);
    const agent = agents.createAgent({ name: "Removed" });
    const schedule = agents.createSchedule("Brief", "every 10m", "Summarise", { agentID: agent.id });
    store.transact("Sync", (tx) => tx.update(agent.id, (b) => { b.trashedAt = store.now(); }), { undoable: false });
    now += 11 * 60_000;
    const scheduler = new Scheduler(store, { now: () => now, engine: () => { throw new Error("must not execute"); } });
    expect(await scheduler.cycle()).toBe(1);
    expect(await scheduler.cycle()).toBe(0);
    const run = agents.run(scheduleRunID(schedule.id, schedule.data.nextAt!));
    expect(run?.data).toMatchObject({ status: "cancelled", agentID: agent.id, result: expect.stringContaining("no longer exists") });
  });

  it("watches opted-in Based series once per occurrence, including moved and skipped dates", async () => {
    const first = Date.parse("2026-07-06T10:00:00Z"), day = 86_400_000;
    let now = first - 900_000;
    const store = new WorkspaceStore({ node: "calendar", persistence: new MemoryPersistence(), now: () => fromMs(now) });
    const agents = new AgentStore(store, () => now);
    const scheduler = () => new Scheduler(store, { now: () => now, engine: () => undefined });
    const fields = { title: "Review", allDay: false, startMs: first, endMs: first + 3_600_000, zone: "Europe/Vienna" };
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, recurrence: { frequency: "daily" } } });
    const range = { fromMs: now, toMs: first + 3 * day };
    const original = workspaceEvents(store, range);
    changeWorkspaceEvent(store, { kind: "delete", ref: original[1]!.ref!, scope: "occurrence" });
    changeWorkspaceEvent(store, { kind: "update", ref: workspaceEvents(store, range)[1]!.ref!, scope: "occurrence",
      fields: { ...fields, startMs: first + 2 * day + 3_600_000, endMs: first + 2 * day + 7_200_000 } });
    const trigger = { kind: "event" as const, event: "calendar.event", leadMinutes: 15 };
    agents.createSchedule("Device only", "", "Prepare", { trigger });
    expect(scheduler().tick()).toBe(0);
    const enabled = { ...trigger, serverCalendar: true };
    agents.createSchedule("Paused", "", "Prepare", { trigger: enabled, enabled: false });
    agents.createSchedule("Filtered", "", "Prepare", { trigger: { ...enabled, titleContains: "Lunch" } });
    const prep = agents.createSchedule("Work", "", "Prepare", { trigger: enabled });
    expect(new Scheduler(store, { now: () => now }).tick()).toBe(0);
    expect(scheduler().tick()).toBe(1);
    expect(scheduler().tick()).toBe(0);
    const [run] = agents.runs();
    expect(run!.data.scheduleID).toBe(prep.id);
    expect(run!.data.instructions).toContain("12:00 Europe/Vienna");
    expect(agents.claimRun(run!.id, "device")).toBe(false);
    expect(agents.claimRun(run!.id, "server")).toBe(true);
    const device = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), owner: "device",
      now: () => now + 600_000, engine: () => undefined });
    await device.tick();
    expect(agents.run(run!.id)?.data.status).toBe("running");
    now += day;
    expect(scheduler().tick()).toBe(0);
    now += day;
    expect(scheduler().tick()).toBe(0);
    now += 3_600_000;
    expect(scheduler().tick()).toBe(1);
    expect(scheduler().tick()).toBe(0);
    expect(agents.runs()).toHaveLength(2);
  });

  it("zero minutes runs at the first poll after start, never long after a meeting began", () => {
    const startMs = Date.parse("2026-07-06T08:30:00Z");
    let now = startMs - 5_000;
    const store = new WorkspaceStore({ node: "calendar", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store, () => now);
    const scheduler = new Scheduler(store, { now: () => now, engine: () => undefined });
    const trigger = { kind: "event" as const, event: "calendar.event", serverCalendar: true, leadMinutes: 0 };
    agents.createSchedule("Start", "", "Summarise", { trigger });
    changeWorkspaceEvent(store, { kind: "create", fields: { title: "Sync", startMs, endMs: startMs + 3_600_000, allDay: false } });
    expect(scheduler.tick()).toBe(0);
    now += 30_000;
    expect(scheduler.tick()).toBe(1);
    expect(scheduler.tick()).toBe(0);
    now += 60_000;
    agents.createSchedule("Late", "", "Summarise", { trigger });
    expect(scheduler.tick()).toBe(0);
  });

  it("Monatsbudget aufgebraucht → Lauf „cancelled“ mit Grund", async () => {
    // Der teure Lauf bekommt die echte Uhrzeit des Stores (startedAt), also muss „jetzt“ im selben Monat liegen.
    // Mit dem festen 11.11.2026 wurde der Test am 1.12. rot.
    const now = Date.now();
    const app = await startApp({ nowMillis: () => now, scheduleEvery: false });
    apps.push(app);
    const store = app.sync.store;
    const agents = new AgentStore(store, () => now);
    agents.saveMain((d) => { d.monthlyBudgetEUR = 1; });
    agents.createRun({ kind: "main", status: "done", agentID: MAIN_AGENT_ID, title: "Big", costEUR: 2 });
    store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, "33333333-3333-4333-8333-333333333333", "Daily", { v: 1, when: "every 2h", prompt: "x", agentID: MAIN_AGENT_ID, enabled: true, nextAt: fromMs(now - 1000) }));
    expect(app.scheduler.tick()).toBe(1);
    const r = listRecords<RunData>(store, RUN_TYPE).find((x) => x.data.kind === "schedule")!;
    expect(r.data.status).toBe("cancelled");
    expect(r.data.result).toMatch(/monthly budget used up/);
  });

  it("Teil 2: mit Modell führt der Server den fälligen Lauf aus und stellt Rückfragen zur Entscheidung in der App", async () => {
    const now = Date.UTC(2026, 10, 11, 8, 0);
    const app = await startApp({
      nowMillis: () => now, scheduleEvery: false,
      agentEngine: (store) => ({ policy, model }) => new ScriptedEngine({ tools: new WorkspaceTools(store), policy, label: "test/" + (model ?? "default"), script: [
        { tool: "create_page", input: { title: "Morning brief", markdown: "- all quiet" } },
        { text: "Wrote the brief." },
      ] }),
    });
    apps.push(app);
    const store = app.sync.store;
    expect(app.scheduler.executes).toBe(true);
    const info = await fetch(`${app.url}/sync/v2/info`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json() as Promise<{ agents?: { runsOnServer?: boolean } }>);
    expect(info.agents?.runsOnServer).toBe(true);
    new AgentStore(store, () => now).saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
    store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, "44444444-4444-4444-8444-444444444444", "Brief", { v: 1, when: "every 2h", prompt: "Write the morning brief", agentID: MAIN_AGENT_ID, enabled: true, nextAt: fromMs(now - 1000) }));
    expect(await app.scheduler.cycle()).toBe(1);
    await waitFor(() => listRecords<RunData>(store, RUN_TYPE).some((r) => r.data.status === "done"));
    const run = listRecords<RunData>(store, RUN_TYPE).find((r) => r.data.kind === "schedule")!;
    expect(run.data).toMatchObject({ status: "done", result: "Wrote the brief." });
    expect(run.data.chatID).toBeTruthy();
    expect(new ChatStore(store).get(run.data.chatID!)).toBeTruthy();
    expect(app.pages.searchPages("Morning brief").some((p) => p.title === "Morning brief")).toBe(true);

    // „Ask before edits“: keiner darf im Hintergrund schreiben, die Engine bleibt frei.
    new AgentStore(store, () => now).saveMain((d) => { d.permissions = { mode: "askEdits", rules: "" }; });
    store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, "55555555-5555-4555-8555-555555555555", "Asked", { v: 1, when: "every 2h", prompt: "Make a page", agentID: MAIN_AGENT_ID, enabled: true, nextAt: fromMs(now - 1000) }));
    await app.scheduler.cycle();
    await waitFor(() => listRecords<RunData>(store, RUN_TYPE).some((r) => r.data.status === "needsYou"));
    const asked = listRecords<RunData>(store, RUN_TYPE).find((r) => r.name === "Asked")!;
    expect(asked.data.approval).toMatchObject({ name: "create_page", server: expect.any(String) });
    expect(asked.data.lease).toBeUndefined();
    expect(app.scheduler.runner!.activeRuns).toEqual([]);
    expect(new ChatStore(store).load(asked.data.chatID!)).toContainEqual(expect.objectContaining({ type: "toolUse", name: "create_page" }));
    const client = new AgentRunner({ backend: storeRunBackend(new AgentStore(store), new ChatStore(store)), engine: () => undefined });
    await client.tick();
    client.approve(asked.id, asked.data.approval!.callID, false);
    await waitFor(() => new AgentStore(store).run(asked.id)?.data.status === "failed");
    await app.scheduler.cycle();
    expect(app.pages.searchPages("Morning brief").filter((p) => p.title === "Morning brief")).toHaveLength(1);
  });

  it.each(["Draft", "Changed"])("nach Neustart bleibt genau eine Frage. Nur die genehmigte Fassung wird ausgeführt (Wiederholung: %s)", async title => {
    const db = openNodeDatabase(":memory:");
    onTestFinished(() => db.close());
    new OwnerDevices(db);
    const store = new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store);
    const chats = new ChatStore(store);
    const r = agents.createRun({ kind: "subagent", title: "Website", instructions: "Build it", agentID: MAIN_AGENT_ID, status: "queued" });
    let called = 0;
    const scheduler = () => new Scheduler(store, { ledger: new EffectLedger(db), engine: ({ policy }) => {
      called++;
      return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [
        { tool: "create_page", input: called === 1 || title === "Draft" ? { title: "Draft", markdown: "First version" } : { title: "Changed", markdown: "Second version" } },
        { text: "Done" },
      ] });
    } });
    const before = scheduler();
    await before.cycle();
    await waitFor(() => agents.run(r.id)?.data.status === "needsYou");
    before.stop();
    const after = scheduler();
    await after.cycle();
    await after.cycle();
    expect(called).toBe(1);
    expect(after.runner!.pendingApprovals).toHaveLength(1);
    const client = new AgentRunner({ backend: storeRunBackend(agents, chats), engine: () => { throw new Error("No local execution"); } });
    await client.tick();
    const first = client.pendingApprovals[0]!;
    client.approve(r.id, first.call.id, true);
    await waitFor(() => agents.run(r.id)?.data.status === "queued");
    await client.tick();
    expect(agents.run(r.id)!.data.status).toBe("queued");
    await after.cycle();
    if (title === "Changed") {
      await waitFor(() => agents.run(r.id)?.data.status === "needsYou");
      expect(agents.run(r.id)?.data.approval).toMatchObject({
        callID: first.call.id, arguments: { title: "Changed", markdown: "Second version" },
      });
      expect([...store.blocks.values()].filter(b => b.type === "page")).toEqual([]);
      return;
    }
    await waitFor(() => agents.run(r.id)?.data.status === "done");
    expect([...store.blocks.values()].filter((b) => b.type === "page").map((b) => plainText(b.text))).toEqual(["Draft"]);
  });

  it("Mehrere Argumente: die gespeicherte Freigabe gilt, auch wenn der Speicher ihre Reihenfolge sortiert", async () => {
    const app = await startApp({ scheduleEvery: false,
      agentEngine: (store) => ({ policy }) => new ScriptedEngine({ policy, tools: new WorkspaceTools(store),
        script: [{ tool: "create_page", input: { title: "Offer", markdown: "Three options" } }, { text: "Created" }] }),
    });
    apps.push(app);
    const store = app.sync.store, agents = new AgentStore(store);
    const id = agents.createRun({ title: "Offer", kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID }).id;
    await app.scheduler.runner!.start(id);
    const asked = agents.run(id)!.data.approval!;
    // so kommt die Frage nach Speichern und Sync zurück: Schlüssel alphabetisch
    agents.updateRun(id, { approval: { ...asked, arguments: { markdown: "Three options", title: "Offer" } } });
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: () => undefined });
    await client.tick();
    client.approve(id, client.pendingApprovals[0]!.call.id, true);
    await waitFor(() => agents.run(id)?.data.status === "queued");
    await app.scheduler.runner!.start(id);
    expect(agents.run(id)?.data.status).toBe("done");
    expect(app.pages.searchPages("Offer")).toHaveLength(1);
  });

  it("eine nach dem Anzeigen geänderte Frage lässt sich nicht mehr mit der alten Karte erlauben", async () => {
    const store = new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store), chats = new ChatStore(store);
    const r = agents.createRun({ kind: "subagent", title: "Website", instructions: "Build it", agentID: MAIN_AGENT_ID, status: "queued" });
    const changed = { callID: "c1", name: "create_page", arguments: { title: "Changed" }, server: "run:1" };
    agents.updateRun(r.id, { status: "needsYou", approval: changed });
    const client = new AgentRunner({ backend: storeRunBackend(agents, chats), engine: () => { throw new Error("No local execution"); } });
    await client.tick();
    // Derselbe Call-Key, andere Eingabe nach Anzeige der Frage. Die alte Karte bleibt wirkungslos.
    agents.updateRun(r.id, { approval: { ...changed, arguments: { title: "New" } } });
    client.approve(r.id, changed.callID, true);
    await client.tick();
    expect(agents.run(r.id)!.data.status).toBe("needsYou");
    expect(agents.run(r.id)!.data.resume).toBeUndefined();
  });

  it("Reservierung blockiert die Freigabe nur vorübergehend. Ein alter Sync-Stand führt die Aktion kein zweites Mal aus", async () => {
    const app = await startApp({ scheduleEvery: false,
      agentEngine: (store) => ({ policy }) => new ScriptedEngine({ policy, tools: new WorkspaceTools(store),
        script: [{ tool: "create_page", input: { title: "One draft only" } }, { text: "Created" }] }),
    });
    apps.push(app);
    const store = app.sync.store;
    const agents = new AgentStore(store);
    const projectID = agents.createProject("Studio").id;
    agents.updateProject(projectID, { budgetEUR: 2 });
    const id = agents.createRun({ title: "Review draft", kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, projectID }).id;
    const runner = app.scheduler.runner!;
    await runner.start(id);
    expect(agents.run(id)?.data.budgetHold).toBeUndefined();
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: () => undefined });
    await client.tick();
    client.approve(id, client.pendingApprovals[0]!.call.id, true);
    await waitFor(() => agents.run(id)?.data.status === "queued");
    const resume = agents.run(id)!.data.resume!;
    const other = agents.createRun({ title: "Other", kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, projectID });
    agents.updateRun(other.id, { reserveUSD: "remaining" });
    await runner.start(id);
    expect(agents.run(id)?.data).toMatchObject({ status: "queued", resume });
    expect(app.pages.searchPages("One draft only")).toHaveLength(0);
    agents.updateRun(other.id, { status: "done" });
    await runner.start(id);
    expect(agents.run(id)?.data.status).toBe("done");
    expect(app.pages.searchPages("One draft only")).toHaveLength(1);
    agents.updateRun(id, { status: "queued", resume });
    await runner.start(id);
    expect(agents.run(id)?.data).toMatchObject({ status: "failed", result: expect.stringContaining("already used") });
    expect(app.pages.searchPages("One draft only")).toHaveLength(1);
  });

  it("ohne Modell bleibt der Lauf „queued“ (die App führt ihn aus); Modellwahl", async () => {
    const now = Date.UTC(2026, 10, 11, 8, 0);
    const app = await startApp({ nowMillis: () => now, scheduleEvery: false });
    apps.push(app);
    expect(app.scheduler.executes).toBe(false);
    const info = await fetch(`${app.url}/sync/v2/info`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json() as Promise<{ agents?: { runsOnServer?: boolean } }>);
    expect(info.agents?.runsOnServer).toBe(false);
    const store = app.sync.store;
    store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, "66666666-6666-4666-8666-666666666666", "Daily", { v: 1, when: "every 2h", prompt: "x", agentID: MAIN_AGENT_ID, enabled: true, nextAt: fromMs(now - 1000) }));
    expect(await app.scheduler.cycle()).toBe(1);
    expect(listRecords<RunData>(store, RUN_TYPE)[0]!.data.status).toBe("queued");
    expect(serverModelFor(undefined, "d")).toBe("d");
    expect(serverModelFor("anthropic/claude-opus-5-5", "d")).toBe("claude-opus-5-5");
    expect(serverModelFor("openai/gpt-5", "d")).toBe("d");
    expect(serverModelFor("claude-haiku-5", "d")).toBe("claude-haiku-5");
    // BSD-392: Agent über 80 % Budget → Low-Modell des Servers (BASED_AGENT_LOW_MODEL), genaue Wahl bleibt
    const lowStore = new WorkspaceStore({ node: "low", persistence: new MemoryPersistence() });
    const make = anthropicAgentEngine(lowStore, { apiKey: "k", model: "claude-sonnet-5", lowModel: "claude-haiku-5" });
    const policy = { mode: "free" as const };
    expect((make({ policy, forceLow: true }) as { label: string }).label).toContain("claude-haiku-5");
    expect((make({ policy }) as { label: string }).label).toContain("claude-sonnet-5");
    expect((make({ policy, forceLow: true, model: "anthropic/claude-opus-5" }) as { label: string }).label).toContain("claude-opus-5");
  });
  it("Routinen mit Auslösern: Änderungen, die auf dem Server entstehen, feuern; was über den Sync kommt, nicht; neue Mail", async () => {
    let now = Date.UTC(2026, 11, 11, 8, 0);
    const app = await startApp({ nowMillis: () => now, scheduleEvery: false });
    apps.push(app);
    const store = app.sync.store;
    const agents = new AgentStore(store, () => now);
    const pages = agents.createSchedule("New notes", "", "Summarise the page.", { trigger: { kind: "event", event: "page.created" } });
    const mail = agents.createSchedule("Mail", "", "Sort it.", { trigger: { kind: "event", event: "mail.received", fromContains: "anna" } });
    app.scheduler.start();
    // auf dem Server angelegt (z. B. über MCP)
    createPage(store, { title: "Written on the server" });
    // von einem anderen Gerät über den Sync
    const phone = new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() });
    createPage(phone, { title: "From the phone" });
    store.applyRemote(phone.allRecords());
    expect(app.scheduler.tick()).toBe(0); // noch nicht ruhig
    now += 61_000;
    expect(app.scheduler.tick()).toBe(1);
    const runs = listRecords<RunData>(store, RUN_TYPE);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.data).toMatchObject({ kind: "schedule", status: "queued", scheduleID: pages.id, trigger: { kind: "event", event: "page.created", subjectTitle: "Written on the server" } });
    const m = { messageId: "m1", subject: "Invoice", from: { address: "anna@example.com" } };
    expect(app.scheduler.mailReceived(m)).toBe(1);
    expect(app.scheduler.mailReceived(m)).toBe(0);
    expect(app.scheduler.mailReceived({ ...m, messageId: "m2", from: { address: "bob@example.com" } })).toBe(0);
    expect(listRecords<RunData>(store, RUN_TYPE).filter((r) => r.data.scheduleID === mail.id)).toHaveLength(1);
    app.scheduler.stop();
  });
});

async function waitFor(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
}
