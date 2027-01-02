// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Warteschlange des AgentRunner: freie Plätze sofort nutzen, niemanden ohne Grund warten lassen, die Vergangenheit
// eines Workspaces nicht je Schritt neu lesen und je Modellanfrage nur schreiben, was nötig ist.
import { said } from "../src/index.js";
import { expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentRunner, AgentStore, ChatStore, fromMs, MAIN_AGENT_ID, ModelEngine, planBudgets, ScriptedEngine, WorkspaceTools, type AgentPlanData, type AgentRunBackend, type ChatEngine, type Rec, type RunData } from "../src/index.js";
import { ScriptedProvider } from "./helpers.js";

function setup() {
  let t = fromMs(Date.now());
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence(), now: () => (t += 0.001) }); // Reihenfolge nach Beginn
  const agents = new AgentStore(store), chats = new ChatStore(store);
  const reads = { all: 0, one: 0 };
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  const backend: AgentRunBackend = {
    runs: () => a(() => { reads.all++; return agents.runs(); }), run: (id) => a(() => { reads.one++; return agents.run(id); }),
    claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)),
    contextPack: (id) => a(() => agents.contextPack(id)), plans: () => a(() => agents.plans()),
  };
  const queue = (title: string, extra: Omit<Partial<RunData>, "instructions" | "system"> = {}) => agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title, ...extra, instructions: said(title) }).id;
  return { store, agents, chats, backend, reads, queue };
}

/** Engine, die je Auftrag wartet, bis der Test sie beendet, und auf Stop erst danach reagiert. */
function heldEngine() {
  const begun: string[] = [], release = new Map<string, () => void>();
  const engine: ChatEngine = {
    label: "held",
    async *run({ prompt }) {
      begun.push(prompt);
      await new Promise<void>((resolve) => release.set(prompt, resolve));
      yield { type: "text", text: "ok" };
    },
  };
  return { engine, begun, release };
}

it("ein zweiter Takt unterbricht keine schon gespeicherte, noch unbestätigte Übernahme", async () => {
  const s = setup(), id = s.queue("Briefing");
  const engine = new ScriptedEngine({ script: [{ text: "Ready." }] });
  const runner = new AgentRunner({ backend: s.backend, engine: () => engine, autoRetry: true });
  const claim = s.backend.claimRun;
  s.backend.claimRun = async (key, owner) => {
    const saved = await claim(key, owner);
    await runner.tick(false); // Die Änderung erreicht den nächsten Takt vor der Antwort auf die Übernahme.
    return saved;
  };
  await runner.start(id);
  expect(s.agents.run(id)?.data).toMatchObject({ status: "done", result: "Ready." });
  expect(s.agents.run(id)?.data.autoRetries).toBeUndefined();
  expect(engine.requests.map(request => request.prompt)).toEqual(["Briefing"]);
});

it.each(["read", "claim"])("beim Beenden während %s übernimmt erst der nächste Runner die Arbeit", async (phase) => {
  const s = setup(), id = s.queue("Briefing");
  const engine = new ScriptedEngine({ script: [{ text: "Ready." }] });
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = new Promise<void>(resolve => { entered = resolve; });
  const backend: AgentRunBackend = {
    ...s.backend,
    run: async key => {
      if (phase === "read") { entered(); await gate; }
      return s.backend.run!(key);
    },
    claimRun: async (key, owner) => {
      const saved = await s.backend.claimRun(key, owner);
      if (phase === "claim") { entered(); await gate; }
      return saved;
    },
  };
  const old = new AgentRunner({ backend, engine: () => engine, canStart: () => true, autoRetry: true });
  const starting = old.start(id);
  await pending;
  const stopping = old.shutdown();
  release();
  await Promise.all([starting, stopping]);
  expect(engine.requests).toHaveLength(0);
  expect(old.activeRuns).toEqual([]);
  expect(s.agents.run(id)?.data.status).toBe("queued");
  expect(s.agents.run(id)?.data.lease).toBeUndefined();
  expect(s.agents.run(id)?.data.autoRetries).toBeUndefined();
  const next = new AgentRunner({ backend: s.backend, engine: () => engine });
  await next.start(id);
  expect(s.agents.run(id)?.data).toMatchObject({ status: "done", result: "Ready." });
  expect(engine.requests.map(request => request.prompt)).toEqual(["Briefing"]);
});

it("ein Lauf, den niemand übernehmen darf, hält die dahinter nicht auf; die Grenze der Plätze bleibt", async () => {
  const s = setup(), held = heldEngine();
  // Agent noch nicht abgeglichen: `claimRun` lehnt ab, der Lauf wartet weiter.
  const ghosts = [s.queue("ghost 1", { agentID: "11111111-1111-4111-8111-111111111111" }), s.queue("ghost 2", { agentID: "11111111-1111-4111-8111-111111111111" })];
  for (const t of ["a", "b", "c"]) s.queue(t);
  const runner = new AgentRunner({ backend: s.backend, engine: () => held.engine });
  // Auch überlappende Takte belegen zusammen nie mehr als zwei Plätze.
  await Promise.all([runner.tick(false), runner.tick(false), runner.tick(false)]);
  await expect.poll(() => held.begun).toEqual(["a", "b"]);
  expect(runner.activeRuns).toHaveLength(2);
  for (const id of ghosts) expect(s.agents.run(id)?.data.status).toBe("queued");
  await runner.shutdown();
  for (const f of held.release.values()) f();
});

it("frei gewordener Platz weckt die Warteschlange, auch nach einem Abbruch mit langsamem Ende der Engine", async () => {
  const s = setup(), held = heldEngine();
  const ids = ["a", "b", "c"].map((t) => s.queue(t));
  let woken = 0;
  const runner: AgentRunner = new AgentRunner({ backend: s.backend, engine: () => held.engine, onFree: () => { woken++; void runner.tick(false); } });
  await runner.tick(false);
  await expect.poll(() => held.begun).toEqual(["a", "b"]);
  s.agents.updateRun(ids[0]!, { status: "cancelled", lease: null });
  await runner.tick(false);
  expect(held.begun).toHaveLength(2);
  held.release.get("a")!();
  await expect.poll(() => held.begun).toEqual(["a", "b", "c"]);
  expect(woken).toBe(1);
  // Wartet nichts mehr, wird niemand geweckt.
  held.release.get("b")!();
  held.release.get("c")!();
  await expect.poll(() => runner.activeRuns).toEqual([]);
  expect(woken).toBe(1);
});

it("ein Lauf ohne gesetzte Budgets liest die übrigen Läufe nicht; mit Monatsbudget genau einmal", async () => {
  const s = setup();
  for (let i = 0; i < 20; i++) s.agents.createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: "old " + i });
  const dep = s.agents.createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: "Before", result: "Forty-two" }).id;
  const systems: (string | undefined)[] = [];
  const engine: ChatEngine = { label: "x", async *run(r) { systems.push(r.system); yield { type: "text", text: "ok" }; } };
  const runner = new AgentRunner({ backend: s.backend, engine: () => engine });
  await runner.start(s.queue("one", { dependsOn: [dep] }));
  await new Promise((r) => setTimeout(r, 0));
  expect(s.reads.all).toBe(0);
  expect(systems[0]).toContain("Before: Forty-two");
  s.agents.saveMain((d) => { d.monthlyBudgetEUR = 100; });
  await runner.start(s.queue("two"));
  await new Promise((r) => setTimeout(r, 0));
  expect(s.reads.all).toBe(1);
});

it.each(["result", "failed"])("sichert den Text vor der Fortsetzung der Engine und danach auch %s", async (end) => {
  const s = setup(), id = s.queue("Briefing");
  const load = () => s.chats.load(s.agents.run(id)!.data.chatID!);
  let before: ReturnType<typeof load> = [];
  const engine: ChatEngine = {
    label: "local",
    async *run() {
      yield { type: "text", text: "Ready." };
      before = load();
      if (end === "failed") throw new Error("Late failure");
    },
  };
  await new AgentRunner({ backend: s.backend, engine: () => engine }).start(id);
  expect(before).toMatchObject([{ type: "userMessage", text: "Briefing" }, { type: "text", text: "Ready." }]);
  const last = end === "failed" ? { type: "failed", message: "Late failure" } : { type: "result", text: "Ready.", isError: false };
  expect(load()).toMatchObject([...before, last]);
  expect(s.agents.run(id)?.data.status).toBe(end === "failed" ? "failed" : "done");
});

it("je Modellanfrage zwei Schreiben am Lauf: reservieren, dann buchen und freigeben zusammen", async () => {
  const s = setup(), rounds = 6;
  const provider = new ScriptedProvider([
    ...Array.from({ length: rounds - 1 }, (_, i) => ({ stop: "tool_use", calls: [{ id: "c" + i, name: "list_databases", arguments: {} }], usage: { inputTokens: 1000, outputTokens: 10 } })),
    { text: "done", usage: { inputTokens: 1000, outputTokens: 10 } },
  ]);
  Object.assign(provider, { id: "anthropic" });
  const id = s.queue("priced", { budgetEUR: 50 });
  const holds: boolean[] = [];
  s.store.observe((c) => { if (c.keys.includes(`block:${id}`)) holds.push(!!s.agents.run(id)?.data.budgetHold); });
  const runner = new AgentRunner({ backend: s.backend, engine: ({ policy }) => new ModelEngine({ provider, model: "claude-sonnet-5-5", tools: new WorkspaceTools(s.store), policy }) });
  await runner.start(id);
  const run = s.agents.run(id)!.data;
  expect(run).toMatchObject({ status: "done", usage: { inputTokens: 1000 * rounds, outputTokens: 10 * rounds } });
  expect(run.costEUR).toBeGreaterThan(0);
  // Übernehmen, Beginn, je Anfrage Reservierung und Buchung, Ende. Vor jeder Anfrage steht eine Reservierung.
  expect(holds).toEqual([false, false, ...Array.from({ length: rounds }, () => [true, false]).flat(), false]);
});

it("Budgets vieler Pläne lesen jeden Lauf einmal", () => {
  let reads = 0;
  const runs = Array.from({ length: 100 }, (_, i) => ({ id: "r" + i, data: { get planID() { reads++; return "p" + (i % 50); }, costEUR: 1 } })) as unknown as Rec<RunData>[];
  const plans = Array.from({ length: 50 }, (_, i) => ({ id: "p" + i, data: { budgetEUR: 2 } })) as unknown as Rec<AgentPlanData>[];
  const out = planBudgets(plans, runs);
  expect(out.get("p7")).toEqual({ spentEUR: 2, budgetEUR: 2, level: "stop" });
  expect(reads).toBeLessThanOrEqual(3 * runs.length);
});

it("zwei Geräte, ein fälliger Termin: Nur wer die Zusage hat, legt den Lauf an und führt ihn aus", async () => {
  const due = Date.UTC(2026, 11, 12, 6, 0, 5);
  const devices = [setup(), setup()] as const;
  const [a, b] = devices;
  const r = a.agents.createSchedule("Report", "daily 07:00", "Write it", { timeZone: "Europe/Berlin" });
  a.store.transact("Due", (tx) => tx.update(r.id, (x) => { (x.props as { schedule: { nextAt: number } }).schedule.nextAt = fromMs(due); }), { undoable: false });
  b.store.transact("Sync", (tx) => tx.put({ kind: "block", data: structuredClone(a.store.blocks.get(r.id)!) }), { undoable: false });
  const owners = new Map<string, string>(), begun: string[] = [];
  let answers = false;
  const runners = devices.map((d, i) => new AgentRunner({
    backend: { ...d.backend, fireDueSchedule: async (id, n) => d.agents.fireDueSchedule(id, n) }, owner: "tab-" + i,
    engine: () => ({ label: "x", async *run() { begun.push("tab-" + i); yield { type: "text", text: "Written." }; } }),
    reserve: async (id, attempt, owner) => {
      if (!answers) return false;
      const key = id + attempt;
      if (!owners.has(key)) owners.set(key, owner);
      return owners.get(key) === owner;
    },
  }));
  // Keine Antwort: Nichts beginnt, und nichts wird geschrieben, was später den Abgleich stört.
  await Promise.all(runners.map((x) => x.tick()));
  expect(begun).toEqual([]);
  expect([a.agents.runs(), b.agents.runs()]).toEqual([[], []]);
  answers = true;
  await Promise.all(runners.map((x) => x.tick()));
  await expect.poll(() => begun.length).toBeGreaterThan(0);
  await expect.poll(() => runners.flatMap((x) => x.activeRuns)).toEqual([]);
  expect(begun).toHaveLength(1);
  expect(devices.map((d) => d.agents.runs().length).sort()).toEqual([0, 1]);
  // Der nächste Versuch gehört wieder dem, der zuerst fragt.
  const id = b.queue("asked", { autoRetries: 1 });
  owners.set(id + "0.1", "tab-0");
  await runners[1]!.tick(false);
  expect(b.agents.run(id)?.data.status).toBe("queued");
});
