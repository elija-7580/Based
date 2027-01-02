// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Assign task“ legt immer eine Aufgabe an (Elijá 13.12.2026, Codex-Review F16/F23).
import { createBoardPage, createDatabase, createPage, addRow, dbops, ensureWorkspaceTasks, MemoryPersistence, plainText, WorkspaceStore, WORKSPACE_TASKS_DATABASE_ID } from "@based/core";
import { describe, expect, it } from "vitest";
import { createContact } from "../src/crm/customers.js";
import { domain, AgentStore, delegateTask, fromMs, splitTaskText, taskAssignees, unassignTask, undoAssign } from "../src/index.js";

function open() {
  let t = fromMs(Date.UTC(2026, 11, 13, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

describe("taskAssignees / unassignTask (Home-Vorschau)", () => {
  it("nennt die Zuständigen einer Aufgabe und nimmt Agenten wieder heraus, ohne den Lauf anzufassen", () => {
    const { store, agents } = open();
    const agentID = agents.createAgent({ name: "Researcher" }).id;
    const made = delegateTask(store, agents, { to: { agentID }, text: "Compare calendar APIs" });
    if (made.status !== "assigned") throw new Error(made.status);
    expect(taskAssignees(store, made.rowID)).toEqual({ assignable: true, assignees: ["agent:" + agentID] });
    expect(unassignTask(store, made.rowID)).toEqual(["agent:" + agentID]);
    expect(taskAssignees(store, made.rowID)).toEqual({ assignable: true, assignees: [] });
    expect(unassignTask(store, made.rowID)).toEqual([]);
    expect(agents.runs().filter((r) => r.data.taskRowID === made.rowID)).toHaveLength(1);
    // Der Lauf ist noch offen: dieselbe Zuweisung legt keinen zweiten daneben
    expect(delegateTask(store, agents, { to: { agentID }, text: "", rowID: made.rowID }).status).toBe("duplicate");
    // Nach Unassign ist er beendet. Neu zuweisen fängt neu an, der alte Lauf bleibt, wie er ist.
    unassignTask(store, made.rowID);
    agents.updateRun(made.run.id, { status: "cancelled" });
    const again = delegateTask(store, agents, { to: { agentID }, text: "", rowID: made.rowID });
    expect(again).toMatchObject({ status: "assigned", back: { person: "agent:" + agentID } });
    if (again.status !== "assigned") return;
    expect(again.run.id).not.toBe(made.run.id);
    expect(again.run.data.status).toBe("queued");
    expect(agents.run(made.run.id)!.data.status).toBe("cancelled");
    // Steht der Agent noch da und ist fertig, bleibt es bei seinem Ergebnis; abgebrochen fängt er neu an
    agents.updateRun(again.run.id, { status: "done", result: "Done." });
    expect(delegateTask(store, agents, { to: { agentID }, text: "", rowID: made.rowID }).status).toBe("duplicate");
    expect(taskAssignees(store, made.rowID).assignees).toEqual(["agent:" + agentID]);
  });

  it("⌘Z nach dem Zuweisen: wer schon vorher zuständig war, bleibt; der Status kehrt nur zurück, wenn ihn niemand änderte", () => {
    const { store, agents } = open();
    const ann = agents.createAgent({ name: "Ann" }).id, ben = agents.createAgent({ name: "Ben" }).id;
    const first = delegateTask(store, agents, { to: { agentID: ann }, text: "Write report" });
    if (first.status !== "assigned") throw new Error(first.status);
    const { rowID } = first;
    const values = () => JSON.stringify(store.blocks.get(rowID)!.values);
    const before = values();
    const second = delegateTask(store, agents, { to: { agentID: ben }, text: "", rowID });
    if (second.status !== "assigned") throw new Error(second.status);
    expect(taskAssignees(store, rowID).assignees).toEqual(["agent:" + ann, "agent:" + ben]);
    // Die Aufgabe war schon in Arbeit: an ihrem Status hat die zweite Zuweisung nichts geändert
    expect(second.back).toEqual({ person: "agent:" + ben });
    undoAssign(store, rowID, second.back!);
    expect(values()).toBe(before);
    const status = first.back!.status!;
    undoAssign(store, rowID, first.back!);
    expect(taskAssignees(store, rowID).assignees).toEqual([]);
    expect(store.blocks.get(rowID)!.values?.[status.propertyID] ?? null).toEqual(status.from);
  });

  it("keine Aufgabe: nicht zuweisbar", () => {
    const { store } = open();
    const pageID = createPage(store, { parent: "w", title: "Notes" });
    expect(taskAssignees(store, pageID)).toEqual({ assignable: false, assignees: [] });
    expect(unassignTask(store, pageID)).toEqual([]);
  });
});

describe("delegateTask", () => {
  it("uses the chosen subscription only for this run and leaves duplicates and the agent unchanged", () => {
    const { store, agents } = open();
    const account = "11111111-2222-4333-8444-555555555555";
    const original = { model: "claude/opus", account: "66666666-2222-4333-8444-555555555555" };
    const to = { agentID: agents.createAgent({ name: "Editor", ...original }).id };
    const selection = { model: "chatgpt/gpt-a@medium", account };
    const first = delegateTask(store, agents, { to, text: "Review", selection });
    if (first.status !== "assigned") throw new Error(first.status);
    expect(agents.run(first.run.id)?.data).toMatchObject(selection);
    expect(delegateTask(store, agents, { to, rowID: first.rowID, text: "", selection: original })).toMatchObject({
      status: "duplicate", run: { id: first.run.id, data: selection },
    });
    const normal = delegateTask(store, agents, { to, text: "Edit" });
    expect(normal).toMatchObject({ status: "assigned", run: { data: original } });
    const base = delegateTask(store, agents, { to, text: "Translate", selection: { model: "claude/auto" } });
    if (base.status !== "assigned") throw new Error(base.status);
    expect(base.run.data.model).toBe("claude/auto");
    expect(base.run.data.account).toBeUndefined();
    expect(() => delegateTask(store, agents, { to, text: "Invalid", selection: { model: "ollama/local", account } })).toThrow("subscription");
    expect(agents.runs()).toHaveLength(3);
  });

  it("passes the original standalone instruction once and retains its row and source blocks", () => {
    const { store, agents } = open();
    const agentID = agents.createAgent({ name: "Editor" }).id;
    const text = "Translate this sentence.\n\nKeep the paragraph breaks.\nReturn the translation only.";
    const result = delegateTask(store, agents, { to: { agentID }, text });
    if (result.status !== "assigned") throw new Error(result.status);
    const { rowID, run } = result;
    expect(run.data.instructions).toBe(text);
    expect(run.data.taskRowID).toBe(rowID);
    expect(run.data.orderSource).toEqual({ blocks: [rowID, ...store.children("b:" + rowID)] });
    expect(plainText(store.blocks.get(rowID)!.text)).toBe("Translate this sentence.");
    expect(store.children("b:" + rowID)).toHaveLength(2);
  });

  it("neue Aufgabe im Tracker, Lauf mit Aufgabe und Projekt-Kennung, In progress", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Researcher" });
    // zwei Projekte mit gleichem Namen: die Kennung entscheidet, nicht der Name
    s.agents.createProject("Launch");
    const p = s.agents.createProject("Launch");
    const r = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "Compare calendar APIs\nCalDAV and Google", projectID: p.id });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") return;
    const row = s.store.blocks.get(r.rowID)!;
    expect(row.parent).toBe("d:" + WORKSPACE_TASKS_DATABASE_ID);
    expect(plainText(row.text)).toBe("Compare calendar APIs");
    expect([...s.store.children("b:" + r.rowID)].map((id) => plainText(s.store.blocks.get(id)!.text))).toEqual(["CalDAV and Google"]);
    expect(r.run.data.taskRowID).toBe(r.rowID);
    expect(r.run.data.projectID).toBe(p.id);
    const db = s.store.databases.get(WORKSPACE_TASKS_DATABASE_ID)!;
    const status = db.properties.find((x) => x.type === "status")!;
    const inProgress = status.options!.find((o) => o.name === "In progress")!.id;
    expect(JSON.stringify(row.values?.[status.id])).toContain(inProgress);
    // zweites Mal an denselben Agenten: kein zweiter Lauf
    const again = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "", rowID: r.rowID });
    expect(again.status).toBe("duplicate");
  });

  it("gleichnamige Projekte behalten je eine eigene Option; ohne sichere Option wird nichts zugewiesen", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Researcher" });
    const field = () => s.store.databases.get(WORKSPACE_TASKS_DATABASE_ID)!.properties.find((x) => x.type === "select" && x.name === "Project")!;
    const assign = (text: string, projectID: string) => delegateTask(s.store, s.agents, { to: { agentID: a.id }, text, projectID });
    const titles = (projectID: string) => domain.projectTasks(s.store, projectID)!.tasks.map((t) => t.title);
    const first = s.agents.createProject("Launch").id;
    expect(assign("Write copy", first).status).toBe("assigned");
    const second = s.agents.createProject("LAUNCH").id;
    expect(assign("Book venue", second).status).toBe("assigned");
    expect(field().options!.map((o) => o.name)).toEqual(["Launch", "LAUNCH 2"]);
    expect([titles(first), titles(second)]).toEqual([["Write copy"], ["Book venue"]]);

    const third = s.agents.createProject("Launch").id;
    dbops.updateProperty(s.store, WORKSPACE_TASKS_DATABASE_ID, field().id, (p) => {
      p.options = [...p.options!, ...Array.from({ length: 97 }, (_, i) => ({ id: crypto.randomUUID(), name: `Launch ${i + 3}`, color: "default" }))];
    });
    const before = structuredClone(s.store.allRecords());
    expect(assign("Print flyers", third)).toMatchObject({ status: "rejected", reason: "project-option", message: expect.stringContaining("Choose a different project name") });
    expect(s.store.allRecords()).toEqual(before);
  });

  it("bestehende Aufgabe: Zuständiger kommt dazu, Zusatz geht in den Auftrag", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Writer" });
    const t = ensureWorkspaceTasks(s.store)!;
    const rowID = addRow(s.store, t.databaseID, { title: "Draft the newsletter" })!;
    const r = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "Keep it short", rowID });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") return;
    expect(r.rowID).toBe(rowID);
    expect(r.run.data.instructions).toContain("Draft the newsletter");
    expect(r.run.data.instructions).toContain("Keep it short");
  });

  it("leerer Text wird abgelehnt; Titel wird gekürzt", () => {
    const s = open();
    expect(delegateTask(s.store, s.agents, { to: { agentID: "x" }, text: "  " }).status).toBe("rejected");
    const long = "x".repeat(200);
    const sp = splitTaskText(long);
    expect(sp.title.length).toBe(120);
    expect(sp.body).toBe(long);
  });
});

it("links the explicit source, task and run in one transaction or rolls back the whole delegation", () => {
  const { store, agents } = open();
  const page = createPage(store, { title: "Private context" });
  const board = createBoardPage(store, { title: "Private board" });
  const database = createDatabase(store, { parent: "w", title: "Private database" }).blockID;
  const inline = createDatabase(store, { parent: "b:" + page, inline: true, title: "Inline database" }).blockID;
  const person = createContact(store, { name: "Private person" }).id;
  const agentID = agents.createAgent({ name: "Author" }).id;
  const commits: unknown[] = [];
  store.observe(c => commits.push(c));
  for (const source of [{ type: "person", id: person }, { type: "page", id: page }, { type: "page", id: board }, { type: "page", id: database }, { type: "page", id: inline }] as const) {
    const before = store.blocks.size;
    expect(delegateTask(store, agents, { source, to: { agentID: "missing" }, text: "Check" }).status).toBe("rejected");
    expect(store.blocks.size).toBe(before);
    commits.length = 0;
    const r = delegateTask(store, agents, { source, to: { agentID }, text: "Prepare brief" });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") throw new Error();
    expect(commits).toHaveLength(1);
    expect(new Set(domain.objectLinks(store).filter(l => l.data.a.id === source.id).map(l => l.data.b.id))).toEqual(new Set([r.rowID, r.run.id]));
    expect(r.run.data.instructions).not.toContain("Private");
    if (source.type === "page") expect(r.run.data.instructions).toContain("based://page/" + source.id);
  }
});
