// BSD-160: Berechtigungen (Modus + Regeln, Schichten), Budget-Grenzen, Zeitpläne ohne Doppel-Lauf, Unteragenten als
// Runs (Transkript, Kosten in €, Budget-Stopp, Freigabe „Needs you“), Projekt-Updates.
import { MemoryPersistence, WorkspaceStore, plainText } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentRunner, AgentStore, autoRetry, failureKind, budgetForceLow, budgetLevel, ChatStore, routeModel, scheduleBudgetStop, tokensToday, type AgentEngineRequest, executeTool, formatEUR, fromMs, globMatch, MAIN_AGENT_ID, mayContinue, nextFire, parseLayer, parseSchedule,
  approvalText, memoryFacts, Permissions, ScriptedEngine, spentThisMonth, WorkspaceTools, type AgentRunBackend, type ChatEvent, type RunData,
} from "../src/index.js";

function setup(nowMs = Date.UTC(2026, 10, 10, 12)) {
  let t = fromMs(nowMs);
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  let clock = nowMs;
  const agents = new AgentStore(store, () => clock);
  return { store, agents, setNow: (ms: number) => { clock = ms; }, now: () => clock };
}

function backend(agents: AgentStore, store: WorkspaceStore): AgentRunBackend {
  const chats = new ChatStore(store);
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  return {
    runs: () => a(() => agents.runs()), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), projects: () => a(() => agents.projects()), schedules: () => a(() => agents.schedules()),
    claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)), chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)),
    projectUpdate: (id, md) => a(() => agents.projectUpdate(id, md)),
    chatLoad: (id) => a(() => chats.load(id)),
  };
}

describe("Berechtigungen", () => {
  it("Regeln lesen: Zeilen, Aufzählungen, Kommentare, mode-Zeile, JSON; Fehler sichtbar", () => {
    const l = parseLayer("# mine\n- allow based.create_page\nask `based.spawn_agent`\ndeny based.file_to_project(Publit)\nmode free\nwhatever");
    expect(l.mode).toBe("free");
    expect(l.rules).toEqual([{ effect: "allow", tool: "based.create_page" }, { effect: "ask", tool: "based.spawn_agent" }, { effect: "deny", tool: "based.file_to_project", pattern: "Publit" }]);
    expect(l.errors).toEqual(["whatever"]);
    expect(parseLayer('{"permissions": {"allow": ["based.*"], "deny": ["based.schedule"]}}').rules).toHaveLength(2);
    expect(globMatch("based.*", "BASED.create_page")).toBe(true);
  });

  it("Vorrang deny > ask > allow > Modus; Projekt-Schicht ergänzt, ihr Modus gewinnt", () => {
    const p = Permissions.from("allow based.*\nask based.spawn_agent\ndeny based.spawn_agent(*secret*)", "ask");
    expect(p.decide({ tool: "based.create_page" }, true).effect).toBe("allow");
    expect(p.decide({ tool: "based.spawn_agent", argument: "research" }, true).effect).toBe("ask");
    expect(p.decide({ tool: "based.spawn_agent", argument: "my secret plan" }, true).effect).toBe("deny");
    const bare = Permissions.from("", "askEdits");
    expect(bare.decide({ tool: "based.search" }, false).effect).toBe("allow");
    expect(bare.decide({ tool: "based.create_page" }, true).effect).toBe("ask");
    const layered = bare.layered("mode free\ndeny based.replace_page_content");
    expect(layered.mode).toBe("free");
    expect(layered.decide({ tool: "based.create_page" }, true).effect).toBe("allow");
    expect(layered.decide({ tool: "based.replace_page_content" }, true).effect).toBe("deny");
  });

  it("Werkzeuge im Chat: deny-Regel blockiert, allow-Regel spart die Frage", async () => {
    const { store } = setup();
    const tools = new WorkspaceTools(store);
    const events: ChatEvent[] = [];
    const call = { id: "c", name: "create_page", arguments: { title: "x" } };
    const denied = await executeTool(tools, call, { mode: "free", rules: () => "deny" }, new AbortController().signal, (e) => events.push(e));
    expect(denied).toMatchObject({ isError: true, text: "A permission rule blocks this action." });
    const allowed = await executeTool(tools, call, { mode: "ask", rules: () => "allow" }, new AbortController().signal, (e) => events.push(e));
    expect(allowed.isError).toBe(false);
    expect(events).toHaveLength(0);
  });
});

describe("Budget", () => {
  const run = (startedMs: number, costEUR: number, agentID = MAIN_AGENT_ID) => ({ id: String(Math.random()), name: "r", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "done", agentID, title: "r", startedAt: fromMs(startedMs), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR } as RunData });
  it("Monat zählt, andere Monate/Agenten nicht; Stufen 80 %/100 %", () => {
    const now = new Date(2026, 10, 20).getTime();
    const runs = [run(new Date(2026, 10, 2).getTime(), 1.5), run(new Date(2026, 10, 19).getTime(), 2.5), run(new Date(2026, 9, 30).getTime(), 9), run(now, 4, "other")];
    expect(spentThisMonth(runs, MAIN_AGENT_ID, now)).toBe(4);
    expect(budgetLevel(4, undefined)).toBe("ok");
    expect(budgetLevel(3.9, 5)).toBe("ok");
    expect(budgetLevel(4, 5)).toBe("warning");
    expect(budgetLevel(5, 5)).toBe("exhausted");
    expect(formatEUR(0.0031)).toBe("0.0031 €");
  });

  it("Lauf-Obergrenze und Monatsbudget stoppen einen Unteragenten", () => {
    const r = run(0, 0.6).data;
    expect(mayContinue({ ...r, budgetEUR: 0.5 }, 0, undefined)).toMatchObject({ ok: false });
    expect(mayContinue(r, 4.5, { v: 1, kind: "main", permissions: { mode: "ask", rules: "" }, monthlyBudgetEUR: 5 })).toMatchObject({ ok: false });
    expect(mayContinue(r, 1, { v: 1, kind: "main", permissions: { mode: "ask", rules: "" }, monthlyBudgetEUR: 5 })).toEqual({ ok: true });
  });

  it("Run-Kosten in € aus USD mit dem Kurs des Agenten; Abo-Anteil nur als Feld", () => {
    const { agents } = setup();
    agents.saveMain((d) => { d.eurPerUSD = 0.5; });
    const r = agents.createRun({ kind: "chat", status: "done", agentID: MAIN_AGENT_ID, title: "chat", usage: { inputTokens: 10, outputTokens: 5, costUSD: 0.2 } });
    expect(r.data.costEUR).toBeCloseTo(0.1);
    const u = agents.updateRun(r.id, { addUsage: { inputTokens: 1, outputTokens: 1, costUSD: 1 }, subscriptionShare: 0.06 });
    expect(u!.data.costEUR).toBeCloseTo(0.6);
    expect(u!.data.subscriptionShare).toBe(0.06);
    expect(agents.snapshot().spentEUR).toBeCloseTo(0.6);
  });
});

describe("Budget-Regel (BSD-392, wie Swift AgentBudget.forceLow/decide)", () => {
  const run = (startedMs: number, costEUR: number, tokens = 0, agentID = MAIN_AGENT_ID) => ({ id: String(Math.random()), name: "r", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "done", agentID, title: "r", startedAt: fromMs(startedMs), usage: { inputTokens: tokens, outputTokens: 0, costUSD: 0 }, costEUR } as RunData });
  const now = new Date(2026, 10, 13, 15).getTime();

  it("Tages-Tokens zählen nur heute und nur diesen Agenten (Ein- + Ausgabe)", () => {
    const r = run(new Date(2026, 10, 13, 1).getTime(), 0, 300);
    r.data.usage.outputTokens = 200;
    const runs = [r, run(new Date(2026, 10, 12, 23).getTime(), 0, 1000), run(now, 0, 999, "other")];
    expect(tokensToday(runs, MAIN_AGENT_ID, now)).toBe(500);
  });

  it("ab 80 % Monatsbudget oder Tages-Token-Budget → Low; darunter nicht; ohne Budget nie", () => {
    const main = (m?: number, d?: number) => ({ ...(m !== undefined ? { monthlyBudgetEUR: m } : {}), ...(d !== undefined ? { dailyTokenBudget: d } : {}) });
    const runs = [run(new Date(2026, 10, 2).getTime(), 4), run(new Date(2026, 10, 13, 8).getTime(), 0, 800)];
    expect(budgetForceLow(main(), runs, MAIN_AGENT_ID, now)).toEqual({ forceLow: false });
    expect(budgetForceLow(main(10), runs, MAIN_AGENT_ID, now)).toEqual({ forceLow: false });
    expect(budgetForceLow(main(5), runs, MAIN_AGENT_ID, now)).toEqual({ forceLow: true, reason: "monthly budget at 80 %" });
    expect(budgetForceLow(main(undefined, 1000), runs, MAIN_AGENT_ID, now)).toEqual({ forceLow: true, reason: "daily token budget at 80 %" });
    expect(budgetForceLow(main(undefined, 1001), runs, MAIN_AGENT_ID, now).forceLow).toBe(false);
    // Tages-Budget 0 = ausgeschaltet (Swift: daily > 0)
    expect(budgetForceLow(main(undefined, 0), runs, MAIN_AGENT_ID, now).forceLow).toBe(false);
    // Begründung im Routing-Text
    const models = [{ ref: "anthropic/claude-haiku-4-5" }, { ref: "anthropic/claude-sonnet-4-5" }, { ref: "anthropic/claude-opus-4-5" }];
    const d = routeModel({ text: "Plan the quarter" }, "high", models, { defaultModel: "anthropic/claude-sonnet-4-5", forceLow: budgetForceLow(main(5), runs, MAIN_AGENT_ID, now).forceLow });
    expect(d).toMatchObject({ level: "low", model: "anthropic/claude-haiku-4-5" });
    expect(d.reason).toContain("budget exceeded → Low");
  });

  it("geplante Läufe stoppen bei erreichtem Tages-Token-Budget oder aufgebrauchtem Monatsbudget", () => {
    const runs = [run(new Date(2026, 10, 2).getTime(), 4.5), run(new Date(2026, 10, 13, 8).getTime(), 0, 1000)];
    expect(scheduleBudgetStop({ dailyTokenBudget: 1000 }, runs, MAIN_AGENT_ID, now)).toBe("daily token budget used up (1000 of 1000 tokens)");
    expect(scheduleBudgetStop({ dailyTokenBudget: 1001 }, runs, MAIN_AGENT_ID, now)).toBeUndefined();
    expect(scheduleBudgetStop({ monthlyBudgetEUR: 4.5 }, runs, MAIN_AGENT_ID, now)).toBe("monthly budget used up (4.50 € of 4.50 €)");
    expect(scheduleBudgetStop({ monthlyBudgetEUR: 5 }, runs, MAIN_AGENT_ID, now)).toBeUndefined();
  });

  it("Runner: Agent über 80 % → Engine-Anfrage mit forceLow und Grund; Zeitplan bei Tages-Tokens übersprungen", async () => {
    const { agents, store, setNow } = setup(now);
    agents.saveMain((d) => { d.permissions.mode = "free"; d.monthlyBudgetEUR = 1; });
    agents.createRun({ kind: "chat", status: "done", agentID: MAIN_AGENT_ID, title: "earlier", usage: { inputTokens: 0, outputTokens: 0, costUSD: 0.9 } });
    agents.saveMain((d) => { d.eurPerUSD = 1; });
    const queued = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Cheap", instructions: "Summarize" });
    const seen: AgentEngineRequest[] = [];
    const runner = new AgentRunner({ backend: backend(agents, store), now: () => now, engine: (req) => { seen.push(req); return new ScriptedEngine({ script: [{ text: "ok" }] }); } });
    await runner.start(queued.id);
    expect(seen[0]).toMatchObject({ forceLow: true, task: "Summarize" });
    expect(seen[0]!.forceLowReason).toMatch(/monthly budget at \d+ %/);

    agents.saveMain((d) => { delete d.monthlyBudgetEUR; });
    const fresh = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Fresh", instructions: "x" });
    await runner.start(fresh.id);
    expect(seen[1]!.forceLow).toBeUndefined();

    const { executePlan, assignTargets, parsePlan } = await import("../src/index.js");
    const plan = parsePlan('{"actions":[{"type":"schedule","title":"Brief","when":"every 2h","prompt":"Brief"}]}');
    if (!plan.ok) throw new Error(plan.error);
    executePlan(store, { taskID: "t", input: "x", plan: plan.plan, decisions: { a1: "auto" }, targets: assignTargets(plan.plan), confirmed: false, nowMs: now });
    agents.saveMain((d) => { d.dailyTokenBudget = 10; });
    agents.createRun({ kind: "chat", status: "done", agentID: MAIN_AGENT_ID, title: "tokens", usage: { inputTokens: 8, outputTokens: 2, costUSD: 0 } });
    const later = now + 3 * 3_600_000;
    setNow(later);
    const c = new AgentRunner({ backend: backend(agents, store), engine: () => undefined, now: () => later });
    expect(await c.fireSchedules()).toBe(1);
    expect(agents.runs().find((r) => r.data.kind === "schedule")?.data).toMatchObject({ status: "cancelled", result: "Skipped: daily token budget used up (10 of 10 tokens)" });
  });
});

it("a run without a model is recognised by its result, also in an older workspace", async () => {
  const { failedWithoutModel } = await import("../src/index.js");
  const { agents, store } = setup();
  const now = 1_800_000_000_000;
  const run = agents.assign({ agentID: MAIN_AGENT_ID }, "Research");
  await new AgentRunner({ backend: backend(agents, store), engine: () => undefined, now: () => now }).start(run.id);
  expect(failedWithoutModel(agents.runs().find((r) => r.id === run.id)?.data.result)).toBe(true);
  expect(failedWithoutModel("No model is set up.")).toBe(true);
  expect(failedWithoutModel("The model did not answer.")).toBe(false);
  expect(failedWithoutModel(undefined)).toBe(false);
});

describe("Zeitpläne", () => {
  it("lesen und nächster Termin", () => {
    const base = new Date(2026, 10, 10, 12, 0).getTime(); // Di
    const at = (s: string) => new Date(nextFire(parseSchedule(s)!, base)!);
    expect(at("daily 06:30").getDate()).toBe(11);
    expect(at("daily 13:00").getHours()).toBe(13);
    expect(at("weekly mon 09:00").getDay()).toBe(1);
    expect(at("weekdays 09:00").getDate()).toBe(11);
    expect(nextFire(parseSchedule("every 2h")!, base)).toBe(base + 7_200_000);
    expect(at("monthly 1 08:00").getMonth()).toBe(11);
    expect(nextFire(parseSchedule("2026-11-09 10:00")!, base)).toBeUndefined();
    expect(parseSchedule("every 1m")).toBeUndefined();
    expect(parseSchedule("sometime")).toBeUndefined();
    // Elijá 24.12.2026: alle zwei Tage zur festen Uhrzeit. Die Tage folgen aus dem Datum, nicht aus dem letzten Lauf.
    const first = at("every 2d 08:00");
    expect([first.getHours(), first.getMinutes()]).toEqual([8, 0]);
    expect(first.getTime() - base).toBeLessThanOrEqual(2 * 86_400_000);
    const second = new Date(nextFire(parseSchedule("every 2 days 08:00")!, first.getTime() + 20 * 60_000)!); // Lauf startete 20 min spät
    expect(Math.round((second.getTime() - first.getTime()) / 86_400_000)).toBe(2);
    expect(second.getHours()).toBe(8);
    const berlin = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 16);
    // über die Zeitumstellung (29.3.2026) hinweg bleibt es 08:00 Ortszeit und jeder zweite Tag
    let t = Date.UTC(2026, 2, 26, 12);
    const fires = [1, 2, 3].map(() => berlin(t = nextFire(parseSchedule("every 2d 08:00", "Europe/Berlin")!, t, "Europe/Berlin")!));
    expect(fires.map((f) => f.slice(11))).toEqual(["08:00", "08:00", "08:00"]);
    const dayNo = fires.map((f) => Date.parse(f.slice(0, 10)) / 86_400_000);
    expect([dayNo[1]! - dayNo[0]!, dayNo[2]! - dayNo[1]!]).toEqual([2, 2]);
    expect(parseSchedule("every 1d 08:00")!.rule).toEqual({ kind: "daily", hour: 8, minute: 0 });
    expect(parseSchedule("every 2d 25:00")).toBeUndefined();
    expect(parseSchedule("every 40d 08:00")).toBeUndefined();
    expect(nextFire(parseSchedule("every 2d")!, base)).toBe(base + 2 * 86_400_000);
    expect(parseSchedule("2026-02-30")).toBeUndefined();
  });

  it("fälliger Zeitplan läuft genau einmal (zwei Runner), Budget erschöpft → übersprungen", async () => {
    const { agents, store, setNow } = setup(new Date(2026, 10, 10, 6, 0).getTime());
    const p = agents;
    store.transact("s", (tx) => {
      void tx;
    });
    // Zeitplan über den Ausführer anlegen
    const { executePlan, assignTargets, parsePlan } = await import("../src/index.js");
    const plan = parsePlan('{"actions":[{"type":"schedule","title":"Daily brief","when":"daily 06:30","prompt":"Write the brief"}]}');
    if (!plan.ok) throw new Error(plan.error);
    executePlan(store, { taskID: "t", input: "x", plan: plan.plan, decisions: { a1: "auto" }, targets: assignTargets(plan.plan), confirmed: false, nowMs: new Date(2026, 10, 10, 6, 0).getTime() });
    setNow(new Date(2026, 10, 10, 6, 31).getTime());
    const engine = () => new ScriptedEngine({ script: [{ text: "Brief written." }] });
    const a = new AgentRunner({ backend: backend(p, store), engine, now: () => new Date(2026, 10, 10, 6, 31).getTime(), owner: "a" });
    const b = new AgentRunner({ backend: backend(p, store), engine, now: () => new Date(2026, 10, 10, 6, 31).getTime(), owner: "b" });
    expect(await Promise.all([a.fireSchedules(), b.fireSchedules()])).toEqual([1, 0]);
    expect(p.runs().filter((r) => r.data.kind === "schedule")).toHaveLength(1);
    expect(new Date(p.schedules()[0]!.data.nextAt! * 1000 + 978_307_200_000).getDate()).toBe(11);

    p.saveMain((d) => { d.monthlyBudgetEUR = 0; });
    const later = new Date(2026, 10, 11, 6, 31).getTime();
    const c = new AgentRunner({ backend: backend(p, store), engine, now: () => later });
    expect(await c.fireSchedules()).toBe(1);
    expect(p.runs().find((r) => r.data.status === "cancelled")?.data.result).toContain("budget used up");
  });
});

describe("Unteragenten", () => {
  it("wartender Lauf → läuft mit Werkzeugen, Transkript als Chat, Kosten in €, Projekt-Update", async () => {
    const { agents, store } = setup();
    const proj = agents.createProject("Based");
    agents.saveMain((d) => { d.permissions.mode = "free"; d.eurPerUSD = 1; });
    const run = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Research", instructions: "Write findings", projectID: proj.id });
    const tools = new WorkspaceTools(store);
    const seenProjects: (string | undefined)[] = [];
    const runner = new AgentRunner({
      backend: backend(agents, store),
      engine: ({ policy, project }) => { seenProjects.push(project?.status); return new ScriptedEngine({ tools, policy, script: [
        { tool: "create_page", input: { title: "Findings", markdown: "- one" } },
        { event: { type: "usage", inputTokens: 100, outputTokens: 50, costUSD: 0.05 } },
        { text: "Created Findings." },
      ] }); },
    });
    await runner.start(run.id);
    // BSD-250: die Engine bekommt das Projekt (für dessen Connection-Scope).
    expect(seenProjects).toEqual(["active"]);
    const r = agents.run(run.id)!.data;
    expect(r).toMatchObject({ status: "done", result: "Created Findings.", costEUR: 0.05 });
    expect(new ChatStore(store).load(r.chatID!).some((e) => e.type === "toolResult")).toBe(true);
    expect([...store.blocks.values()].some((b) => b.type === "page" && plainText(b.text) === "Findings")).toBe(true);
    const page = agents.projects()[0]!.data.pageID!;
    expect(store.children("b:" + page).map((id) => plainText(store.blocks.get(id)!.text)).join(" ")).toContain("Created Findings.");
  });

  it("über Lauf-Budget → gestoppt; Ask before edits → Needs you, bis jemand erlaubt", async () => {
    const { agents, store } = setup();
    agents.saveMain((d) => { d.eurPerUSD = 1; });
    const tools = new WorkspaceTools(store);
    const pricey = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Pricey", instructions: "x", budgetEUR: 0.1 });
    const runner = new AgentRunner({
      backend: backend(agents, store),
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ event: { type: "usage", inputTokens: 1, outputTokens: 1, costUSD: 0.5 } }, { wait: 5 }, { text: "never" }] }),
    });
    await runner.start(pricey.id);
    expect(agents.run(pricey.id)!.data).toMatchObject({ status: "failed", result: "Stopped: run budget of 0.10 € reached" });

    const asking = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Asks", instructions: "x" });
    let changed = 0;
    const r2 = new AgentRunner({
      backend: backend(agents, store), onChange: () => { changed += 1; },
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ tool: "create_page", input: { title: "Asked" } }, { text: "ok" }] }),
    });
    const p = r2.start(asking.id);
    for (let i = 0; i < 50 && r2.pendingApprovals.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
    expect(r2.pendingApprovals[0]!.call.name).toBe("create_page");
    expect(agents.run(asking.id)!.data.status).toBe("needsYou");
    const asked = r2.pendingApprovals[0]!.call.id;
    expect(await r2.approve(asking.id, asked, true)).toBe(true);
    await p;
    expect(await r2.approve(asking.id, asked, true), "schon beantwortet").toBe(false);
    expect(agents.run(asking.id)!.data.status).toBe("done");
    expect(changed).toBeGreaterThan(0);
  });

  it("Freigabe übersteht Neuladen (BSD-168): Frage am Run, nach Erlauben setzt der Lauf mit Transkript fort", async () => {
    const { agents, store } = setup();
    const tools = new WorkspaceTools(store);
    const asking = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Asks", instructions: "Make the page" });
    const before = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1",
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ tool: "create_page", input: { title: "Asked" } }, { text: "first" }] }),
    });
    void before.start(asking.id);
    for (let i = 0; i < 100 && !agents.run(asking.id)!.data.approval; i++) await new Promise((r) => setTimeout(r, 2));
    expect(agents.run(asking.id)!.data).toMatchObject({ status: "needsYou", approval: { name: "create_page", arguments: { title: "Asked" } } });

    // „Neu geladen“: neuer Runner im selben Tab, der alte Prozess ist weg.
    const after = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1",
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ tool: "create_page", input: { title: "Asked" } }, { text: "Created Asked." }] }),
    });
    await after.tick();
    expect(agents.run(asking.id)!.data.status).toBe("needsYou");
    expect(after.pendingApprovals.map((a) => a.call.name)).toEqual(["create_page"]);
    expect(await after.approve(asking.id, after.pendingApprovals[0]!.call.id, true)).toBe(true);
    for (let i = 0; i < 100 && agents.run(asking.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 2));
    const r = agents.run(asking.id)!.data;
    expect(r).toMatchObject({ status: "done", result: "Created Asked." });
    expect(r.approval).toBeUndefined();
    expect(r.resume).toBeUndefined();
    expect([...store.blocks.values()].filter((b) => b.type === "page" && plainText(b.text) === "Asked")).toHaveLength(1);
    const transcript = new ChatStore(store).load(r.chatID!);
    const resumedWith = transcript.filter((e) => e.type === "userMessage").map((e) => (e as { text: string }).text).join(" | ");
    expect(resumedWith).toContain("Make the page");
    expect(resumedWith).toContain("approved create_page");
    expect(after.pendingApprovals).toEqual([]);
  });

  // Abnahme Runde 2 (22. 12. 2026), Fund aus der Mail-Kette: `web_fetch` lief nach gelesener Mail ohne Rückfrage.
  it("nach fremdem Text (Mail, GitHub, Kalender) fragt jeder Abruf im Web; ein Lauf aus einer Mail fragt von Anfang an", async () => {
    const { agents, store } = setup();
    const tools = new WorkspaceTools(store);
    // Elijá 24.12.2026: auch mit der Regel `allow based.create_schedule` legt ein Lauf, der fremden Text gelesen hat,
    // keine Routine ohne Rückfrage an.
    agents.saveMain((d) => { d.permissions.rules = "allow based.create_schedule"; });
    const routines: unknown[][] = [];
    const verdicts = async (trigger?: Record<string, unknown>, read = "mail_read") => {
      const seen: unknown[] = [];
      const run = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Reads", instructions: "Read", ...(trigger ? { trigger } : {}) });
      const runner = new AgentRunner({
        backend: backend(agents, store), owner: "tab-" + run.id,
        engine: ({ policy }) => {
          const scripted = new ScriptedEngine({ tools, policy, script: [{ text: "Done." }] });
          const ask = (name: string) => policy.rules!({ id: name, name, arguments: {} });
          return { label: scripted.label, run: async function* (request, signal) {
            const before = await ask("create_schedule");
            seen.push(await ask("web_fetch"), await ask(read), await ask("web_fetch"), await ask("web_search"), await ask("search"));
            routines.push([before, await ask("create_schedule")]);
            yield* scripted.run(request, signal);
          } };
        },
      });
      await runner.start(run.id);
      return seen;
    };
    expect(await verdicts()).toEqual([undefined, undefined, "ask", "ask", undefined]);
    expect(routines[0]).toEqual(["allow", "ask"]);
    // 24.12.2026: Einladungen landen ohne Zutun im Kalender, Titel und Ort schreibt der Absender.
    expect(await verdicts(undefined, "calendar_events")).toEqual([undefined, undefined, "ask", "ask", undefined]);
    expect(await verdicts(undefined, "calendar_find")).toEqual([undefined, undefined, "ask", "ask", undefined]);
    expect(await verdicts({ kind: "event", event: "calendar.event", key: "c1" })).toEqual(["ask", undefined, "ask", "ask", undefined]);
    expect(await verdicts({ kind: "event", event: "mail.received", key: "m1" })).toEqual(["ask", undefined, "ask", "ask", undefined]);
    // Ein Verbot bleibt ein Verbot, eine Erlaubnis wird zur Frage.
    agents.saveMain((d) => { d.permissions = { ...d.permissions, rules: "deny based.web_fetch\nallow based.web_search" }; });
    expect(await verdicts()).toEqual(["deny", undefined, "deny", "ask", undefined]);
  });

  // Abnahme Runde 2 (22. 12. 2026): `remember` fragte mit „Ask before edits“ je Merksatz. Jetzt eine Freigabe am Ende.
  it("Merksätze eines Laufs: gesammelt in einer Freigabe am Ende, Erlauben speichert genau diese, Ergebnis bleibt", async () => {
    const { agents, store } = setup();
    const tools = new WorkspaceTools(store);
    const facts = () => [...store.blocks.values()].map((b) => plainText(b.text)).filter((t) => /^Elija (prefers|works|likes)/.test(t)).sort();
    const run = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Learns", instructions: "Read and learn" });
    const first = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1",
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [
        { tool: "remember", input: { fact: "Elija prefers short mails." } },
        { tool: "remember", input: { fact: "Elija works from Vienna.", type: "Profile" } },
        { text: "Read the three pages." },
      ] }),
    });
    await first.start(run.id);
    const asked = agents.run(run.id)!.data;
    expect(asked).toMatchObject({ status: "needsYou", result: "Read the three pages.", approval: { callID: "memories:" + run.id, name: "remember" } });
    expect((asked.approval!.arguments as { facts: unknown[] }).facts).toEqual([{ fact: "Elija prefers short mails." }, { fact: "Elija works from Vienna.", type: "Profile" }]);
    expect(approvalText("remember", asked.approval!.arguments)).toBe("Wants to save 2 memories");
    expect(memoryFacts(asked.approval!.arguments)).toEqual(["Elija prefers short mails.", "Elija works from Vienna."]);
    expect(facts()).toEqual([]);
    const transcript = new ChatStore(store).load(asked.chatID!);
    expect(transcript.filter((e) => e.type === "permissionRequest")).toEqual([]);

    // Erlauben: der Lauf setzt fort, speichert genau die gezeigten Sätze und fragt nicht noch einmal.
    const second = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1",
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [
        { tool: "remember", input: { fact: "Something else entirely." } },
        { tool: "remember", input: { fact: "Elija likes surprises." } },
        { text: "Saved." },
      ] }),
    });
    await second.tick();
    expect(second.pendingApprovals).toHaveLength(1);
    second.approve(run.id, second.pendingApprovals[0]!.call.id, true);
    for (let i = 0; i < 200 && agents.run(run.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 2));
    const done = agents.run(run.id)!.data;
    expect(done).toMatchObject({ status: "done", result: "Read the three pages." });
    expect(done.approval).toBeUndefined();
    expect(facts()).toEqual(["Elija prefers short mails.", "Elija works from Vienna."]);
  });

  it("Merksätze ablehnen: der Lauf endet als erledigt mit seinem Ergebnis, nichts wird gespeichert", async () => {
    const { agents, store } = setup();
    const tools = new WorkspaceTools(store);
    const run = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Learns", instructions: "Read and learn" });
    const runner = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1",
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ tool: "remember", input: { fact: "Elija prefers short mails." } }, { text: "Read it." }] }),
    });
    await runner.start(run.id);
    await runner.tick();
    runner.approve(run.id, runner.pendingApprovals[0]!.call.id, false);
    for (let i = 0; i < 200 && agents.run(run.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 2));
    expect(agents.run(run.id)!.data).toMatchObject({ status: "done", result: "Read it." });
    expect([...store.blocks.values()].some((b) => plainText(b.text) === "Elija prefers short mails.")).toBe(false);
  });

  it("remember mit facts speichert jeden Satz; im freien Modus wird nichts zurückgestellt", async () => {
    const { store } = setup();
    const tools = new WorkspaceTools(store);
    const r = await tools.call("remember", { facts: [{ fact: "Elija prefers tea." }, { nope: 1 }, { fact: "Elija works at night." }] });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^1\. Remembered[\s\S]*\n2\. Not saved[\s\S]*\n3\. Remembered/);
    const events: ChatEvent[] = [];
    let held = 0;
    const free = await executeTool(tools, { id: "c", name: "remember", arguments: { fact: "Elija likes maps." } }, { mode: "free", hold: () => { held += 1; return "held"; } }, new AbortController().signal, (e) => events.push(e));
    expect([free.isError, held]).toEqual([false, 0]);
    const asks = await executeTool(tools, { id: "c", name: "remember", arguments: { fact: "Elija likes trains." } }, { mode: "askEdits", hold: () => "held" }, new AbortController().signal, (e) => events.push(e));
    expect(asks).toEqual({ text: "held", isError: false });
  });

  it("gespeicherte Freigabe ablehnen beendet den Lauf mit Hinweis; lebender Lauf in anderem Tab bleibt dessen Sache", async () => {
    const { agents, store, now } = setup();
    const tools = new WorkspaceTools(store);
    const asking = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Asks", instructions: "x" });
    const live = new AgentRunner({
      backend: backend(agents, store), owner: "tab-1", now,
      engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [{ tool: "create_page", input: { title: "No" } }, { text: "x" }] }),
    });
    void live.start(asking.id);
    for (let i = 0; i < 100 && !agents.run(asking.id)!.data.approval; i++) await new Promise((r) => setTimeout(r, 2));
    const other = new AgentRunner({ backend: backend(agents, store), owner: "tab-2", now, engine: () => undefined });
    await other.tick();
    expect(other.pendingApprovals).toEqual([]); // Lease von tab-1 läuft noch
    const again = new AgentRunner({ backend: backend(agents, store), owner: "tab-1", now, engine: () => undefined });
    await again.tick();
    again.approve(asking.id, again.pendingApprovals[0]!.call.id, false);
    for (let i = 0; i < 100 && agents.run(asking.id)!.data.status !== "failed"; i++) await new Promise((r) => setTimeout(r, 2));
    expect(agents.run(asking.id)!.data).toMatchObject({ status: "failed", result: "Stopped: you declined create_page." });
  });

  it("unterbrochener Lauf (App zu) wird als fehlgeschlagen gemeldet, nicht wiederholt", async () => {
    const { agents, store } = setup();
    const r = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "A", instructions: "x" });
    expect(agents.claimRun(r.id, "old-tab")).toBe(true);
    const runner = new AgentRunner({ backend: backend(agents, store), owner: "old-tab", engine: () => new ScriptedEngine({ script: [{ text: "again" }] }) });
    await runner.tick();
    expect(agents.run(r.id)!.data).toMatchObject({ status: "failed", result: "Interrupted — Based was closed while this ran." });
  });

  // Abnahme Runde 2 (22. 12. 2026): Nach einem Absturz des Servers stand dort „Based was closed while this ran“.
  it("unterbrochener Lauf am Server nennt den Server, auch wenn die App ihn abschließt; wiederholt wird wie bisher", async () => {
    const { agents, store, now, setNow } = setup();
    const mine = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "A", instructions: "x" });
    expect(agents.claimRun(mine.id, "server:boot-1")).toBe(true);
    const server = new AgentRunner({ backend: backend(agents, store), owner: "server:boot-1", now, engine: () => new ScriptedEngine({ script: [{ text: "again" }] }) });
    await server.tick();
    expect(agents.run(mine.id)!.data).toMatchObject({ status: "failed", result: "Interrupted — the server restarted while this ran." });
    // Die App räumt eine abgelaufene Lease des Servers auf: der Satz bleibt der des Servers.
    const theirs = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "B", instructions: "x" });
    expect(agents.claimRun(theirs.id, "server:boot-1")).toBe(true);
    setNow(now() + 3_600_000);
    const app = new AgentRunner({ backend: backend(agents, store), owner: "tab-9", now, engine: () => undefined });
    await app.tick();
    expect(agents.run(theirs.id)!.data).toMatchObject({ status: "failed", result: "Interrupted — the server restarted while this ran." });
    expect([failureKind("Interrupted — the server restarted while this ran."), failureKind("Interrupted — Based was closed while this ran.")]).toEqual(["temporary", "temporary"]);
    expect(autoRetry(agents.run(theirs.id)!.data, "Interrupted — the server restarted while this ran.", now())).toMatchObject({ autoRetries: 1, retryAt: fromMs(now()) });
  });

  it("gelöschter/abgebrochener Lauf (Undo) wird nicht gestartet; tick startet wartende", async () => {
    const { agents, store } = setup();
    agents.saveMain((d) => { d.permissions.mode = "free"; });
    const r1 = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "A", instructions: "x" });
    agents.updateRun(r1.id, { status: "cancelled" });
    const r2 = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "B", instructions: "x" });
    const runner = new AgentRunner({ backend: backend(agents, store), engine: () => new ScriptedEngine({ script: [{ text: "ok" }] }) });
    await runner.tick();
    for (let i = 0; i < 50 && agents.run(r2.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 2));
    expect(agents.run(r1.id)!.data.status).toBe("cancelled");
    expect(agents.run(r2.id)!.data.status).toBe("done");
  });
});

it("an expired claim from the same process can be closed, a renewed one survives stale recovery", async () => {
  const { agents, store, now, setNow } = setup();
  const run = agents.assign({ agentID: MAIN_AGENT_ID }, "Interrupted");
  agents.claimRun(run.id, "server:one");
  const old = agents.run(run.id)!.data.lease!;
  setNow(now() + 301_000);
  const runner = new AgentRunner({ backend: backend(agents, store), now, owner: "server:one", engine: () => undefined });
  await runner.tick();
  expect(agents.run(run.id)!.data.status).toBe("failed");
  agents.retryRun(run.id);
  agents.claimRun(run.id, "server:one");
  expect(agents.updateRun(run.id, { abandonedLease: old, status: "failed" })).toBeUndefined();
  expect(agents.run(run.id)!.data.status).toBe("running");
});

// Abnahme 22. 12. 2026: Nach einem harten Absturz des Servers standen seine Läufe bis zum Ablauf der Lease (5 min) als
// „Working“ da. Der neue Start kennt die Kennungen seiner Vorgänger (`deadOwner`) und übernimmt sofort.
it("a lease of this server's own crashed predecessor is taken over at once, a foreign live lease is left alone", async () => {
  const { agents, store, now } = setup();
  agents.saveMain((d) => { d.permissions.mode = "free"; });
  const crashed = agents.assign({ agentID: MAIN_AGENT_ID }, "Ran while the server died");
  const foreign = agents.assign({ agentID: MAIN_AGENT_ID }, "Runs on another device");
  const asking = agents.assign({ agentID: MAIN_AGENT_ID }, "Waited for an approval");
  agents.claimRun(crashed.id, "server:old");
  agents.claimRun(foreign.id, "server:elsewhere");
  agents.claimRun(asking.id, "server:old");
  agents.updateRun(asking.id, { status: "needsYou", approval: { callID: "c1", name: "create_page", input: "{}", arguments: {}, server: "run:x" } as never });
  let started = 0;
  const runner = new AgentRunner({
    backend: backend(agents, store), now, owner: "server:new", autoRetry: true, approvals: "defer", deadOwner: (o) => o === "server:old",
    engine: () => { started++; return new ScriptedEngine({ script: [{ text: "Finished after the restart." }] }); },
  });
  await runner.tick();
  // Ohne Wartezeit wieder eingereiht (erster Versuch nach einer Unterbrechung) …
  expect(agents.run(crashed.id)!.data).toMatchObject({ status: "queued", autoRetries: 1 });
  expect(agents.run(crashed.id)!.data.lease).toBeUndefined();
  // … die Freigabe bleibt offen und wartet ohne Lease auf die Antwort …
  expect(agents.run(asking.id)!.data).toMatchObject({ status: "needsYou" });
  expect(agents.run(asking.id)!.data.lease).toBeUndefined();
  // … und die noch gültige Lease eines anderen Servers bleibt, wie sie ist.
  expect(agents.run(foreign.id)!.data).toMatchObject({ status: "running", lease: { owner: "server:elsewhere" } });
  await runner.tick();
  for (let i = 0; i < 100 && agents.run(crashed.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 2));
  expect(agents.run(crashed.id)!.data).toMatchObject({ status: "done", result: "Finished after the restart." });
  expect(started).toBe(1);
});

it("a refusal applies to identical retries in one live run, never to a different target or a fresh run", async () => {
  const { store, agents } = setup();
  const tools = new WorkspaceTools(store);
  const asked: string[] = [];
  const runner = new AgentRunner({
    backend: backend(agents, store), owner: "tab",
    engine: ({ policy }) => new ScriptedEngine({ tools, policy, script: [
      { tool: "create_page", input: { title: "Draft", markdown: "Notes" } },
      { tool: "create_page", input: { markdown: "Notes", title: "Draft" } },
      { tool: "create_page", input: { title: "Review", markdown: "Notes" } },
      { text: "Done" },
    ] }),
  });
  const runOnce = async () => {
    const run = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Notes", instructions: "Write notes" });
    const work = runner.start(run.id);
    for (let i = 0; i < 200 && agents.run(run.id)?.data.status !== "done"; i++) {
      const waiting = runner.pendingApprovals[0];
      if (!waiting) { await new Promise(r => setTimeout(r, 2)); continue; }
      const title = (waiting.call.arguments as { title: string }).title;
      asked.push(title);
      await runner.approve(run.id, waiting.call.id, title === "Review");
    }
    await work;
  };
  await runOnce();
  await runOnce();
  expect(asked).toEqual(["Draft", "Review", "Draft", "Review"]);
  const titles = [...store.blocks.values()].filter(b => b.type === "page").map(b => plainText(b.text));
  expect(titles).not.toContain("Draft");
  expect(titles.filter(t => t === "Review")).toHaveLength(2);
});

describe("Kostengrundlage am Lauf (#844)", () => {
  const call = { inputTokens: 10, outputTokens: 5, costUSD: 0.01 };

  it("kommt mit dem Verbrauch an den Lauf; ein ungewisser Anteil bleibt sichtbar", () => {
    const { agents, store } = setup();
    const { id } = agents.createRun({ kind: "chat", status: "running", agentID: MAIN_AGENT_ID, title: "Report" });
    const text = () => new WorkspaceTools(store).callSync("get_run", { run_id: id }).text;
    agents.updateRun(id, { addUsage: { ...call, costUSD: 0, costBasis: "local" } });
    expect(agents.run(id)?.data.usage.costBasis).toBe("local");
    expect(text()).toMatch(/Usage: .* · Local$/m);
    agents.updateRun(id, { addUsage: { ...call, costBasis: "api" } });
    expect(agents.run(id)?.data.usage.costBasis).toBe("api");
    expect(text()).not.toMatch(/Usage: .* · (Local|API price unknown)/);
    agents.updateRun(id, { addUsage: { ...call, costBasis: "unknown" } });
    agents.updateRun(id, { addUsage: { ...call, costBasis: "api" } });
    expect(agents.run(id)?.data.usage).toMatchObject({ inputTokens: 40, costBasis: "unknown" });
    expect(text()).toMatch(/Usage: .* · API price unknown$/m);
  });

  it("ein älterer Lauf ohne Angabe wird nicht nachträglich bewertet", () => {
    const { agents, store } = setup();
    const { id } = agents.createRun({ kind: "chat", status: "running", agentID: MAIN_AGENT_ID, title: "Old", model: "compatible/gpt-4.1", usage: call });
    const before = agents.run(id)!.data;
    expect(before.usage).toEqual(call);
    expect(new WorkspaceTools(store).callSync("get_run", { run_id: id }).text).not.toMatch(/Usage: .* · (Local|Subscription|API price unknown)/);
    agents.updateRun(id, { addUsage: { ...call, costUSD: 0, costBasis: "local" } });
    const after = agents.run(id)!.data;
    expect(after.usage).toEqual({ inputTokens: 20, outputTokens: 10, costUSD: 0.01 });
    expect(after.costEUR).toBe(before.costEUR);
  });
});

describe("Automatisch gebundener Plan (#794)", () => {
  const queued = (agents: AgentStore, patch: Pick<RunData, "model" | "modelRef"> = {}) =>
    agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Report", ...patch }).id;

  it("bindet nur Läufe ohne Auswahl und ersetzt keine feste Auswahl", () => {
    const { agents } = setup();
    const open = queued(agents), fixed = queued(agents, { modelRef: "claude/opus" }), named = queued(agents, { model: "claude/opus" });
    for (const id of [open, fixed, named]) agents.updateRun(id, { autoModelRef: "chatgpt/auto" });
    expect(agents.run(open)?.data).toMatchObject({ modelRef: "chatgpt/auto", autoModelRef: "chatgpt/auto" });
    expect(agents.run(fixed)?.data.modelRef).toBe("claude/opus");
    expect(agents.run(named)?.data.modelRef).toBeUndefined();
    for (const id of [fixed, named]) expect(agents.run(id)?.data.autoModelRef).toBeUndefined();
  });

  it("jede Auswahl beendet die automatische Bindung, auch für denselben Plan", () => {
    const { agents } = setup();
    for (const chosen of ["chatgpt/auto", "claude/opus"]) {
      const id = queued(agents);
      agents.updateRun(id, { autoModelRef: "chatgpt/auto" });
      agents.updateRun(id, { result: "Waiting for subscription capacity." });
      expect(agents.run(id)?.data.autoModelRef).toBe("chatgpt/auto");
      agents.updateRun(id, { modelRef: chosen });
      expect(agents.run(id)?.data.modelRef).toBe(chosen);
      expect(agents.run(id)?.data.autoModelRef).toBeUndefined();
    }
  });

  it("merkt sich zum Ersatz den eigenen Plan, bis der Lauf zurückkehrt oder jemand wählt", () => {
    const { agents } = setup();
    const onAlternative = { autoModelRef: "claude/auto", autoModelFrom: "chatgpt/auto" };
    const returned = queued(agents), chosen = queued(agents);
    for (const id of [returned, chosen]) {
      agents.updateRun(id, { autoModelRef: "chatgpt/auto" });
      expect(agents.run(id)?.data.autoModelFrom).toBeUndefined();
      agents.updateRun(id, onAlternative);
      expect(agents.run(id)?.data).toMatchObject({ modelRef: "claude/auto", ...onAlternative });
    }
    agents.updateRun(returned, { autoModelRef: "chatgpt/auto" });
    expect(agents.run(returned)?.data).toMatchObject({ modelRef: "chatgpt/auto", autoModelRef: "chatgpt/auto" });
    expect(agents.run(returned)?.data).not.toHaveProperty("autoModelFrom");
    // Dieselbe Kennung ausdrücklich gewählt ist eine Wahl, kein Ersatz mehr.
    agents.updateRun(chosen, { modelRef: "claude/auto" });
    agents.updateRun(chosen, { autoModelRef: "chatgpt/auto" });
    expect(agents.run(chosen)?.data.modelRef).toBe("claude/auto");
    for (const key of ["autoModelRef", "autoModelFrom"]) expect(agents.run(chosen)?.data).not.toHaveProperty(key);
  });

  it("übernimmt auch mit gemerktem Plan keinen Ersatz für eine feste Auswahl", () => {
    const { agents } = setup();
    const fixed = queued(agents, { modelRef: "claude/opus" }), named = queued(agents, { model: "claude/opus" });
    for (const id of [fixed, named]) {
      const before = { ...agents.run(id)!.data };
      agents.updateRun(id, { autoModelRef: "chatgpt/auto", autoModelFrom: "claude/auto" });
      const { modelRef, autoModelRef, autoModelFrom } = agents.run(id)!.data;
      expect({ modelRef, autoModelRef, autoModelFrom }).toEqual({ modelRef: before.modelRef, autoModelRef: undefined, autoModelFrom: undefined });
    }
  });
});
