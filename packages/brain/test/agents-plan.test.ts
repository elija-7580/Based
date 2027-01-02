// BSD-196: Plan-Schema (Zod), Validierung ungültiger Modellausgaben, Golden-Set (Eingabe → erwartete Aktionen) gegen
// die Scripted-Engine (Regeln), Sicherheitsstufen, Ausführer atomar (eine Transaktion, ein Undo-Schritt) + Undo.
import { ensureWorkspaceTasks, MemoryPersistence, rowsOf, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore, plainText } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  actionLabel, AgentStore, assess, assignTargets, executePlan, extractJSON, graphWaves, INBOX_PAGE_ID, localBackend, parsePlan, planOnce, Permissions, RulesPlannerEngine, TaskRunner,
  undoChanges, type ValidPlan,
} from "../src/index.js";
import { taskCard } from "../src/home/index.js";
import { fixtureText } from "./helpers.js";

interface GoldenCase { input: string; expect: string[]; project?: string; due?: string; when?: string; unsure?: boolean }
const golden = JSON.parse(fixtureText("golden-plans.json")) as { today: string; projects: { id: string; name: string }[]; cases: GoldenCase[] };

/** Entscheidungen der Sicherheitsstufe: alles darf sofort laufen. */
const auto = { a1: "auto", a2: "auto", a3: "auto", a4: "auto", a5: "auto", a6: "auto", a7: "auto", a8: "auto" } as const;
const ok = (raw: string) => {
  const r = parsePlan(raw);
  if (!r.ok) throw new Error(r.error);
  return r.plan;
};

describe("Plan-Schema", () => {
  it("liest JSON auch aus Codeblock und Fließtext; vergibt IDs; Standardwerte", () => {
    const p = ok('Here you go:\n```json\n{"actions":[{"type":"answer","text":"Hi"},{"type":"create_task","title":"x","id":"a1"},{"type":"create_task","title":"y","id":"a1"}]}\n```');
    expect(p.actions.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
    expect(p.actions[0]).toMatchObject({ reason: "", confidence: 0.8 });
    expect(extractJSON('noise {"a": "}"} tail')).toBe('{"a": "}"}');
  });

  it.each([
    ["kein JSON", "I will create a page.", "no JSON"],
    ["kaputtes JSON", '{"actions": [', "no JSON"],
    ["leere Aktionen", '{"actions": []}', "actions"],
    ["unbekannte Aktion", '{"actions": [{"type": "delete_everything"}]}', "actions.0"],
    ["Pflichtfeld fehlt", '{"actions": [{"type": "create_page"}]}', "title"],
    ["Sicherheit außerhalb 0…1", '{"actions": [{"type": "answer", "text": "x", "confidence": 3}]}', "confidence"],
    ["Rückfrage mit einer Option", '{"actions": [{"type": "ask", "question": "?", "options": ["a"]}]}', "options"],
    ["file_to_project ohne Ziel", '{"actions": [{"type": "file_to_project", "note": "x"}]}', "projectID or projectName"],
    ["Datum falsch", '{"actions": [{"type": "create_task", "title": "x", "due": "friday"}]}', "YYYY-MM-DD"],
    ["zu viele Aktionen", JSON.stringify({ actions: Array.from({ length: 9 }, () => ({ type: "answer", text: "x" })) }), "actions"],
  ])("ungültig: %s", (_name, raw, msg) => {
    const r = parsePlan(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });

  it("erfundene Projekt-ID ist ungültig; unlesbare Zeit im Planer ebenso", async () => {
    expect(parsePlan('{"actions":[{"type":"create_task","title":"x","projectID":"nope"}]}', { projectIDs: new Set(["p1"]) })).toMatchObject({ ok: false });
    const engine = { label: "x", async *run() { yield { type: "text" as const, text: '{"actions":[{"type":"schedule","title":"x","when":"sometime soon"}]}' }; } };
    const a = await planOnce(engine, "x", { projects: [], today: "2026-11-10" }, new AbortController().signal);
    expect(a.parse).toMatchObject({ ok: false });
  });
});

describe("Golden-Set (Scripted-Engine)", () => {
  it(`hat ~100 Eingaben DE/EN`, () => expect(golden.cases.length).toBeGreaterThanOrEqual(100));

  it.each(golden.cases.map((c) => [c.input, c] as const))("%s", async (_input, c) => {
    const engine = new RulesPlannerEngine();
    const a = await planOnce(engine, c.input, { projects: golden.projects, today: golden.today }, new AbortController().signal);
    expect(a.parse.ok, a.parse.ok ? "" : a.parse.error).toBe(true);
    if (!a.parse.ok) return;
    const p = a.parse.plan;
    expect(p.actions.map((x) => x.type)).toEqual(c.expect);
    const first = p.actions[0]!;
    if (c.project) expect("projectID" in first ? first.projectID : undefined).toBe(c.project);
    if (c.due) expect(first.type === "create_task" ? first.due : undefined).toBe(c.due);
    if (c.when) expect(first.type === "schedule" ? first.when : undefined).toBe(c.when);
    const verdict = assess(p, { mode: "free" });
    // plan_graph läuft nie ohne Freigabe
    expect(verdict.next).toBe(c.unsure || first.type === "ask" ? "question" : first.type === "plan_graph" ? "proposal" : "executing");
  });
});

describe("Sicherheitsstufen", () => {
  const plan = (actions: object[]): ValidPlan => ok(JSON.stringify({ actions }));
  it("Modus: free führt aus, askEdits fragt bei Änderungen an Bestehendem, ask schlägt alles vor", () => {
    const create = plan([{ type: "create_page", title: "x" }]);
    const file = plan([{ type: "file_to_project", projectName: "Based", note: "x" }]);
    expect(assess(create, { mode: "free" }).next).toBe("executing");
    expect(assess(create, { mode: "askEdits" }).next).toBe("executing");
    expect(assess(file, { mode: "askEdits" }).next).toBe("proposal");
    expect(assess(file, { mode: "free" }).next).toBe("executing");
    expect(assess(create, { mode: "ask" })).toMatchObject({ next: "proposal", proposal: ["Ask mode: create page"] });
    expect(assess(plan([{ type: "answer", text: "x" }]), { mode: "ask" }).next).toBe("executing");
  });

  it("Budget: innerhalb ohne Bestätigung, darüber Vorschlag (pro Auftrag und Monatsrest)", () => {
    const spawn = (e: number) => plan([{ type: "spawn_agent", title: "R", instructions: "r", estimateEUR: e }]);
    expect(assess(spawn(0.4), { mode: "askEdits", perTaskEUR: 0.5, remainingEUR: 10 }).next).toBe("executing");
    expect(assess(spawn(1.2), { mode: "askEdits", perTaskEUR: 0.5 })).toMatchObject({ next: "proposal" });
    expect(assess(spawn(0.4), { mode: "free", perTaskEUR: 0.5, remainingEUR: 0.1 }).proposal?.[0]).toContain("left of this month's budget");
    // Erlaubt-Regel hebt die Budgetgrenze nicht auf
    const rules = (p: Permissions) => (a: Parameters<NonNullable<Parameters<typeof assess>[1]["rules"]>>[0]) => p.ruleVerdict({ tool: "based." + a.type });
    expect(assess(spawn(2), { mode: "ask", perTaskEUR: 0.5, rules: rules(Permissions.from("allow based.spawn_agent")) }).next).toBe("proposal");
    expect(assess(spawn(0.1), { mode: "ask", perTaskEUR: 0.5, rules: rules(Permissions.from("allow based.spawn_agent")) }).next).toBe("executing");
  });

  it("eine Erlaubt-Regel nimmt nur die Modus-Frage ihrer eigenen Aktion weg, die Gründe der anderen bleiben", () => {
    const allow = (type: string) => (a: { type: string }) => (a.type === type ? { effect: "allow" as const, reason: "rule" } : undefined);
    const spawn = { type: "spawn_agent", title: "R", instructions: "r", estimateEUR: 2 };
    const page = { type: "create_page", title: "x" };
    for (const mode of ["ask", "plan"] as const) {
      const label = mode === "ask" ? "Ask mode" : "Plan mode";
      const r = assess(plan([spawn, page]), { mode, perTaskEUR: 0.5, rules: allow("create_page") });
      expect(r.decisions).toEqual({ a1: "propose", a2: "auto" });
      expect(r.proposal).toEqual([`${label}: spawn agent`, "≈ 2.00 € is above the 0.50 € limit per task"]);
    }
    // Das Budget einer anderen Aktion hält eine erlaubte nicht auf, das eigene schon
    const two = assess(plan([spawn, { ...spawn, estimateEUR: 0.1 }]), { mode: "ask", perTaskEUR: 0.5, rules: allow("spawn_agent") });
    expect(two.decisions).toEqual({ a1: "propose", a2: "auto" });
    expect(two.next).toBe("proposal");
  });

  it("Regeln: deny blockiert (Vorschlag ohne die Aktion), ask fragt, unsicher → Rückfrage", () => {
    const p = plan([{ type: "create_page", title: "x" }, { type: "create_task", title: "y" }]);
    const r = assess(p, { mode: "free", rules: (a) => (a.type === "create_task" ? { effect: "deny", reason: "rule “deny based.create_task”" } : undefined) });
    expect(r.decisions).toEqual({ a1: "auto", a2: "deny" });
    expect(r.next).toBe("proposal");
    const low = assess(plan([{ type: "create_page", title: "x", confidence: 0.2 }]), { mode: "free" });
    expect(low).toMatchObject({ next: "question", question: { options: ["Yes, do it", "File as note"] } });
  });
});

function store() {
  let t = 1000;
  return new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
}

describe("Ausführer", () => {
  it("ganzer Plan = eine Transaktion = ein Undo-Schritt (⌘Z nimmt alles zurück)", () => {
    const s = store();
    const agents = new AgentStore(s);
    const proj = agents.createProject("Based");
    const p = ok(JSON.stringify({ summary: "Mixed", actions: [
      { type: "create_page", title: "Launch post", markdown: "# Intro\n\nHello **world**", projectID: proj.id },
      { type: "create_task", title: "Buy milk", due: "2026-11-11" },
      { type: "file_to_project", projectName: "Publit", note: "First users" },
      { type: "spawn_agent", title: "Research", instructions: "Look around", estimateEUR: 0.3 },
      { type: "schedule", title: "Daily brief", when: "daily 06:30" },
      { type: "answer", text: "Done." },
    ] }));
    const targets = assignTargets(p);
    // Der Tracker des Bereichs „Tasks“ gehört nicht zum Plan (Undo nimmt die Aufgabe zurück, nie den Tracker).
    ensureWorkspaceTasks(s);
    const before = s.revision;
    const r = executePlan(s, { taskID: "t1", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: Date.UTC(2026, 10, 10) });
    expect(s.revision).toBe(before + 1);
    expect(r.applied).toHaveLength(6);
    // Abnahme C1: „create_task“ ist eine Zeile im Tracker (Status „Not started“, Fälligkeit als Kalendertag), kein Kästchen in der Inbox.
    const row = s.blocks.get(targets.a2!)!;
    expect(row.parent).toBe("d:" + WORKSPACE_TASKS_DATABASE_ID);
    expect(plainText(row.text)).toBe("Buy milk");
    const db = s.databases.get(WORKSPACE_TASKS_DATABASE_ID)!;
    const due = db.properties.find((x) => x.name === "Due")!, status = db.properties.find((x) => x.type === "status")!;
    expect((row.values?.[due.id] as { date: { _0: { day?: string; includeTime: boolean } } }).date._0).toMatchObject({ day: "2026-11-11", includeTime: false });
    expect((row.values?.[status.id] as { status: { _0: string } }).status._0).toBe(status.options![0]!.id);
    expect(s.blocks.get(INBOX_PAGE_ID)).toBeUndefined();
    expect(r.answer).toBe("Done.");
    expect(plainText(s.blocks.get(targets.a1!)!.text)).toBe("Launch post");
    expect(agents.projects().map((x) => x.name)).toEqual(["Based", "Publit"]);
    expect(agents.runs()[0]!.data).toMatchObject({ kind: "subagent", status: "queued", budgetEUR: 0.3, taskID: "t1" });
    expect(agents.schedules()[0]!.data.when).toBe("daily 06:30");
    s.undo();
    expect(s.blocks.get(targets.a1!)).toBeUndefined();
    expect(agents.projects().map((x) => x.name)).toEqual(["Based"]);
    expect(agents.runs()).toHaveLength(0);
    expect(agents.schedules()).toHaveLength(0);
    expect(s.blocks.get(targets.a2!)).toBeUndefined();
    expect(s.databases.has(WORKSPACE_TASKS_DATABASE_ID)).toBe(true);
  });

  it("create_task mit Projekt: die Zeile trägt die Option „Project“, verbunden mit dem Agenten-Projekt; Undo an der Karte lässt den Tracker stehen", () => {
    const s = store();
    const agents = new AgentStore(s);
    const proj = agents.createProject("Publit");
    const p = ok(JSON.stringify({ actions: [{ type: "create_task", title: "Update the imprint", projectID: proj.id }] }));
    const targets = assignTargets(p);
    const r = executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 });
    expect(r).toMatchObject({ result: "Task “Update the imprint”", projectID: proj.id });
    const db = s.databases.get(WORKSPACE_TASKS_DATABASE_ID)!;
    const project = db.properties.find((x) => x.name === "Project")!;
    const option = project.options!.find((o) => o.name === "Publit")!;
    expect((s.blocks.get(targets.a1!)!.values?.[project.id] as { select: { _0: string } }).select._0).toBe(option.id);
    expect(agents.projects()[0]!.data.trackerOptions).toEqual([{ databaseID: db.id, optionID: option.id }]);
    // Die Karte zeigt auf die Aufgabe („Open task“)
    expect(rowsOf(s, db.id).map((b) => b.id)).toEqual([targets.a1]);
    expect(undoChanges(s, r.undo)).toMatchObject({ kept: 0 });
    expect(s.blocks.get(targets.a1!)).toBeUndefined();
    expect(s.databases.has(WORKSPACE_TASKS_DATABASE_ID)).toBe(true);
  });

  it("Tracker im Papierkorb: create_task scheitert mit einem Satz, der sagt, was zu tun ist; nichts bleibt halb", () => {
    const s = store();
    const tracker = ensureWorkspaceTasks(s)!;
    s.transact("Trash", (tx) => tx.update(tracker.blockID, (b) => { b.trashedAt = s.now(); }));
    const p = ok(JSON.stringify({ actions: [{ type: "create_page", title: "A" }, { type: "create_task", title: "B" }] }));
    const targets = assignTargets(p);
    expect(() => executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 })).toThrow("Restore or unlock the Tasks database first.");
    expect(s.blocks.get(targets.a1!)).toBeUndefined();
  });

  it("wirft eine Aktion, bleibt nichts halb (Rollback)", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "create_page", title: "A" }, { type: "create_task", title: "B", projectID: "gone" }] }));
    const targets = assignTargets(p);
    expect(() => executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 })).toThrow("no longer exists");
    expect(s.blocks.get(targets.a1!)).toBeUndefined();
  });

  it("idempotent: zweimal ausführen legt nichts doppelt an", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "create_task", title: "Once" }] }));
    const targets = assignTargets(p);
    executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 });
    executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 });
    expect(rowsOf(s, WORKSPACE_TASKS_DATABASE_ID).map((b) => plainText(b.text))).toEqual(["Once"]);
  });

  it("propose läuft erst nach Bestätigung, deny nie", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "create_task", title: "A" }, { type: "create_task", title: "B" }, { type: "create_task", title: "C" }] }));
    const targets = assignTargets(p);
    const r = executePlan(s, { taskID: "t", input: "x", plan: p, decisions: { a1: "auto", a2: "propose", a3: "deny" }, targets, confirmed: false, nowMs: 0 });
    expect(r).toMatchObject({ applied: ["a1"], skipped: ["a2", "a3"] });
    const r2 = executePlan(s, { taskID: "t", input: "x", plan: p, decisions: { a1: "auto", a2: "propose", a3: "deny" }, targets, confirmed: true, nowMs: 0 });
    expect(r2.skipped).toEqual(["a3"]);
  });

  it("ohne Entscheidung läuft keine Änderung, ein Graph nie ohne Bestätigung", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "answer", text: "Hi" }, { type: "create_page", title: "A" }, { type: "spawn_agent", title: "B", instructions: "x" }] }));
    const before = s.blocks.size, targets = assignTargets(p);
    const input = { taskID: "t", input: "x", plan: p, targets, nowMs: 0 };
    expect(executePlan(s, { ...input, decisions: {}, confirmed: false })).toMatchObject({ applied: ["a1"], skipped: ["a2", "a3"], undo: [] });
    expect(executePlan(s, { ...input, decisions: { a2: "deny" }, confirmed: false }).skipped).toEqual(["a2", "a3"]);
    expect(s.blocks.size).toBe(before);
    // Wer den Plan bestätigt, bestätigt auch Aktionen ohne gespeicherte Stufe.
    expect(executePlan(s, { ...input, decisions: {}, confirmed: true }).skipped).toEqual([]);
    const agents = new AgentStore(s);
    const g = ok(JSON.stringify({ actions: [{ type: "plan_graph", title: "G", nodes: [{ id: "a", title: "A" }, { id: "b", title: "B" }] }] }));
    expect(executePlan(s, { ...input, plan: g, targets: assignTargets(g), decisions: { a1: "auto" }, confirmed: false, plans: agents }).skipped).toEqual(["a1"]);
    expect(agents.plans()).toHaveLength(0);
  });

  it("Undo behält eine Seite, in der jemand einen Absatz geändert hat", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "create_page", title: "Trip", markdown: "One\n\nTwo" }] }));
    const targets = assignTargets(p), page = targets.a1!;
    const r = executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 });
    const first = s.children("b:" + page)[0]!;
    s.transact("edit", (tx) => tx.update(first, (b) => { b.text = "Mine"; }));
    undoChanges(s, r.undo);
    expect(s.blocks.get(page)).toBeDefined();
    expect(s.children("b:" + page)).toEqual([first]);
  });

  it("nach einem Neustart zählt nur als eigener Stand, was seitdem unverändert ist", () => {
    let t = 1000;
    const s = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 0.001) });
    const p = ok(JSON.stringify({ actions: [{ type: "create_page", title: "Trip", markdown: "One\n\nTwo" }, { type: "create_page", title: "Renamed", markdown: "Three" }, { type: "create_page", title: "Untouched", markdown: "Four" }] }));
    const targets = assignTargets(p);
    const input = { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 };
    executePlan(s, input);
    // Der Zustand ging verloren, inzwischen schreibt ein Mensch weiter.
    t += 60;
    const [one] = s.children("b:" + targets.a1!);
    s.transact("edit", (tx) => {
      tx.update(one!, (b) => { b.text = "Mine"; });
      tx.put({ kind: "block", data: { id: "c1", type: "text", parent: "b:" + targets.a1!, sk: "zz", text: "New", createdAt: t, updatedAt: t } });
      tx.update(targets.a2!, (b) => { b.text = "Their title"; });
    });
    const again = executePlan(s, input);
    expect(undoChanges(s, again.undo).kept).toBeGreaterThan(0);
    expect(s.children("b:" + targets.a1!)).toEqual([one, "c1"]);
    expect(s.blocks.has(targets.a1!)).toBe(true);
    expect(s.blocks.has(targets.a2!)).toBe(true);
    expect(s.children("b:" + targets.a2!)).toHaveLength(1);
    expect(s.blocks.has(targets.a3!)).toBe(false);
  });

  it("Undo an der Karte: nur Unverändertes; Seite mit neuem Inhalt bleibt", () => {
    const s = store();
    const p = ok(JSON.stringify({ actions: [{ type: "create_page", title: "Keep me" }, { type: "create_page", title: "Drop me" }] }));
    const targets = assignTargets(p);
    const r = executePlan(s, { taskID: "t", input: "x", plan: p, decisions: auto, targets, confirmed: false, nowMs: 0 });
    // jemand schreibt in „Keep me“
    s.transact("edit", (tx) => tx.put({ kind: "block", data: { id: "c1", type: "text", parent: "b:" + targets.a1!, sk: "a", text: "mine", createdAt: 1, updatedAt: 1 } }));
    const u = undoChanges(s, r.undo);
    expect(u).toEqual({ restored: 1, kept: 1 });
    expect(s.blocks.get(targets.a1!)).toBeDefined();
    expect(s.blocks.get(targets.a2!)).toBeUndefined();
  });

  it("Runner: Rückfrage-Knopf → plant mit Antwort neu → Projekt gemerkt als Korrektur-Beispiel", async () => {
    const s = store();
    const agents = new AgentStore(s);
    agents.createProject("Based");
    agents.createProject("Publit");
    agents.saveMain((d) => { d.permissions.mode = "free"; });
    const engine = new RulesPlannerEngine();
    const r = new TaskRunner({ backend: localBackend(agents), engine: () => engine, today: () => "2026-11-10" });
    const t = await r.submit("Add this to the project: swipe view for tasks");
    await r.idle();
    expect(agents.task(t.id).data).toMatchObject({ state: "question", question: { text: "Which project?", options: ["Based", "Publit", "New project"] } });
    await r.answer(t.id, "Publit");
    const d = agents.task(t.id).data;
    expect(d.state).toBe("done");
    expect(d.projectID).toBe(agents.projects().find((p) => p.name === "Publit")!.id);
    expect(agents.planningContext().examples[0]!.correction).toBe("Which project? → Publit");
    expect(engine.requests.at(-1)!.prompt).toContain('ANSWERS TO YOUR QUESTIONS: ["Publit"]');
    expect(engine.requests.at(-1)!.prompt).toContain("CORRECTIONS");
    void (await r.submit("x"));
  });

  it("Runner: unsichere Aktion → „Yes, do it“ führt denselben Plan aus; Vorschlag → bestätigen; verwerfen → Notiz", async () => {
    const s = store();
    const agents = new AgentStore(s);
    const r = new TaskRunner({ backend: localBackend(agents), engine: () => new RulesPlannerEngine(), today: () => "2026-11-10" });
    const t = await r.submit("Lemons");
    await r.idle();
    expect(agents.task(t.id).data.state).toBe("question");
    await r.answer(t.id, "Yes, do it");
    expect(agents.task(t.id).data.state).toBe("done");

    agents.saveMain((d) => { d.permissions.mode = "ask"; });
    const t2 = await r.submit("Write a page about tea");
    await r.idle();
    expect(agents.task(t2.id).data.state).toBe("proposal");
    await r.confirm(t2.id);
    expect(agents.task(t2.id).data.state).toBe("done");
    await r.undo(t2.id);
    expect(agents.task(t2.id).data.state).toBe("undone");

    const t3 = await r.submit("Write a page about coffee");
    await r.idle();
    await r.dismiss(t3.id);
    expect(agents.task(t3.id).data.state).toBe("filed");
  });
});

// Agenten-Graph: plan_graph als Katalog-Baustein (Schema, Sicherheitsstufe, Ausführer, Runner bis zur Karte).
describe("plan_graph", () => {
  const graph = (extra: object = {}) => ({
    type: "plan_graph", title: "Compare sync engines", estimateEUR: 1.2,
    nodes: [
      { id: "a", title: "Yjs", role: "researcher" },
      { id: "b", title: "Automerge", role: "researcher" },
      { id: "c", title: "Comparison", role: "implementer", depends_on: ["a", "b"] },
      { id: "d", title: "Review", role: "reviewer", depends_on: ["c"] },
    ],
    ...extra,
  });

  it("Schema: gültiger Graph; Wellen und Beschriftung", () => {
    const p = ok(JSON.stringify({ actions: [graph()] }));
    const a = p.actions[0]!;
    expect(a.type).toBe("plan_graph");
    if (a.type !== "plan_graph") return;
    expect(graphWaves(a).map((w) => [w.wave, w.steps.map((s) => s.id)])).toEqual([[1, ["a", "b"]], [2, ["c"]], [3, ["d"]]]);
    expect(graphWaves(a)[1]!.steps[0]!.after).toEqual(["Yjs", "Automerge"]);
    expect(actionLabel(a)).toBe("Plan “Compare sync engines” · 4 steps in 3 waves · up to 1.20 €");
  });

  it.each([
    ["nur ein Schritt", { nodes: [{ id: "a", title: "Alone" }] }, "nodes"],
    ["Kreis", { nodes: [{ id: "a", title: "A", depends_on: ["b"] }, { id: "b", title: "B", depends_on: ["a"] }] }, "circle"],
    ["unbekannte Abhängigkeit", { nodes: [{ id: "a", title: "A" }, { id: "b", title: "B", depends_on: ["x"] }] }, "not in the plan"],
    ["doppelte ID", { nodes: [{ id: "a", title: "A" }, { id: "a", title: "B" }] }, "used twice"],
    ["unbekannte Rolle", { nodes: [{ id: "a", title: "A", role: "boss" }, { id: "b", title: "B" }] }, "role"],
    ["zu viele Schritte", { nodes: Array.from({ length: 13 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })) }, "nodes"],
  ])("Schema ungültig: %s", (_name, extra, msg) => {
    const r = parsePlan(JSON.stringify({ actions: [graph(extra)] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });

  it("Sicherheit: immer Vorschlag (auch Work freely und mit Erlaubt-Regel), deny blockiert, Budget nennt den Grund", () => {
    const p = ok(JSON.stringify({ actions: [graph()] }));
    expect(assess(p, { mode: "free" })).toMatchObject({ next: "proposal", decisions: { a1: "propose" }, proposal: ["Plan “Compare sync engines” starts 4 agents after your OK"] });
    const allow = Permissions.from("allow based.*");
    expect(assess(p, { mode: "free", rules: (a) => allow.ruleVerdict({ tool: "based." + a.type }) }).decisions.a1).toBe("propose");
    const deny = Permissions.from("deny based.plan_graph");
    expect(assess(p, { mode: "free", rules: (a) => deny.ruleVerdict({ tool: "based." + a.type }) }).decisions.a1).toBe("deny");
    expect(assess(p, { mode: "free", perTaskEUR: 0.5 }).proposal).toContain("≈ 1.20 € is above the 0.50 € limit per task");
    // ohne Schätzung: Standard je Schritt
    const cheap = ok(JSON.stringify({ actions: [graph({ estimateEUR: undefined })] }));
    expect(assess(cheap, { mode: "free", remainingEUR: 1, defaultEstimateEUR: 0.4 }).proposal).toContain("only 1.00 € left of this month's budget");
  });

  it("Ausführer: createPlan + startPlan in einem Schritt; Läufe mit Abhängigkeiten, Welle, Rolle, Agent, Auftrag", () => {
    const s = store();
    const agents = new AgentStore(s);
    const writer = agents.createAgent({ name: "Writer", role: "writes" });
    const p = ok(JSON.stringify({ summary: "Plan", actions: [graph({ nodes: [
      { id: "a", title: "Yjs", role: "researcher" },
      { id: "b", title: "Automerge", role: "researcher" },
      { id: "c", title: "Comparison", agent: "writer", depends_on: ["a", "b"] },
    ] })] }));
    const targets = assignTargets(p);
    expect(() => executePlan(s, { taskID: "t1", input: "x", plan: p, decisions: { a1: "propose" }, targets, confirmed: true, nowMs: 0 })).toThrow("can't start");
    expect(agents.plans()).toHaveLength(0);
    const before = s.revision;
    const r = executePlan(s, { taskID: "t1", input: "Compare them", plan: p, decisions: { a1: "propose" }, targets, confirmed: true, nowMs: 0, runID: "main-run", plans: agents });
    expect(s.revision).toBe(before + 1);
    expect(r.result).toBe("Plan “Compare sync engines” started · 3 steps in 2 waves");
    const plan = agents.plan(targets.a1!)!;
    expect(plan.data).toMatchObject({ status: "started", taskID: "t1", runID: "main-run", budgetEUR: 1.2, goal: "Compare them" });
    const runs = agents.runs();
    expect(runs).toHaveLength(3);
    const byNode = new Map(runs.map((x) => [x.data.planNodeID, x]));
    expect(byNode.get("c")!.data).toMatchObject({ agentID: writer.id, wave: 2, taskID: "t1", parentID: "main-run", status: "queued" });
    expect(byNode.get("c")!.data.dependsOn).toEqual([byNode.get("a")!.id, byNode.get("b")!.id]);
    expect(byNode.get("a")!.data).toMatchObject({ role: "researcher", wave: 1 });
    // idempotent: noch einmal → nichts doppelt
    executePlan(s, { taskID: "t1", input: "x", plan: p, decisions: { a1: "propose" }, targets, confirmed: true, nowMs: 0, plans: agents });
    expect(agents.runs()).toHaveLength(3);
    // ⌘Z nimmt Plan und Läufe zusammen zurück
    s.undo();
    expect(agents.plans()).toHaveLength(0);
    expect(agents.runs()).toHaveLength(0);
  });

  it("Runner: Eingabe → Vorschlag an der Karte → Go ahead → Plan gestartet, Karte übergeben", async () => {
    const s = store();
    const agents = new AgentStore(s);
    agents.saveMain((d) => { d.permissions.mode = "free"; d.perTaskEUR = 10; });
    const r = new TaskRunner({ backend: localBackend(agents), engine: () => new RulesPlannerEngine(), today: () => "2026-11-10" });
    const t = await r.submit("Research Yjs, Automerge and Loro in parallel, then write a comparison");
    await r.idle();
    const proposed = agents.task(t.id);
    expect(proposed.data.state).toBe("proposal");
    const card = taskCard(proposed, agents.runs());
    expect(card).toMatchObject({ phase: "proposal", canConfirm: true });
    expect(card.plan[0]!.graph!.map((w) => w.steps.map((x) => x.title))).toEqual([["Yjs", "Automerge", "Loro"], ["write a comparison"], ["Review"]]);
    expect(agents.plans()).toHaveLength(0);
    await r.confirm(t.id);
    expect(agents.task(t.id).data.state).toBe("delegated");
    expect(agents.plans()[0]!.data).toMatchObject({ status: "started", taskID: t.id });
    const done = taskCard(agents.task(t.id), agents.runs());
    expect(done.phase).toBe("handedOff");
    expect(done.runID).toBeDefined();
  });
});
