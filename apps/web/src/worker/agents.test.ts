// BSD-195/196/160: Aufträge über die Worker-Schnittstelle (Host + Client über einen Testkanal, node:sqlite) – zuerst
// gespeichert, nach Neustart fortgesetzt, Plan = ein Undo-Schritt (⌘Z), Liste folgt per `agents`-Ereignis.
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FinishedPage } from "@based/brain/home";
import { fromMs, MAIN_AGENT_ID, RulesPlannerEngine, scheduleRunID, TaskRunner, toMs } from "@based/brain";
import { StoreClient } from "./client.js";
import { LOCAL_CALENDAR } from "@based/brain/calendar";
import { BrainClient } from "../brain/client.js";
import { clientRunBackend, clientTaskBackend, deviceCalendarFires, runBrainHost, TasksRuntime } from "../tasks/runtime.js";
import { AiConfig } from "../chat/aiConfig.js";
import { ServerRuntime } from "../chat/serverRuntime.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

let hosts: StoreHost[] = [];
const dirs: string[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(file: string) {
  const toHost = new Set<(e: { data: RequestMessage }) => void>();
  const toClient = new Set<(e: { data: Event }) => void>();
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const db = openNodeDatabase(file);
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let q = Promise.resolve();
  toHost.add((e) => { q = q.then(() => host.handle(e.data)); });
  return { host, client: new StoreClient(end) };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

describe("Aufträge über den Store-Worker", () => {
  it("E1-011, E1-013: ein überholter Stand wird nicht überschrieben, „Always allow“ hängt an den jetzigen Regeln an", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-project-conflict-"));
    dirs.push(dir);
    const { client } = setup(join(dir, "workspace.sqlite"));
    await client.init({});
    const { id } = await client.agents<{ id: string }>({ op: "createProject", name: "Alpha", goal: "Ship" });
    await client.agents({ op: "updateProject", id, patch: { status: "paused" }, expected: { status: "active" } });
    await expect(client.agents({ op: "updateProject", id, patch: { status: "done" }, expected: { status: "active" } })).rejects.toThrow("status changed elsewhere");
    expect(await client.agents({ op: "projects" })).toContainEqual(expect.objectContaining({ id, data: expect.objectContaining({ status: "paused" }) }));
    const budget = async () => (await client.agents<{ id: string; data: { budgetEUR?: number } }[]>({ op: "projects" })).find((p) => p.id === id)!.data.budgetEUR;
    await client.agents({ op: "updateProject", id, patch: { budgetEUR: 0 } });
    await expect(client.agents({ op: "updateProject", id, patch: { budgetEUR: 30 }, expected: { budgetEUR: 20 } })).rejects.toThrow("changed elsewhere");
    expect(await budget()).toBe(0);
    await client.agents({ op: "updateProject", id, patch: { budgetEUR: 30 }, expected: { budgetEUR: 0 } });
    expect(await budget()).toBe(30);
    // Priorität und Zieltag (#825): derselbe Schutz, auch gegen ein Feld, das vorher leer war.
    await client.agents({ op: "updateProject", id, patch: { priority: "high", targetDay: "2027-01-31" }, expected: { priority: null, targetDay: null } });
    await expect(client.agents({ op: "updateProject", id, patch: { priority: "low", targetDay: "2027-02-28" }, expected: { priority: null, targetDay: null } }))
      .rejects.toThrow("The priority and the target date changed elsewhere");
    expect(await client.agents({ op: "projects" })).toContainEqual(expect.objectContaining({ id, data: expect.objectContaining({ priority: "high", targetDay: "2027-01-31" }) }));
    await Promise.all(["create_page", "add_row"].map((allowTool) => client.agents({ op: "saveMain", patch: {}, allowTool })));
    const main = await client.agents<{ permissions: { rules: string } }>({ op: "main" });
    expect(main.permissions.rules).toMatch(/allow based\.create_page\nallow based\.add_row$/);
  });

  it("holt Ereignisse in der Ruhezeit nach dem Schließen der App nach, genau einmal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-routine-pending-"));
    dirs.push(dir);
    const file = join(dir, "workspace.sqlite");
    type Runs = { runs: { id: string; data: { trigger?: { event?: string; subjectTitle?: string } } }[] };
    const eventRuns = async (c: StoreClient) => (await c.agents<Runs>({ op: "snapshot" })).runs.filter((r) => r.data.trigger?.event === "page.created");
    const start = async () => { const w = setup(file); await w.client.init({}); return w; };

    const first = await start();
    await first.client.agents({ op: "createSchedule", name: "Sort", when: "", prompt: "File it", trigger: { kind: "event", event: "page.created" } });
    await first.client.command({ op: "createPage", title: "Written just before closing" });
    await settle();
    expect(await first.client.agents({ op: "routinesFlush" })).toBe(0); // noch in der Ruhezeit
    first.host.stop();

    const second = await start();
    expect(await second.client.agents({ op: "routinesFlush", nowMs: Date.now() + 120_000 })).toBe(1);
    expect((await eventRuns(second.client)).map((r) => r.data.trigger?.subjectTitle)).toEqual(["Written just before closing"]);
    await settle();
    second.host.stop();

    const third = await start();
    expect(await third.client.agents({ op: "routinesFlush", nowMs: Date.now() + 240_000 })).toBe(0);
    expect(await eventRuns(third.client)).toHaveLength(1);
  });

  it("persists agent-attributed memories and skills across a SQLite restart without giving chat direct write access", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-agent-memory-"));
    dirs.push(dir);
    const file = join(dir, "workspace.sqlite");
    const initial = setup(file);
    await initial.client.init({});
    const brain = new BrainClient(initial.client);
    await brain.ensure();
    const skill = await brain.saveSkill("Weekly review", "Review the week", "List open projects and next steps.");
    const agent = await initial.client.agents<{ id: string }>({ op: "createAgent", input: { name: "Planner", skills: [skill.id] } });
    const backend = clientRunBackend(initial.client);
    const job = await backend.createRun({ title: "Review", agentID: agent.id, kind: "schedule", status: "queued" });
    expect(job.data.system).toContain("List open projects and next steps.");
    const host = (await runBrainHost(initial.client, job.id))!;
    expect(host.specs.map((s) => s.name)).not.toContain("save_skill");
    expect((await initial.client.chatToolSpecs()).specs.map((s) => s.name)).not.toContain("remember");
    expect(host.isWrite("remember")).toBe(true);
    expect((await host.call("remember", { fact: "Not yet." })).isError).toBe(true);
    await backend.claimRun(job.id, "test");
    expect((await host.call("save_skill", {})).isError).toBe(true);
    const fact = "The Skylark team plans on Thursday mornings.";
    const saved = await host.call("remember", { fact, saved_by: { id: "wrong" } });
    expect(saved.isError, saved.text).toBe(false);
    await backend.updateRun(job.id, { status: "done", lease: null });
    expect((await host.call("remember", { fact: "Too late." })).isError).toBe(true);
    initial.host.stop();

    const { client } = setup(file);
    await client.init({});
    const memories = await new BrainClient(client).memories();
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({ title: fact, by: agent.id });
    expect(memories[0]!.body).toContain("based://run/" + job.id);
    const next = clientRunBackend(client);
    const run = await next.createRun({ title: "Review again", agentID: agent.id, kind: "schedule", status: "queued" });
    await next.claimRun(run.id, "test");
    const reloaded = (await runBrainHost(client, run.id))!;
    expect((await reloaded.call("recall", { query: "Skylark" })).text).toContain(fact);
    expect((await reloaded.call("load_skill", { name: "Weekly review" })).text).toContain("next steps");
  });

  it("only delegates synced Based events to the server and continues watching local calendars", async () => {
    const { client } = setup(":memory:");
    await client.init({});
    for (const serverCalendar of [true, false]) {
      await client.agents({ op: "createSchedule", name: serverCalendar ? "Server" : "Device", when: "", prompt: "Prepare",
        trigger: { kind: "event", event: "calendar.event", serverCalendar } });
    }
    const schedules = await clientRunBackend(client).schedules();
    const events = [LOCAL_CALENDAR.id, "external"].map((id) => ({
      id, title: "Planning", calendarID: id, startMs: 600_000, endMs: 3_600_000, allDay: false,
    }));
    const pairs = deviceCalendarFires(schedules, events, 0).map((f) =>
      schedules.find((s) => s.id === f.routineID)!.name + "/" + f.cause.subjectID);
    expect(pairs.sort()).toEqual(["Device/" + LOCAL_CALENDAR.id, "Device/external", "Server/external"]);
  });

  it("uses the same schedule slot ID as the server and never queues one slot twice", async () => {
    const { client } = setup(":memory:");
    await client.init({});
    const backend = clientRunBackend(client);
    await client.agents({ op: "createSchedule", name: "Daily", when: "every 2h", prompt: "Check deadlines" });
    const [row] = await backend.schedules();
    const at = row!.data.nextAt!;
    const now = toMs(at) + 1;
    const [first, duplicate] = await Promise.all([backend.fireDueSchedule!(row!.id, now), backend.fireDueSchedule!(row!.id, now)]);
    expect(first?.id).toBe(scheduleRunID(row!.id, at));
    expect(duplicate).toBeUndefined();
    expect(await backend.runs()).toHaveLength(1);
  });

  it("Serverfrage nach Neustart ohne lokales Modell anzeigen, nur zur Ausführung auf dem Server freigeben", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-server-approval-"));
    dirs.push(dir);
    const file = join(dir, "w.sqlite");
    const a = setup(file);
    await a.client.init({});
    const pending = { callID: "mail-1", name: "mail_send", arguments: { subject: "Draft", to: "client@example.org" }, server: "run:example" };
    const run = await clientRunBackend(a.client).createRun({ title: "Offer", agentID: MAIN_AGENT_ID, kind: "schedule", status: "needsYou", approval: pending });
    a.host.stop();
    const { client } = setup(file);
    await client.init({});
    const server = new ServerRuntime({ server: () => undefined });
    server.note({ executes: true, providers: [{ ready: true }] });
    const runtime = new TasksRuntime(client, new AiConfig(), () => server);
    await runtime.agentsTick();
    expect(runtime.getState().approvals).toEqual([{ runID: run.id, callID: pending.callID, name: pending.name, input: pending.arguments, expected: pending }]);
    runtime.agents.approve(run.id, pending.callID, true);
    await expect.poll(async () => (await clientRunBackend(client).runs())[0]?.data.status).toBe("queued");
    server.note(undefined);
    await runtime.agentsTick();
    expect((await clientRunBackend(client).runs())[0]!.data).toMatchObject({ status: "queued", resume: { ...pending, ok: true } });
    expect(runtime.getState().approvals).toEqual([]);
    expect(runtime.getState().active).toEqual([]);
  });

  it("Auftrag zuerst gespeichert, nach Neustart fortgesetzt; Plan ist ein ⌘Z-Schritt; Liste folgt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-tasks-"));
    dirs.push(dir);
    const file = join(dir, "w.sqlite");
    const a = setup(file);
    await a.client.init({});
    await a.client.agentSnapshot();
    // ohne Modell: gespeichert, wartet
    const noModel = new TaskRunner({ backend: clientTaskBackend(a.client), engine: () => undefined, today: () => "2026-11-10" });
    const t = await noModel.submit("Write a page about tea");
    await noModel.idle();
    await settle();
    expect(a.client.getState().agents?.tasks.map((x) => [x.title, x.data.state, x.data.waiting])).toEqual([["Write a page about tea", "received", "no model set up"]]);
    a.host.stop();

    const b = setup(file);
    await b.client.init({});
    const r = new TaskRunner({ backend: clientTaskBackend(b.client), engine: () => new RulesPlannerEngine(), today: () => "2026-11-10" });
    await r.resume();
    await settle();
    const snap = b.client.getState().agents ?? (await b.client.agentSnapshot());
    expect(snap.tasks[0]!.data.state).toBe("done");
    // Die Seite des Agenten und die Zeile seines Laufs in der Datenbank „Runs“ heißen gleich (24.12.2026).
    const named = () => [...b.client.getState().titles.values()].filter((x) => x === "Write a page about tea").length;
    expect(named()).toBe(2);
    expect(snap.runs.some((x) => x.data.kind === "main" && x.data.taskID === t.id)).toBe(true);
    expect(await b.client.command({ op: "undo" })).toBe("Main agent: Creates a page");
    await settle();
    // ⌘Z nimmt nur die Seite zurück, die Zeile des Laufs bleibt
    expect(named()).toBe(1);
  });
});

it("does not take the server queue on a lost connection or a missing subscription login", async () => {
  const { client } = setup(":memory:");
  await client.init({});
  const backend = clientRunBackend(client);
  await backend.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Wait for server" });
  const server = new ServerRuntime({ server: () => ({ url: "https://example.invalid", token: "fixture" }) });
  const runtime = new TasksRuntime(client, new AiConfig(), () => server);
  for (const state of [undefined, { executes: true, providers: [{ ready: false }] }, undefined]) {
    server.note(state);
    await runtime.agentsTick();
    expect((await backend.runs())[0]?.data.status).toBe("queued");
    expect(runtime.getState().active).toEqual([]);
  }
  server.note({ executes: false, providers: [] });
  expect(server.reservesQueue()).toBe(false);
});

it("continues a weekend of finished work across a SQLite worker restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-finished-"));
  dirs.push(dir);
  const file = join(dir, "home.sqlite");
  const first = setup(file);
  await first.client.init({});
  const sinceMs = Date.now() - 72 * 3_600_000;
  const backend = clientRunBackend(first.client);
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push((await backend.createRun({ title: "Weekend " + i, agentID: MAIN_AGENT_ID,
    status: "done", kind: "schedule", endedAt: fromMs(sinceMs), result: "Delivered" })).id);
  const query = { op: "finishedSince", sinceMs, limit: 7 } as const;
  const a = await first.client.agents<FinishedPage>(query);
  expect(a.items).toHaveLength(7);
  expect(a.nextCursor).toBeDefined();
  first.host.stop();
  const second = setup(file);
  await second.client.init({});
  const b = await second.client.agents<FinishedPage>({ ...query, cursor: a.nextCursor! });
  expect(b.nextCursor).toBeUndefined();
  expect([...a.items, ...b.items].map(item => item.runID)).toEqual(ids.sort());
  expect(b.items.every(it => it.context === "Delivered")).toBe(true);
  await expect(second.client.agents({ ...query, sinceMs: NaN })).rejects.toThrow();
  const cursor = { ...a.nextCursor!, throughMs: Date.now() + 86_400_000 };
  await expect(second.client.agents({ ...query, cursor })).rejects.toThrow("cursor");
});
