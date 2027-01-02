// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentRunner, AgentStore, APPROVED_UNCONFIRMED, BUDGET_BUSY, ChatStore, fromMs, MAIN_AGENT_ID, RUN_NEW, RUN_TYPE, runStep, updateRecord, type AgentRunnerOptions, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it } from "vitest";
import type { App } from "../src/app.js";
import { RunClaims } from "../src/run-claims.js";
import { storeRunBackend } from "../src/scheduler.js";
import { post, startApp } from "./helpers.js";

let app: (App & { url: string }) | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

it("ein Versuch eines Laufs geht an das erste Gerät, das fragt, für die Dauer einer Lease", async () => {
  let now = Date.now();
  app = await startApp({ db: ":memory:", scheduleEvery: false, nowMillis: () => now });
  const ask = async (run: string, owner: string, attempt = "0.0") => (await post(app!.url + "/agents/v1/runs/claim", { run, attempt, owner })).body?.granted;
  expect(await Promise.all([ask("r1", "a"), ask("r1", "b")]).then((x) => x.sort())).toEqual([false, true]);
  expect(await ask("r2", "a")).toBe(true);
  // Antwort verloren: dieselbe Kennung fragt noch einmal.
  expect(await ask("r2", "a")).toBe(true);
  expect(await ask("r2", "b")).toBe(false);
  expect(await ask("r2", "b", "0.1")).toBe(true);
  // App nach der Zusage beendet: Nach der Frist übernimmt ein anderes Gerät.
  now += 300_001;
  expect(await ask("r2", "b")).toBe(true);
  expect((await post(app.url + "/agents/v1/runs/claim", { run: "r3" })).status).toBe(400);
  expect((await post(app.url + "/agents/v1/runs/claim", { run: "r3", attempt: "0.0", owner: "a" }, {})).status).toBe(401);
});

it("was am Lauf steht, zählt: fertig oder woanders in Arbeit wird nicht vergeben", async () => {
  app = await startApp({ db: ":memory:", scheduleEvery: false });
  const agents = new AgentStore(app.sync.store);
  const run = (status: "queued" | "running" | "done", extra = {}) => agents.createRun({ kind: "subagent", status, agentID: MAIN_AGENT_ID, title: "x", instructions: "x", ...extra }).id;
  const ask = async (id: string, owner = "b", attempt = "0.0") => (await post(app!.url + "/agents/v1/runs/claim", { run: id, attempt, owner })).body?.granted;
  const lease = { owner: "a", until: fromMs(Date.now()) + 100 };
  const done = run("done");
  expect(await ask(done)).toBe(false);
  expect(await ask(done, "b", "1.0")).toBe(true);
  expect(await ask(run("running", { lease }))).toBe(false);
  expect(await ask(run("running", { lease }), "a")).toBe(true);
  expect(await ask(run("running", { lease: { ...lease, until: 1 } }))).toBe(true);
  expect(await ask(run("queued"))).toBe(true);
});

it("die Prüfpflicht des Plans gilt auch für Läufe, die eine ältere App ohne Sperreinträge angelegt hat", async () => {
  app = await startApp({ db: ":memory:", scheduleEvery: false });
  const agents = new AgentStore(app.sync.store);
  const ask = async (id: string) => (await post(app!.url + "/agents/v1/runs/claim", { run: id, attempt: "0.0", owner: "old-app" })).body?.granted;
  const author = agents.createAgent({ name: "Author" }).id;
  const reviewer = agents.createAgent({ name: "Reviewer" }).id;
  const plan = agents.startPlan(agents.createPlan({ name: "Report", nodes: [
    { id: "data", title: "Collect figures", agentID: author, acceptance: ["Every figure names its source"] },
    { id: "check", title: "Final review", agentID: reviewer, review: true, dependsOn: ["data"] },
    { id: "publish", title: "Prepare the handout", agentID: author, dependsOn: ["check"] },
  ] }).id);
  const run = (step: string): string => plan.data.nodes.find((n) => n.id === step)!.runID!;
  const known = new Set(agents.runs().map((r) => r.id));
  app.sync.store.transact("Old app", (tx) => {
    for (const id of known) updateRecord<RunData>(tx, RUN_TYPE, id, (d) => {
      delete d.review;
      delete d.reviewed;
      if (d.dependsOn) d.dependsOn = d.dependsOn.filter((dep) => known.has(dep));
    });
  });

  expect(await ask(run("data"))).toBe(true);
  for (const step of ["data", "check"]) agents.updateRun(run(step), { status: "done", lease: null, result: "41 visitors. Source: counter log." });

  expect(await ask(run("publish"))).toBe(false);
});

const later = 300_001;
type Known = Partial<RunData> & Pick<RunData, "status">;
function claims(known: () => Known | undefined, executes = false) {
  const at = { now: Date.now() };
  const c = new RunClaims(() => known() as RunData | undefined, () => at.now, () => executes);
  return { at, ask: (owner: string, attempt = "0.0") => c.claim({ run: "r", attempt, owner }) };
}
const mail = { callID: "c1", name: "send_mail", arguments: { to: "x@example.org" } };

it("ein älterer Versuch wird nicht vergeben, auch wenn der Lauf danach fertig wurde", () => {
  const { ask } = claims(() => ({ status: "done", retryCount: 1 }));
  expect(ask("laptop", "0.0")).toBe(false);
  expect(ask("laptop", "0.3")).toBe(false);
  expect(ask("laptop", "1.0")).toBe(false);
  expect(ask("laptop", "1.1")).toBe(true);
});

it("solange ein anderes Gerät daran arbeitet, gibt es auch keinen neuen Versuch", () => {
  const { ask } = claims(() => ({ status: "running", lease: { owner: "a", until: fromMs(Date.now()) + 100 } }));
  expect(ask("b", "0.1")).toBe(false);
  expect(ask("b", "1.0")).toBe(false);
  expect(ask("a", "0.1")).toBe(true);
});

it("ein erlaubter Aufruf geht an ein Gerät; meldet es sich nicht mehr, wird er nicht noch einmal vergeben", () => {
  let known: Known = { status: "needsYou", approval: mail };
  const { at, ask } = claims(() => known);
  const step = runStep({ resume: { ...mail, ok: true } });
  // Die Zustimmung kennt der Server noch nicht; ohne sie und für einen anderen Aufruf gibt es nichts.
  expect(ask("a")).toBe(false);
  expect(ask("a", runStep({ resume: { ...mail, callID: "c0", ok: true } }))).toBe(false);
  expect(ask("b", step)).toBe(true);
  known = { status: "queued", resume: { ...mail, ok: true } };
  expect(ask("a", step)).toBe(false);
  expect(ask("b", step)).toBe(true);
  expect(ask("a")).toBe(false);
  at.now += later;
  expect(ask("a", step)).toBe("uncertain");
  // Zurückgegeben, bevor etwas geschah (Budget reserviert): dann schon.
  known = { ...known, result: BUDGET_BUSY };
  expect(ask("a", step)).toBe(true);
  for (const status of ["running", "done"] as const) {
    known = { status };
    expect(ask("c", step)).toBe(false);
  }
});

it("führt der Server selbst aus, legen Geräte Läufe nur an, jeden einmal", () => {
  const run: { known?: Known } = {};
  const { ask } = claims(() => run.known, true);
  expect(ask("a")).toBe(false);
  expect(ask("a", RUN_NEW)).toBe(true);
  expect(ask("b", RUN_NEW)).toBe(false);
  run.known = { status: "done" };
  expect(ask("a", RUN_NEW)).toBe(false);
});

// MARK: Geräte mit eigenem Runner; der Abgleich ist von Hand

function device(node: string) {
  const store = new WorkspaceStore({ node, persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  return { store, agents, backend: storeRunBackend(agents, new ChatStore(store)) };
}
type Device = ReturnType<typeof device>;
const sync = (from: Device, ...to: Device[]) => { for (const d of to) d.store.applyRemote([...from.store.blocks.values()].map((b) => ({ kind: "block" as const, data: structuredClone(b) })), []); };

function rig() {
  const a = device("a"), b = device("b"), server = device("s"), at = { now: Date.now() }, begun: string[] = [];
  const shared = new RunClaims((id) => server.agents.run(id)?.data, () => at.now);
  const runner = (d: Device, owner: string, more: Partial<AgentRunnerOptions> = {}) => new AgentRunner({
    backend: d.backend, owner, reserve: (run, attempt, o) => Promise.resolve(shared.claim({ run, attempt, owner: o })),
    engine: () => ({ label: "x", async *run() { begun.push(owner); yield { type: "text", text: "Sent." }; } }), ...more,
  });
  return { a, b, server, at, begun, runner };
}
const idle = (...r: AgentRunner[]) => expect.poll(() => r.flatMap((x) => x.activeRuns)).toEqual([]);

it("nach „Allow“ führt nur ein Gerät den Aufruf aus, auch wenn der Lauf noch warten muss", async () => {
  const { a, b, server, begun, runner } = rig(), scheduleID = "77777777-7777-4777-8777-777777777777";
  const busy = b.agents.createRun({ kind: "schedule", scheduleID, trigger: { kind: "manual" }, status: "running", agentID: MAIN_AGENT_ID, title: "other", lease: { owner: "c", until: fromMs(Date.now()) + 300 } }).id;
  const id = b.agents.createRun({ kind: "schedule", scheduleID, trigger: { kind: "manual" }, status: "needsYou", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "mail", approval: mail }).id;
  sync(b, a, server);
  const ra = runner(a, "a"), rb = runner(b, "b");
  await rb.tick(false);
  expect(await rb.approve(id, "c1", true)).toBe(true);
  await new Promise((r) => setTimeout(r, 20));
  expect(begun).toEqual([]);
  b.agents.updateRun(busy, { status: "done", lease: null });
  sync(b, a, server);
  await Promise.all([ra.tick(false), rb.tick(false)]);
  await idle(ra, rb);
  expect(begun).toHaveLength(1);
});

it("kommt ein erlaubter Aufruf zurück, den dieses Gerät schon begonnen hat, endet der Lauf mit dem Grund statt zu wiederholen", async () => {
  const { b, begun, runner } = rig();
  const id = b.agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "mail", resume: { ...mail, ok: true } }).id;
  const rb = runner(b, "b");
  await rb.start(id);
  b.agents.updateRun(id, { status: "queued", resume: { ...mail, ok: true } });
  await rb.tick(false);
  await idle(rb);
  expect(begun).toHaveLength(1);
  expect(b.agents.run(id)?.data).toMatchObject({ status: "failed", result: APPROVED_UNCONFIRMED });
});

it("ein Gerät mit vorgehender Uhr nimmt niemandem den Lauf weg", async () => {
  const { a, b, server, at, begun, runner } = rig();
  const id = a.agents.createRun({ kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: "Long", instructions: "long", writeTracking: true, lease: { owner: "a", until: fromMs(Date.now()) + 300 } }).id;
  sync(a, b, server);
  const ahead = new AgentStore(b.store, () => Date.now() + 600_000);
  const rb = runner({ ...b, agents: ahead, backend: storeRunBackend(ahead, new ChatStore(b.store)) }, "b", { now: () => Date.now() + 600_000, autoRetry: true });
  await rb.tick(false);
  await rb.tick(false);
  expect(b.agents.run(id)?.data).toMatchObject({ status: "running", lease: { owner: "a" } });
  expect(begun).toEqual([]);
  // Wirklich verlassen: auch nach der Uhr des Servers. Gezählt ab jetzt, die Lease begann erst nach `rig()`.
  at.now = Date.now() + later;
  await rb.tick(false);
  await rb.tick(false);
  await idle(rb);
  expect(begun).toEqual(["b"]);
});

it("ein Gerät ohne Modell legt eine fällige Routine an und lässt sie für das andere stehen", async () => {
  const { a, b, server, begun, runner } = rig();
  const s = a.agents.createSchedule("Report", "daily 07:00", "Write it", { timeZone: "Europe/Berlin" });
  a.store.transact("Due", (tx) => tx.update(s.id, (x) => { (x.props as { schedule: { nextAt: number } }).schedule.nextAt = fromMs(Date.now() - 1000); }), { undoable: false });
  sync(a, b, server);
  const phone = runner(b, "phone", { canStart: () => false }), laptop = runner(a, "laptop");
  await phone.tick();
  await phone.tick();
  expect(b.agents.runs().map((r) => r.data.status)).toEqual(["queued"]);
  sync(b, a, server);
  await laptop.tick();
  await idle(laptop);
  expect(begun).toEqual(["laptop"]);
  expect(a.agents.runs().map((r) => r.data.status)).toEqual(["done"]);
});

it("eine Freigabe auf einem Gerät ohne Modell bleibt für das andere bestehen", async () => {
  const { a, b, server, begun, runner } = rig();
  const id = a.agents.createRun({ kind: "subagent", status: "needsYou", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "mail", approval: mail }).id;
  sync(a, b, server);
  const phone = runner(b, "phone", { canStart: () => false }), laptop = runner(a, "laptop");
  await phone.tick(false);
  expect(await phone.approve(id, "c1", true)).toBe(true);
  await new Promise((r) => setTimeout(r, 20));
  expect(b.agents.run(id)?.data).toMatchObject({ status: "queued", resume: { callID: "c1" } });
  sync(b, a, server);
  await laptop.tick(false);
  await idle(laptop);
  expect(begun).toEqual(["laptop"]);
});
